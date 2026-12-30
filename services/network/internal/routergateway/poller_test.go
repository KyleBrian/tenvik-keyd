package routergateway

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"
)

func TestCollectorPollerClaimsJobReportsFindingsAndStops(t *testing.T) {
	token := "isc_test_token"
	version := "test-gateway/1.0"
	var mu sync.Mutex
	claimed := false
	var result collectorResultRequest
	done := make(chan struct{})

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+token {
			t.Fatalf("authorization = %q", r.Header.Get("Authorization"))
		}
		if r.Header.Get("X-Collector-Version") != version {
			t.Fatalf("version = %q", r.Header.Get("X-Collector-Version"))
		}
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/network/collectors/jobs":
			mu.Lock()
			defer mu.Unlock()
			if !claimed {
				claimed = true
				_ = json.NewEncoder(w).Encode(map[string]any{
					"job": map[string]string{"id": "job-1", "range": "192.168.88.0/24"},
				})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"job": nil})
		case r.Method == http.MethodPost && r.URL.Path == "/api/network/collectors/jobs/job-1/result":
			if err := json.NewDecoder(r.Body).Decode(&result); err != nil {
				t.Fatalf("decode result: %v", err)
			}
			w.WriteHeader(http.StatusOK)
			_ = json.NewEncoder(w).Encode(map[string]any{"ok": true})
			select {
			case <-done:
			default:
				close(done)
			}
		default:
			t.Fatalf("unexpected request %s %s", r.Method, r.URL.Path)
		}
	}))
	defer server.Close()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	model := "hAP lite"
	versionValue := "6.47.9"
	go func() {
		_ = RunCollectorPoller(ctx, CollectorPollerOptions{
			PlatformURL: server.URL,
			Token:       token,
			Version:     version,
			Interval:    time.Hour,
			HTTPClient:  server.Client(),
			Scan: func(context.Context, string) (DiscoveryResult, error) {
				return DiscoveryResult{
					Range: "192.168.88.0/24",
					Routers: []DiscoveredRouter{{
						Host:        "192.168.88.1",
						Port:        8728,
						Model:       &model,
						Version:     &versionValue,
						Fingerprint: "routeros-api",
						OpenPorts:   []int{8728, 80},
					}},
				}, nil
			},
		})
	}()

	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("poller did not post a result")
	}
	cancel()

	if result.Error != nil {
		t.Fatalf("unexpected result error: %v", *result.Error)
	}
	if len(result.Devices) != 1 {
		t.Fatalf("devices = %d, want 1", len(result.Devices))
	}
	got := result.Devices[0]
	if got.IPAddress == nil || *got.IPAddress != "192.168.88.1" || got.Manufacturer != "MikroTik" || got.DeviceType != "router" {
		t.Fatalf("unexpected report: %#v", got)
	}
	if len(got.Capabilities) != 2 || got.Capabilities[0] != "api" || got.Capabilities[1] != "web" {
		t.Fatalf("capabilities = %#v", got.Capabilities)
	}
}

func TestCollectorPollerRejectsInsecurePlatformURL(t *testing.T) {
	if _, err := normalisePlatformURL("http://platform.example.com"); err == nil {
		t.Fatal("public plaintext platform URL was accepted")
	}
	if _, err := normalisePlatformURL("https://platform.example.com/"); err != nil {
		t.Fatalf("https platform URL rejected: %v", err)
	}
	if _, err := normalisePlatformURL("http://127.0.0.1:3000"); err != nil {
		t.Fatalf("localhost http platform URL rejected: %v", err)
	}
}

func TestCollectorPollerRunsRouterCheckJob(t *testing.T) {
	token := "isc_test_token"
	done := make(chan struct{})
	var result CollectorCheckResult
	var target CollectorRouterTarget

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/network/collectors/jobs":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"job": map[string]any{
					"id":   "check-1",
					"kind": "router_check",
					"router": map[string]any{
						"id":       "router-1",
						"name":     "MikroTik",
						"host":     "192.168.88.1",
						"port":     8728,
						"username": "admin",
						"password": "secret",
					},
				},
			})
		case r.Method == http.MethodPost && r.URL.Path == "/api/network/collectors/jobs/check-1/result":
			if err := json.NewDecoder(r.Body).Decode(&result); err != nil {
				t.Fatalf("decode result: %v", err)
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"ok": true})
			select {
			case <-done:
			default:
				close(done)
			}
		default:
			t.Fatalf("unexpected request %s %s", r.Method, r.URL.Path)
		}
	}))
	defer server.Close()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go func() {
		_ = RunCollectorPoller(ctx, CollectorPollerOptions{
			PlatformURL: server.URL,
			Token:       token,
			Interval:    time.Hour,
			HTTPClient:  server.Client(),
			Check: func(_ context.Context, got CollectorRouterTarget) (CollectorCheckResult, error) {
				target = got
				version := "6.47.9"
				model := "RB941-2nD"
				return CollectorCheckResult{
					Reachable: true,
					Version:   &version,
					Model:     &model,
					RxBytes:   "100",
					TxBytes:   "200",
					Leases:    2,
				}, nil
			},
		})
	}()

	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("poller did not post a check result")
	}
	cancel()

	if target.Host != "192.168.88.1" || target.Port != 8728 || target.Username != "admin" || target.Password != "secret" {
		t.Fatalf("unexpected target: %#v", target)
	}
	if !result.Reachable || result.Version == nil || *result.Version != "6.47.9" || result.Model == nil || *result.Model != "RB941-2nD" {
		t.Fatalf("unexpected check result: %#v", result)
	}
	if result.RxBytes != "100" || result.TxBytes != "200" || result.Leases != 2 {
		t.Fatalf("unexpected counters: %#v", result)
	}
}

func TestCollectorPollerReportsScanError(t *testing.T) {
	token := "isc_test_token"
	done := make(chan struct{})
	var result collectorResultRequest
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/network/collectors/jobs":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"job": map[string]string{"id": "job-err", "range": "192.168.88.0/24"},
			})
		case r.Method == http.MethodPost && r.URL.Path == "/api/network/collectors/jobs/job-err/result":
			if err := json.NewDecoder(r.Body).Decode(&result); err != nil {
				t.Fatalf("decode result: %v", err)
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"ok": true})
			select {
			case <-done:
			default:
				close(done)
			}
		default:
			t.Fatalf("unexpected request %s %s", r.Method, r.URL.Path)
		}
	}))
	defer server.Close()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go func() {
		_ = RunCollectorPoller(ctx, CollectorPollerOptions{
			PlatformURL: server.URL,
			Token:       token,
			Interval:    time.Hour,
			HTTPClient:  server.Client(),
			Scan: func(context.Context, string) (DiscoveryResult, error) {
				return DiscoveryResult{}, context.DeadlineExceeded
			},
		})
	}()

	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("poller did not post a result")
	}
	cancel()

	if result.Error == nil || *result.Error == "" {
		t.Fatal("scan error was not reported")
	}
	if len(result.Devices) != 0 {
		t.Fatalf("devices = %d, want 0", len(result.Devices))
	}
}
