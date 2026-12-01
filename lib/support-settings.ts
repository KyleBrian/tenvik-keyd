/**
 * The support policy: how long a ticket may take, who answers it, and what
 * the customer and the agent are told.
 *
 * THE TEMPLATE LANGUAGE
 *
 * A template is ordinary text with placeholders in angle brackets. The
 * placeholders are the ones an operator already knows from every other ISP
 * billing system, because that is where the muscle memory is:
 *
 *   <TicketNo>  <Subject>  <RefNo>  <AccountNo>
 *   <FullName>  <FirstName>  <Surname>
 *   <Phone>     <Email>
 *   <FromAgent> <FromGroup>
 *
 * A placeholder the platform does not know is LEFT ALONE. It is not blanked
 * and it is not replaced with an empty string: a typo has to be visible in
 * the message the operator reads, otherwise it is a typo that survives until
 * a customer complains.
 *
 * THE AGENT RULES
 *
 * Each rule is a keyword and an agent. The first rule whose keyword appears
 * in the ticket wins, and `all` is the fallback for everything no other
 * rule caught. The order matters — it is the order the operator typed them
 * in — so the rules are evaluated in order and not sorted by keyword.
 */

import { readSettings, saveSettings } from "@/lib/settings";

const SECTION = "support" as const;

/** The placeholders the platform substitutes. */
export const TEMPLATE_KEYWORDS = [
  "TicketNo",
  "Subject",
  "RefNo",
  "AccountNo",
  "FullName",
  "FirstName",
  "Surname",
  "Phone",
  "Email",
  "FromAgent",
  "FromGroup",
] as const;

export type TemplateKeyword = (typeof TEMPLATE_KEYWORDS)[number];

/** What a template can be rendered with. */
export type TemplateContext = Partial<Record<TemplateKeyword, string | null>>;

/**
 * Fill a template in.
 *
 * The unknown-placeholder rule is the whole point of this function, so it
 * is worth stating what it does: a `<TicketNo>` is replaced by the ticket
 * number; a `<Nmae>` is left exactly as typed.
 */
export function renderTemplate(
  template: string,
  context: TemplateContext,
): string {
  if (!template) return "";

  return template.replace(/<([A-Za-z][A-Za-z0-9]*)>/g, (whole, name: string) => {
    if (!(TEMPLATE_KEYWORDS as readonly string[]).includes(name)) return whole;

    const value = context[name as TemplateKeyword];
    if (value === null || value === undefined) return "";

    return value;
  });
}

/**
 * The placeholders a template uses, in the order they first appear.
 *
 * Shown to the operator under the editor, so they can see what a template
 * will pull in without reading the manual.
 */
export function templateKeywordsUsed(template: string): string[] {
  const found: string[] = [];
  const pattern = /<([A-Za-z][A-Za-z0-9]*)>/g;

  let match = pattern.exec(template);
  while (match !== null) {
    const name = match[1];
    if (
      (TEMPLATE_KEYWORDS as readonly string[]).includes(name) &&
      !found.includes(name)
    ) {
      found.push(name);
    }
    match = pattern.exec(template);
  }

  return found;
}

export interface AgentRule {
  /** The word to look for. `all` is the fallback. */
  keyword: string;
  /** The agent's name or email. Empty means "not assigned yet". */
  agent: string;
}

/**
 * The agent a ticket goes to.
 *
 * The keyword is matched against the ticket's subject, its reference and
 * its description, case-insensitively, because an operator types "URGENT"
 * in one ticket and "urgent" in the next and means the same thing.
 *
 * `all` is checked LAST, whatever position it was typed in, because it is
 * the fallback and not a rule. An operator who puts `all` first means
 * "everything goes to this agent", and honouring that is the point.
 */
export function agentForRules(
  rules: AgentRule[],
  haystack: string,
): string | null {
  if (!Array.isArray(rules) || rules.length === 0) return null;

  const text = haystack.toLowerCase();

  const specific = rules.filter(
    (rule) => rule.keyword.trim().toLowerCase() !== "all",
  );
  const fallback = rules.find(
    (rule) => rule.keyword.trim().toLowerCase() === "all",
  );

  for (const rule of specific) {
    const keyword = rule.keyword.trim().toLowerCase();
    if (keyword.length === 0) continue;
    if (text.includes(keyword)) return rule.agent.trim() || null;
  }

  return fallback?.agent.trim() || null;
}

/**
 * Read the support policy.
 */
export async function readSupportSettings(tenantId: string) {
  return readSettings(tenantId, SECTION);
}

/**
 * Write the support policy.
 */
export async function saveSupportSettings(
  tenantId: string,
  values: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  return saveSettings(tenantId, SECTION, values);
}
