import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import {
  hubTotals,
  listHubApiKeys,
  listHubDeliveries,
  listHubEndpoints,
} from "@/lib/integrations-hub";
import { API_SCOPES } from "@/lib/api-keys";
import { WEBHOOK_EVENTS } from "@/lib/webhooks";
import { Card, Table, Badge, PageHeader, EmptyState, StatStrip } from "@/components/ui";
import { PanelProblem } from "@/components/panel-status";
import { loadTogether } from "@/lib/safe-load";
import { IntegrationsKeyForm } from "@/components/integrations-key-form";
import { IntegrationsKeyRevoke } from "@/components/integrations-key-revoke";
import { IntegrationsWebhookForm } from "@/components/integrations-webhook-form";
import { IntegrationsEndpointRemove } from "@/components/integrations-endpoint-remove";
import { IntegrationsDeliveryRedeliver } from "@/components/integrations-delivery-redeliver";

export const dynamic = "force-dynamic";

/**
 * The integrations desk.
 *
 * Both halves of the same thing on one screen: the keys that let something
 * call in, and the endpoints the platform calls out to. An operator wiring
 * up an integration has the key in their own configuration and the URL in
 * their server, and the question "is it working" is answered by the last
 * use of the key and the delivery history of the endpoint.
 *
 * The secrets are shown exactly once — when they are created. After that
 * the platform holds a hash of a key and an encrypted secret, and it cannot
 * read either back.
 */
