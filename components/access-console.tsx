"use client";

/**
 * The access accounts on a router.
 *
 * The screen answers one question first: is the router in step with the
 * platform's records. Three lists come out of that comparison —
 *
 *   missing    the platform is billing somebody who cannot connect
 *   disabled   the account is there but switched off
 *   orphaned   somebody created it by hand and nobody is billing for it
 *
 * — and the router's own accounts are listed underneath, live sessions
 * marked, because an operator asked "who is on the network right now" is
 * asking about the router and not about a database.
 *
 * The platform does not create the missing accounts by itself. It says what
 * it expects, the operator presses the button, and the router is changed.
 * A platform that quietly rewrites a router is a platform nobody lets near
 * one.
 */

import { useEffect, useState } from "react";
import { Badge, Button, Card, EmptyState, Input, Stat, Table } from "@/components/ui";

export interface AccessAccount {
  id: string;
  name: string;
  kind: "hotspot" | "pppoe";
  profile: string | null;
  limitUp: string | null;
  limitDown: string | null;
  disabled: boolean;
  comment: string | null;
  active: boolean;
  uptime: string | null;
  bytesIn: string | null;
  bytesOut: string | null;
}

export interface ExpectedAccount {
  name: string;
  kind: "hotspot" | "pppoe";
  subscriptionId: string;
  customerName: string;
  planName: string;
  downloadKbps: number;
  uploadKbps: number;
  status: string;
}

export interface Reconciliation {
  expectedCount: number;
  presentCount: number;
  missing: ExpectedAccount[];
  disabled: ExpectedAccount[];
  orphaned: AccessAccount[];
}

export interface AccessConsoleProps {
  nasDeviceId: string;
  nasName: string;
  host: string | null;
}

type State =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | {
      kind: "ready";
      accounts: AccessAccount[];
      reconciliation: Reconciliation;
      errors: string[];
    };

