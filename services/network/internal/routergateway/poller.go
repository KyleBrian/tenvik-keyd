package routergateway

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/tenvik/tenvik-keyd/services/network/internal/routeros"
)

const defaultPollerVersion = "tenvik-router-gateway/1.0"

// CollectorPollerOptions configures the outbound discovery poller.
//
// The hosted platform cannot call into a private LAN. In poller mode the
// gateway on the LAN calls the platform instead: it claims one collector job,
// runs the private-range sweep locally, and posts the findings back.
type CollectorPollerOptions struct {
	PlatformURL string
	Token       string
	Logger      *log.Logger
	Interval    time.Duration
	Version     string
	HTTPClient  *http.Client
	Scan        func(context.Context, string) (DiscoveryResult, error)
	Check       func(context.Context, CollectorRouterTarget) (CollectorCheckResult, error)
}

// CollectorRouterTarget is the router a site collector should check.
type CollectorRouterTarget struct {
	ID       string `json:"id"`
	Name     string `json:"name,omitempty"`
	Host     string `json:"host"`
	Port     int    `json:"port"`
	Username string `json:"username"`
	Password string `json:"password"`
}

// CollectorCheckResult is the read-only health answer posted back to the platform.
type CollectorCheckResult struct {
	Reachable     bool    `json:"reachable"`
	Error         *string `json:"error,omitempty"`
	Version       *string `json:"version,omitempty"`
	Model         *string `json:"model,omitempty"`
	UptimeSeconds *int    `json:"uptimeSeconds,omitempty"`
	RxBytes       string  `json:"rxBytes"`
	TxBytes       string  `json:"txBytes"`
	Leases        int     `json:"leases"`
	Sessions      int     `json:"sessions"`
}

type collectorJob struct {
	ID     string                 `json:"id"`
	Kind   string                 `json:"kind"`
	Range  string                 `json:"range"`
	Router *CollectorRouterTarget `json:"router"`
}

type collectorJobsResponse struct {
	Job *collectorJob `json:"job"`
}

type collectorReport struct {
	IPAddress    *string           `json:"ipAddress"`
	MACAddress   *string           `json:"macAddress"`
	Hostname     *string           `json:"hostname"`
	Manufacturer string            `json:"manufacturer"`
	Model        *string           `json:"model"`
	OSVersion    *string           `json:"osVersion"`
	DeviceType   string            `json:"deviceType"`
	OpenPorts    []int             `json:"openPorts"`
	Capabilities []string          `json:"capabilities"`
	Metadata     map[string]string `json:"metadata"`
}

type collectorResultRequest struct {
	Devices []collectorReport `json:"devices"`
	Error   *string           `json:"error"`
}

func normalisePlatformURL(raw string) (string, error) {
	text := strings.TrimRight(strings.TrimSpace(raw), "/")
	if text == "" {
		return "", errors.New("collector platform URL is required")
	}
	parsed, err := url.Parse(text)
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		return "", errors.New("collector platform URL is invalid")
	}
	if parsed.User != nil {
		return "", errors.New("collector platform URL must not contain credentials")
	}
	switch parsed.Scheme {
	case "https":
	case "http":
		host := strings.ToLower(parsed.Hostname())
		if host != "localhost" && host != "127.0.0.1" && host != "::1" {
			return "", errors.New("collector platform URL must use HTTPS unless it is localhost")
		}
	default:
		return "", errors.New("collector platform URL must use https or localhost http")
	}
	return text, nil
}

