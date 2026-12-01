import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { audit, auditContext } from "@/lib/audit";
import { readSettings, saveSettings } from "@/lib/settings";

/**
 * The guest and rogue device policy.
 *
 * Three profiles that are not products, so they are not plans and they do
 * not appear on the shelf:
 *
 *   fixedGuest   a fixed-line customer who has not paid yet
 *   hotspotGuest a hotspot customer who has not bought a package
 *   rogue        a device on the network that nobody has claimed
 *
 * The rogue profile is the one that earns its keep. A device that is on
 * the link and is nobody's is the most expensive thing in a network that
 * nobody can bill for, so it gets the smallest speed the platform will
 * write and a short session.
 */

const SECTION = "access" as const;

export async function GET() {
  const auth = await apiPermission("manageSettings");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  return json(await readSettings(auth.session.tenantId, SECTION));
}

export async function POST(req: Request) {
  const auth = await apiPermission("manageSettings");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const session = auth.session;

  const form = await req.formData();

  const text = (name: string): string => {
    const value = form.get(name);
    return typeof value === "string" ? value.trim() : "";
  };

  const number = (name: string, fallback: number): number => {
    const raw = text(name);
    if (raw.length === 0) return fallback;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : fallback;
  };

  const profile = (
    prefix: string,
    fallbackName: string,
    fallbackDown: number,
    fallbackUp: number,
    fallbackTimeout: number,
  ) => ({
    profileName: text(`${prefix}ProfileName`) || fallbackName,
    downloadKbps: number(`${prefix}DownloadKbps`, fallbackDown),
    uploadKbps: number(`${prefix}UploadKbps`, fallbackUp),
    sessionTimeoutMinutes: number(`${prefix}SessionTimeoutMinutes`, fallbackTimeout),
  });

  await saveSettings(session.tenantId, SECTION, {
    fixedGuest: profile("fixedGuest", "guest", 1000, 1000, 15),
    hotspotGuest: profile("hotspotGuest", "guest", 1000, 1000, 15),
    rogue: profile("rogue", "quarantine", 1, 1, 15),
  });

  await audit(
    auditContext(session, req),
    "settings.access_updated",
    "tenant",
    session.tenantId,
    {
      after: {
        fixedGuest: text("fixedGuestProfileName"),
        hotspotGuest: text("hotspotGuestProfileName"),
        rogue: text("rogueProfileName"),
      },
    },
  );

  return json({ ok: true });
}