export function AccessConsole({ nasDeviceId, nasName, host }: AccessConsoleProps) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [hotspotName, setHotspotName] = useState("");
  const [hotspotPassword, setHotspotPassword] = useState("");
  const [pppoeName, setPppoeName] = useState("");
  const [pppoePassword, setPppoePassword] = useState("");

  async function load() {
    setState({ kind: "loading" });
    try {
      const response = await fetch(`/api/network/accounts?nasDeviceId=${nasDeviceId}`);
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setState({
          kind: "failed",
          message: payload.error ?? "the router could not be read",
        });
        return;
      }
      setState({
        kind: "ready",
        accounts: payload.accounts ?? [],
        reconciliation: payload.reconciliation ?? {
          expectedCount: 0,
          presentCount: 0,
          missing: [],
          disabled: [],
          orphaned: [],
        },
        errors: payload.errors ?? [],
      });
    } catch {
      setState({ kind: "failed", message: "the router could not be read" });
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nasDeviceId]);

  async function act(body: Record<string, string>, label: string) {
    setBusy(label);
    setMessage(null);
    try {
      const form = new FormData();
      form.set("nasDeviceId", nasDeviceId);
      for (const [key, value] of Object.entries(body)) form.set(key, value);

      const response = await fetch("/api/network/accounts", {
        method: "POST",
        body: form,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setMessage(payload.error ?? "the router refused that");
        return;
      }
      setMessage("Done. The router was changed and the list below was read back.");
      await load();
    } catch {
      setMessage("the router could not be reached");
    } finally {
      setBusy(null);
    }
  }

  if (state.kind === "loading") {
    return (
      <Card title={nasName} description={host ?? undefined}>
        <p className="text-sm text-zinc-400">Reading the router…</p>
      </Card>
    );
  }

  if (state.kind === "failed") {
    return (
      <Card title={nasName} description={host ?? undefined}>
        <EmptyState message={state.message} />
        <div className="mt-3">
          <Button onClick={() => void load()}>Try again</Button>
        </div>
      </Card>
    );
  }

  const { accounts, reconciliation, errors } = state;
  const hotspot = accounts.filter((a) => a.kind === "hotspot");
  const pppoe = accounts.filter((a) => a.kind === "pppoe");
  const live = accounts.filter((a) => a.active).length;

  return (
    <div className="space-y-4">
      <Card
        title={nasName}
        description={host ?? undefined}
        action={
          <Button onClick={() => void load()}>Read again</Button>
        }
      >
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Expected" value={reconciliation.expectedCount} />
          <Stat
            label="On the router"
            value={reconciliation.presentCount}
            tone={reconciliation.missing.length === 0 ? "good" : "warn"}
          />
          <Stat
            label="Missing"
            value={reconciliation.missing.length}
            tone={reconciliation.missing.length === 0 ? "good" : "bad"}
          />
          <Stat label="Live now" value={live} tone="good" />
        </div>

        {errors.length > 0 && (
          <p className="mt-3 text-xs text-amber-400">
            Some of this router could not be read: {errors.join(" · ")}
          </p>
        )}
      </Card>

      {reconciliation.missing.length > 0 && (
        <Card
          title="Billed, but not on the router"
          description="These subscribers are paying and cannot connect. Nothing is written until you press the button."
        >
          <Table headers={["Account", "Subscriber", "Plan", "Kind", ""]}>
            {reconciliation.missing.map((want) => (
              <tr key={`${want.kind}:${want.name}`}>
                <td className="px-3 py-2 font-mono text-zinc-200">{want.name}</td>
                <td className="px-3 py-2 text-zinc-300">{want.customerName}</td>
                <td className="px-3 py-2 text-zinc-400">{want.planName}</td>
                <td className="px-3 py-2 text-zinc-500">{want.kind}</td>
                <td className="px-3 py-2 text-right">
                  <Button
                    disabled={busy !== null}
                    onClick={() =>
                      void act(
                        {
                          action:
                            want.kind === "hotspot"
                              ? "create-hotspot"
                              : "create-pppoe",
                          name: want.name,
                          password: want.name,
                          limitUp: String(want.uploadKbps * 1000),
                          limitDown: String(want.downloadKbps * 1000),
                        },
                        `create:${want.name}`,
                      )
                    }
                  >
                    {busy === `create:${want.name}` ? "Creating…" : "Create it"}
                  </Button>
                </td>
              </tr>
            ))}
          </Table>
          <p className="mt-2 text-xs text-zinc-500">
            The account is created with the subscriber&apos;s own name as the
            password, and the plan&apos;s speed limits. Change the password
            afterwards from the accounts list.
          </p>
        </Card>
      )}

      {reconciliation.disabled.length > 0 && (
        <Card
          title="Switched off"
          description="The account is on the router but disabled, so the subscriber cannot connect."
        >
          <Table headers={["Account", "Subscriber", "Plan", ""]}>
            {reconciliation.disabled.map((want) => (
              <tr key={`${want.kind}:${want.name}`}>
                <td className="px-3 py-2 font-mono text-zinc-200">{want.name}</td>
                <td className="px-3 py-2 text-zinc-300">{want.customerName}</td>
                <td className="px-3 py-2 text-zinc-400">{want.planName}</td>
                <td className="px-3 py-2 text-right">
                  <Button
                    disabled={busy !== null}
                    onClick={() =>
                      void act(
                        {
                          action: "set-disabled",
                          kind: want.kind,
                          name: want.name,
                          disabled: "no",
                        },
                        `enable:${want.name}`,
                      )
                    }
                  >
                    {busy === `enable:${want.name}` ? "Enabling…" : "Switch it on"}
                  </Button>
                </td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      {reconciliation.orphaned.length > 0 && (
        <Card
          title="On the router, not on the platform"
          description="Somebody made these by hand. Nobody is billing for them."
        >
          <Table headers={["Account", "Kind", "Profile", "State", ""]}>
            {reconciliation.orphaned.map((account) => (
              <tr key={`${account.kind}:${account.id}`}>
                <td className="px-3 py-2 font-mono text-zinc-200">{account.name}</td>
                <td className="px-3 py-2 text-zinc-400">{account.kind}</td>
                <td className="px-3 py-2 text-zinc-500">
                  {account.profile ?? "—"}
                </td>
                <td className="px-3 py-2">
                  {account.disabled ? (
                    <Badge value="disabled" />
                  ) : account.active ? (
                    <Badge value="live" />
                  ) : (
                    <Badge value="idle" />
                  )}
                </td>
                <td className="px-3 py-2 text-right">
                  <Button
                    disabled={busy !== null}
                    onClick={() =>
                      void act(
                        {
                          action: "remove",
                          kind: account.kind,
                          name: account.name,
                        },
                        `remove:${account.name}`,
                      )
                    }
                  >
                    {busy === `remove:${account.name}` ? "Removing…" : "Remove"}
                  </Button>
                </td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      <Card
        title="Hotspot users"
        description="People who bought a code, or a walk-in account."
      >
        {hotspot.length === 0 ? (
          <EmptyState message="No hotspot users on this router." />
        ) : (
          <Table headers={["Account", "Profile", "Down / Up", "State", ""]}>
            {hotspot.map((account) => (
              <tr key={account.id}>
                <td className="px-3 py-2 font-mono text-zinc-200">{account.name}</td>
                <td className="px-3 py-2 text-zinc-400">
                  {account.profile ?? "—"}
                </td>
                <td className="px-3 py-2 font-mono text-xs text-zinc-500">
                  {account.limitDown ?? "—"} / {account.limitUp ?? "—"}
                </td>
                <td className="px-3 py-2">
                  {account.disabled ? (
                    <Badge value="disabled" />
                  ) : account.active ? (
                    <Badge value="live" />
                  ) : (
                    <Badge value="idle" />
                  )}
                </td>
                <td className="px-3 py-2 text-right">
                  <Button
                    disabled={busy !== null}
                    onClick={() =>
                      void act(
                        {
                          action: "set-disabled",
                          kind: "hotspot",
                          name: account.name,
                          disabled: account.disabled ? "no" : "yes",
                        },
                        `toggle:${account.name}`,
                      )
                    }
                  >
                    {busy === `toggle:${account.name}`
                      ? "Working…"
                      : account.disabled
                        ? "Switch on"
                        : "Switch off"}
                  </Button>
                </td>
              </tr>
            ))}
          </Table>
        )}

        <div className="mt-4 grid gap-2 border-t border-zinc-800 pt-4 sm:grid-cols-4">
          <Input
            label="Name"
            name="hotspotName"
            value={hotspotName}
            onChange={(e) => setHotspotName(e.target.value)}
            placeholder="walk-in-001"
          />
          <Input
            label="Password"
            name="hotspotPassword"
            type="password"
            value={hotspotPassword}
            onChange={(e) => setHotspotPassword(e.target.value)}
            placeholder="••••••••"
          />
          <div className="flex items-end">
            <Button
              disabled={busy !== null || !hotspotName || !hotspotPassword}
              onClick={() =>
                void act(
                  {
                    action: "create-hotspot",
                    name: hotspotName,
                    password: hotspotPassword,
                  },
                  "create-hotspot",
                )
              }
            >
              {busy === "create-hotspot" ? "Creating…" : "Add hotspot user"}
            </Button>
          </div>
        </div>
      </Card>

      <Card
        title="PPPoE secrets"
        description="People with a fixed account who dial in."
      >
        {pppoe.length === 0 ? (
          <EmptyState message="No PPPoE secrets on this router." />
        ) : (
          <Table headers={["Account", "Profile", "State", ""]}>
            {pppoe.map((account) => (
              <tr key={account.id}>
                <td className="px-3 py-2 font-mono text-zinc-200">{account.name}</td>
                <td className="px-3 py-2 text-zinc-400">
                  {account.profile ?? "—"}
                </td>
                <td className="px-3 py-2">
                  {account.disabled ? (
                    <Badge value="disabled" />
                  ) : account.active ? (
                    <Badge value="live" />
                  ) : (
                    <Badge value="idle" />
                  )}
                </td>
                <td className="px-3 py-2 text-right">
                  <Button
                    disabled={busy !== null}
                    onClick={() =>
                      void act(
                        {
                          action: "set-disabled",
                          kind: "pppoe",
                          name: account.name,
                          disabled: account.disabled ? "no" : "yes",
                        },
                        `toggle:${account.name}`,
                      )
                    }
                  >
                    {busy === `toggle:${account.name}`
                      ? "Working…"
                      : account.disabled
                        ? "Switch on"
                        : "Switch off"}
                  </Button>
                </td>
              </tr>
            ))}
          </Table>
        )}

        <div className="mt-4 grid gap-2 border-t border-zinc-800 pt-4 sm:grid-cols-4">
          <Input
            label="Name"
            name="pppoeName"
            value={pppoeName}
            onChange={(e) => setPppoeName(e.target.value)}
            placeholder="acct-0042"
          />
          <Input
            label="Password"
            name="pppoePassword"
            type="password"
            value={pppoePassword}
            onChange={(e) => setPppoePassword(e.target.value)}
            placeholder="••••••••"
          />
          <div className="flex items-end">
            <Button
              disabled={busy !== null || !pppoeName || !pppoePassword}
              onClick={() =>
                void act(
                  {
                    action: "create-pppoe",
                    name: pppoeName,
                    password: pppoePassword,
                  },
                  "create-pppoe",
                )
              }
            >
              {busy === "create-pppoe" ? "Creating…" : "Add PPPoE secret"}
            </Button>
          </div>
        </div>
      </Card>

      {message && (
        <p className="text-sm text-zinc-400">{message}</p>
      )}
    </div>
  );
}