// RunCollectorPoller polls the platform for discovery jobs until ctx is cancelled.
// A failed poll is logged and retried; it does not stop the service.
func RunCollectorPoller(ctx context.Context, opts CollectorPollerOptions) error {
	platformURL, err := normalisePlatformURL(opts.PlatformURL)
	if err != nil {
		return err
	}
	token := strings.TrimSpace(opts.Token)
	if token == "" {
		return errors.New("collector token is required")
	}
	interval := opts.Interval
	if interval <= 0 {
		interval = 30 * time.Second
	}
	version := strings.TrimSpace(opts.Version)
	if version == "" {
		version = defaultPollerVersion
	}
	client := opts.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: 75 * time.Second}
	}
	scan := opts.Scan
	if scan == nil {
		scan = ScanPrivateRange
	}
	check := opts.Check
	if check == nil {
		check = CheckRouter
	}
	logger := opts.Logger
	if logger == nil {
		logger = log.Default()
	}

	poll := func() error {
		job, err := pollForCollectorJob(ctx, client, platformURL, token, version)
		if err != nil {
			return err
		}
		if job == nil {
			return nil
		}
		if job.Kind == "router_check" {
			if job.Router == nil {
				return fmt.Errorf("collector router check job %s has no router", job.ID)
			}
			logger.Printf("collector job %s: checking router %s", job.ID, job.Router.Host)
			checkCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
			result, checkErr := check(checkCtx, *job.Router)
			cancel()
			if checkErr != nil {
				message := checkErr.Error()
				result = CollectorCheckResult{Reachable: false, Error: &message}
			}
			if err := postCollectorCheckResult(ctx, client, platformURL, token, version, job.ID, result); err != nil {
				return err
			}
			if result.Reachable {
				logger.Printf("collector job %s: router %s reachable", job.ID, job.Router.Host)
			} else if result.Error != nil {
				logger.Printf("collector job %s: router %s check failed: %s", job.ID, job.Router.Host, *result.Error)
			}
			return nil
		}

		logger.Printf("collector job %s: sweeping %s", job.ID, job.Range)

		scanCtx, cancel := context.WithTimeout(ctx, 45*time.Second)
		result, scanErr := scan(scanCtx, job.Range)
		cancel()

		reports := []collectorReport{}
		var resultErr *string
		if scanErr != nil {
			message := scanErr.Error()
			resultErr = &message
		} else {
			reports = reportsFromDiscovery(result)
		}
		if err := postCollectorResult(ctx, client, platformURL, token, version, job.ID, reports, resultErr); err != nil {
			return err
		}
		if scanErr != nil {
			logger.Printf("collector job %s reported an error: %v", job.ID, scanErr)
		} else {
			logger.Printf("collector job %s reported %d router(s)", job.ID, len(reports))
		}
		return nil
	}

	if err := poll(); err != nil {
		logger.Printf("collector poll failed: %v", err)
	}

	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-ticker.C:
			if err := poll(); err != nil {
				logger.Printf("collector poll failed: %v", err)
			}
		}
	}
}

func pollForCollectorJob(ctx context.Context, client *http.Client, platformURL, token, version string) (*collectorJob, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, platformURL+"/api/network/collectors/jobs", nil)
	if err != nil {
		return nil, err
	}
	request.Header.Set("Authorization", "Bearer "+token)
	request.Header.Set("X-Collector-Version", version)

	response, err := client.Do(request)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	body, err := io.ReadAll(io.LimitReader(response.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return nil, fmt.Errorf("collector jobs request returned HTTP %d: %s", response.StatusCode, strings.TrimSpace(string(body)))
	}
	var payload collectorJobsResponse
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, errors.New("collector jobs response is not valid JSON")
	}
	if payload.Job == nil {
		return nil, nil
	}
	job := payload.Job
	if strings.TrimSpace(job.ID) == "" {
		return nil, errors.New("collector job is missing an id")
	}
	if job.Kind == "" {
		job.Kind = "discovery"
	}
	switch job.Kind {
	case "discovery":
		if strings.TrimSpace(job.Range) == "" {
			return nil, errors.New("collector discovery job is missing a private range")
		}
	case "router_check":
		if job.Router == nil || strings.TrimSpace(job.Router.Host) == "" || strings.TrimSpace(job.Router.Username) == "" || job.Router.Port < 1 || job.Router.Port > 65535 {
			return nil, errors.New("collector router check job is missing router connection details")
		}
	default:
		return nil, fmt.Errorf("collector job has unsupported kind %q", job.Kind)
	}
	return job, nil
}

func postCollectorResult(ctx context.Context, client *http.Client, platformURL, token, version, jobID string, reports []collectorReport, resultErr *string) error {
	payload, err := json.Marshal(collectorResultRequest{Devices: reports, Error: resultErr})
	if err != nil {
		return err
	}
	endpoint := platformURL + "/api/network/collectors/jobs/" + url.PathEscape(jobID) + "/result"
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return err
	}
	request.Header.Set("Authorization", "Bearer "+token)
	request.Header.Set("X-Collector-Version", version)
	request.Header.Set("Content-Type", "application/json")

	response, err := client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(response.Body, 1<<20))
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return fmt.Errorf("collector result request returned HTTP %d: %s", response.StatusCode, strings.TrimSpace(string(body)))
	}
	return nil
}

func postCollectorCheckResult(ctx context.Context, client *http.Client, platformURL, token, version, jobID string, result CollectorCheckResult) error {
	payload, err := json.Marshal(result)
	if err != nil {
		return err
	}
	endpoint := platformURL + "/api/network/collectors/jobs/" + url.PathEscape(jobID) + "/result"
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return err
	}
	request.Header.Set("Authorization", "Bearer "+token)
	request.Header.Set("X-Collector-Version", version)
	request.Header.Set("Content-Type", "application/json")

	response, err := client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(response.Body, 1<<20))
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return fmt.Errorf("collector check result request returned HTTP %d: %s", response.StatusCode, strings.TrimSpace(string(body)))
	}
	return nil
}

var routerUptimePattern = regexp.MustCompile(`^(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$`)

