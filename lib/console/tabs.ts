/**
 * The tabs on the subscriber detail page.
 *
 * The page used to be ten cards stacked down the screen, so the reader
 * scrolled to find anything. The tabs split it by what the reader came
 * for: who they are, what they owe, what the network knows, and the
 * fields that can be changed.
 *
 * The tab is a URL parameter rather than client state, so the page works
 * without JavaScript, every tab is linkable, and a tab survives a reload.
 */
export const DETAIL_TABS = ["overview", "billing", "network", "edit"] as const;

export type DetailTab = (typeof DETAIL_TABS)[number];

export const DEFAULT_DETAIL_TAB: DetailTab = "overview";

export function parseDetailTab(value: string | undefined): DetailTab {
  return (DETAIL_TABS as readonly string[]).includes(value ?? "")
    ? (value as DetailTab)
    : DEFAULT_DETAIL_TAB;
}
