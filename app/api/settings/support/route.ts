import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { audit, auditContext } from "@/lib/audit";
import {
  readSupportSettings,
  saveSupportSettings,
} from "@/lib/support-settings";

/**
 * The support policy.
 *
 * How long a ticket may take, what happens to a query that arrives, and
 * what the customer and the agent are told when it is opened.
 *
 * The templates are the operator's own words with the platform's
 * placeholders in them. The agent rules are the operator's own routing:
 * a keyword and an agent, in the order they want them tried.
 */

export async function GET() {
  const auth = await apiPermission("manageSettings");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  return json(await readSupportSettings(auth.session.tenantId));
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
    return typeof value === "string" ? value : "";
  };

  const number = (name: string, fallback: number): number => {
    const raw = text(name).trim();
    if (raw.length === 0) return fallback;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : fallback;
  };

  const preferredAction = text("preferredAction").trim();
  const action =
    preferredAction === "forward" || preferredAction === "both"
      ? preferredAction
      : "ticket";

  const rules = parseRules(form.getAll("agentKeyword"), form.getAll("agentName"));

  const sources = form
    .getAll("sources")
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.trim())
    .filter((value) => value.length > 0);

  await saveSupportSettings(session.tenantId, {
    targetResolutionHours: number("targetResolutionHours", 24),
    firstResponseHours: number("firstResponseHours", 2),
    preferredAction: action,
    forwardToEmail: text("forwardToEmail").trim(),
    notifyCustomerOnCreate: form.get("notifyCustomerOnCreate") === "on",
    notifyCustomerSubject: text("notifyCustomerSubject"),
    notifyCustomerBody: text("notifyCustomerBody"),
    acknowledgeBySms: form.get("acknowledgeBySms") === "on",
    acknowledgeSmsBody: text("acknowledgeSmsBody"),
    notifyAgentOnCreate: form.get("notifyAgentOnCreate") === "on",
    notifyAgentSubject: text("notifyAgentSubject"),
    notifyAgentBody: text("notifyAgentBody"),
    notifyAgentBySms: form.get("notifyAgentBySms") === "on",
    notifyAgentSmsBody: text("notifyAgentSmsBody"),
    notifyAgentOnAssignment: form.get("notifyAgentOnAssignment") === "on",
    notifyAgentOnReassignment: form.get("notifyAgentOnReassignment") === "on",
    reassignmentNoticeBody: text("reassignmentNoticeBody"),
    agentRules: rules,
    sources: sources.length > 0 ? sources : ["portal", "phone", "email"],
  });

  await audit(
    auditContext(session, req),
    "settings.support_updated",
    "tenant",
    session.tenantId,
    {
      after: {
        targetResolutionHours: number("targetResolutionHours", 24),
        firstResponseHours: number("firstResponseHours", 2),
        preferredAction: action,
        agentRules: rules.length,
      },
    },
  );

  return json({ ok: true });
}

/**
 * The agent rules, from two parallel lists of form fields.
 *
 * A blank keyword with a blank agent is dropped — it is an empty row in a
 * form, not a rule. A rule with a keyword and no agent is kept, because it
 * is a deliberate "match this, and it waits for somebody to claim it".
 */
function parseRules(
  keywords: FormDataEntryValue[],
  names: FormDataEntryValue[],
): Array<{ keyword: string; agent: string }> {
  const rules: Array<{ keyword: string; agent: string }> = [];

  for (let index = 0; index < keywords.length; index += 1) {
    const rawKeyword = keywords[index];
    const rawName = names[index];

    const keyword =
      typeof rawKeyword === "string" ? rawKeyword.trim() : "";
    const agent = typeof rawName === "string" ? rawName.trim() : "";

    if (keyword.length === 0 && agent.length === 0) continue;
    rules.push({ keyword, agent });
  }

  return rules;
}