func parseRouterUptimeSeconds(value string) (int, bool) {
	match := routerUptimePattern.FindStringSubmatch(strings.TrimSpace(value))
	if match == nil || strings.TrimSpace(value) == "" {
		return 0, false
	}
	total := 0
	for i, multiplier := range []int{86400, 3600, 60, 1} {
		if match[i+1] == "" {
			continue
		}
		n, err := strconv.Atoi(match[i+1])
		if err != nil {
			return 0, false
		}
		total += n * multiplier
	}
	return total, true
}

func routerTLSConfig(host string) (*tls.Config, error) {
	ca := strings.TrimSpace(os.Getenv("ROUTEROS_API_CA"))
	if ca == "" {
		return nil, errors.New("API-SSL on port 8729 requires ROUTEROS_API_CA on the LAN agent")
	}
	var pemData []byte
	if strings.Contains(ca, "-----BEGIN") {
		pemData = []byte(ca)
	} else {
		data, err := os.ReadFile(ca)
		if err != nil {
			return nil, errors.New("ROUTEROS_API_CA could not be read")
		}
		pemData = data
	}
	pool := x509.NewCertPool()
	if !pool.AppendCertsFromPEM(pemData) {
		return nil, errors.New("ROUTEROS_API_CA is not a valid PEM certificate")
	}
	return &tls.Config{ServerName: host, RootCAs: pool, MinVersion: tls.VersionTLS12}, nil
}

// CheckRouter logs in to a router over the local LAN and reads fixed
// read-only system state. It never changes a router setting.
func CheckRouter(ctx context.Context, target CollectorRouterTarget) (CollectorCheckResult, error) {
	result := CollectorCheckResult{}
	host := strings.TrimSpace(target.Host)
	if host == "" {
		return result, errors.New("router host is empty")
	}
	port := target.Port
	if port <= 0 {
		port = 8728
	}
	if strings.TrimSpace(target.Username) == "" {
		return result, errors.New("router username is empty")
	}

	var tlsConfig *tls.Config
	allowPlaintext := false
	if port == 8729 {
		config, err := routerTLSConfig(host)
		if err != nil {
			return result, err
		}
		tlsConfig = config
	} else {
		allowPlaintext = true
	}

	client, err := routeros.NewClient(routeros.Options{
		Addr:           net.JoinHostPort(host, strconv.Itoa(port)),
		Username:       target.Username,
		Password:       target.Password,
		Timeout:        10 * time.Second,
		TLS:            tlsConfig,
		AllowPlaintext: allowPlaintext,
	})
	if err != nil {
		return result, err
	}
	defer client.Close()
	if err := client.Connect(ctx); err != nil {
		return result, err
	}

	live, err := client.ReadLive(ctx)
	if err != nil {
		return result, err
	}
	result.Reachable = true
	result.RxBytes = live.RxBytes
	result.TxBytes = live.TxBytes
	result.Leases = len(live.Leases)
	result.Sessions = len(live.PPPSessions) + len(live.HotspotUsers)
	if version := strings.TrimSpace(live.Resource["version"]); version != "" {
		result.Version = &version
	}
	model := strings.TrimSpace(live.Resource["board-name"])
	if model == "" {
		model = strings.TrimSpace(live.Resource["model"])
	}
	if model != "" {
		result.Model = &model
	}
	if uptime := strings.TrimSpace(live.Resource["uptime"]); uptime != "" {
		if seconds, ok := parseRouterUptimeSeconds(uptime); ok {
			result.UptimeSeconds = &seconds
		}
	}
	return result, nil
}

func reportsFromDiscovery(result DiscoveryResult) []collectorReport {
	reports := make([]collectorReport, 0, len(result.Routers))
	for _, router := range result.Routers {
		openPorts := append([]int(nil), router.OpenPorts...)
		capabilities := []string{}
		for _, port := range openPorts {
			switch port {
			case 8728:
				capabilities = append(capabilities, "api")
			case 8729:
				capabilities = append(capabilities, "api-ssl")
			case 80, 443:
				capabilities = append(capabilities, "web")
			case 8291:
				capabilities = append(capabilities, "winbox")
			}
		}
		if len(capabilities) == 0 {
			capabilities = append(capabilities, "none")
		}
		var ipAddress *string
		if host := strings.TrimSpace(router.Host); host != "" {
			ipAddress = &host
		}
		reports = append(reports, collectorReport{
			IPAddress:    ipAddress,
			MACAddress:   router.MACAddress,
			Hostname:     router.Identity,
			Manufacturer: "MikroTik",
			Model:        router.Model,
			OSVersion:    router.Version,
			DeviceType:   "router",
			OpenPorts:    openPorts,
			Capabilities: capabilities,
			Metadata: map[string]string{
				"via":         "router_gateway",
				"fingerprint": router.Fingerprint,
			},
		})
	}
	return reports
}