export default async function IntegrationsPage() {
  const session = await requireStaff("/dashboard/integrations");

  const loaded = await loadTogether([
    listHubApiKeys(session),
    listHubEndpoints(session),
    listHubDeliveries(session),
    hubTotals(session),
  ] as const);

  const header = (
    <PageHeader
      title="Integrations"
      description="Scoped API keys, webhook destinations, delivery attempts and signatures — from one auditable surface."
    />
  );

  if (!loaded.ok) {
    return (
      <>
        {header}
        <PanelProblem label="Integrations" />
      </>
    );
  }

  const [keys, endpoints, deliveries, totals] = loaded.value;

  return (
    <>
      {header}

      <StatStrip
        className="mb-6"
        stats={[
          {
            label: "API keys",
            value: `${totals.activeKeys}/${totals.keys}`,
            hint: "active of all",
          },
          { label: "Endpoints", value: totals.endpoints },
          { label: "Deliveries", value: totals.deliveries },
          {
            label: "Failed deliveries",
            value: totals.failed,
            tone: totals.failed > 0 ? "bad" : "good",
          },
        ]}
      />

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card
          title="API keys"
          description="Scoped access to the published API"
        >
          <IntegrationsKeyForm scopes={API_SCOPES} />

          {keys.length === 0 ? (
            <EmptyState message="No API keys yet." />
          ) : (
            <Table
              headers={["Name", "Prefix", "Scope", "Last used", "Expires", ""]}
              columns={[
                {},
                {},
                { hideBelow: "lg" },
                {},
                { hideBelow: "xl" },
                {},
              ]}
            >
              {keys.map((key) => (
                <tr
                  key={key.id}
                  className="transition-colors hover:bg-zinc-800/25"
                >
                  <td className="whitespace-nowrap px-3 py-2.5 text-zinc-200">
                    {key.name}
                    {!key.isActive ? (
                      <span className="ml-1.5 text-[12px] text-zinc-500">
                        revoked
                      </span>
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[12px] text-zinc-400">
                    tvk_{key.prefix}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap gap-1">
                      {key.scopes.map((scope) => (
                        <Badge key={scope} value="unused">
                          {scope}
                        </Badge>
                      ))}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[12px] text-zinc-500">
                    {key.lastUsedAt
                      ? key.lastUsedAt.toISOString().slice(0, 16).replace("T", " ")
                      : "never used"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[12px] text-zinc-500">
                    {key.expiresAt
                      ? key.expiresAt.toISOString().slice(0, 10)
                      : "no expiry"}
                  </td>
                  <td className="px-3 py-2.5">
                    {key.isActive ? (
                      <IntegrationsKeyRevoke keyId={key.id} />
                    ) : (
                      <span className="text-[11px] text-zinc-600">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Card>

        <Card
          title="Webhook endpoints"
          description="Where the platform sends events"
        >
          <IntegrationsWebhookForm events={WEBHOOK_EVENTS} />

          {endpoints.length === 0 ? (
            <EmptyState message="No endpoints yet." />
          ) : (
            <Table
              headers={["Endpoint", "Events", "Deliveries", "Signed", ""]}
              columns={[{}, {}, { align: "right" }, {}, {}]}
            >
              {endpoints.map((endpoint) => (
                <tr
                  key={endpoint.id}
                  className="transition-colors hover:bg-zinc-800/25"
                >
                  <td className="max-w-[28ch] truncate px-3 py-2.5 font-mono text-[12px] text-zinc-300">
                    {endpoint.url}
                    {!endpoint.isActive ? (
                      <span className="ml-1.5 text-[12px] text-zinc-500">
                        removed
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap gap-1">
                      {endpoint.events.map((event) => (
                        <Badge key={event} value="unused">
                          {event}
                        </Badge>
                      ))}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right tabular text-zinc-300">
                    {endpoint.deliveries}
                    {endpoint.failedDeliveries > 0 ? (
                      <span className="ml-1 text-[12px] text-rose-500">
                        {endpoint.failedDeliveries} failed
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2.5">
                    {endpoint.signed ? (
                      <Badge value="active">hmac</Badge>
                    ) : (
                      <Badge value="failed">unsigned</Badge>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    {endpoint.isActive ? (
                      <IntegrationsEndpointRemove endpointId={endpoint.id} />
                    ) : (
                      <span className="text-[11px] text-zinc-600">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>

      <Card
        title="Delivery attempts"
        description={`${deliveries.length} shown — newest first`}
      >
        {deliveries.length === 0 ? (
          <EmptyState
            message="Nothing has been delivered yet. A delivery is written when the platform emits an event."
          />
        ) : (
          <Table
            headers={[
              "When",
              "Event",
              "Endpoint",
              "State",
              "Tries",
              "Response",
              "Error",
              "",
            ]}
            columns={[
              {},
              {},
              { hideBelow: "lg" },
              {},
              { align: "right", numeric: true },
              { align: "right", numeric: true },
              {},
              {},
            ]}
          >
            {deliveries.map((delivery) => (
              <tr
                key={delivery.id}
                className="transition-colors hover:bg-zinc-800/25"
              >
                <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[12px] text-zinc-500">
                  {delivery.createdAt.toISOString().slice(0, 16).replace("T", " ")}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[12.5px] text-zinc-300">
                  {delivery.event}
                </td>
                <td className="max-w-[22ch] truncate px-3 py-2.5 font-mono text-[11.5px] text-zinc-500">
                  {delivery.endpointUrl}
                </td>
                <td className="px-3 py-2.5">
                  <Badge value={tone(delivery.status)}>
                    {delivery.status}
                  </Badge>
                </td>
                <td className="px-3 py-2.5 text-right tabular text-zinc-400">
                  {delivery.attempts}
                </td>
                <td className="px-3 py-2.5 text-right tabular text-zinc-300">
                  {delivery.responseCode ?? "—"}
                </td>
                <td className="max-w-[26ch] truncate px-3 py-2.5 text-[12px] text-rose-500">
                  {delivery.error ?? "—"}
                </td>
                <td className="px-3 py-2.5">
                  {delivery.status === "failed" ? (
                    <IntegrationsDeliveryRedeliver deliveryId={delivery.id} />
                  ) : (
                    <span className="text-[11px] text-zinc-600">—</span>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}

        <p className="mt-4 text-[12px] leading-relaxed text-zinc-500">
          A delivery is retried by the worker with a jittered backoff and
          given up on after five attempts. The header on every request is{" "}
          <span className="font-mono text-zinc-400">X-Tenvik-Signature</span>,
          carrying the timestamp and the digest of{" "}
          <span className="font-mono text-zinc-400">&quot;&lt;timestamp&gt;.&lt;body&gt;&quot;</span>{" "}
          — the same shape Stripe and GitHub use, so a receiver has probably
          implemented it before. The published API itself is at{" "}
          <Link
            href="/api/v1/me"
            className="text-zinc-400 underline decoration-zinc-700 underline-offset-2 hover:text-emerald-400"
          >
            /api/v1/me
          </Link>
          .
        </p>
      </Card>
    </>
  );
}

/**
 * The badge tone for a delivery's state.
 *
 * A delivery that is still pending is the platform's own state, not a
 * failure, and it is drawn as pending rather than as a problem.
 */
function tone(status: string): string {
  switch (status) {
    case "delivered":
      return "resolved";
    case "failed":
      return "failed";
    case "pending":
      return "pending";
    default:
      return "unused";
  }
}
