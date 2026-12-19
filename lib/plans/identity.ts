/**
 * Pure package identity helpers. The slug is tenant-unique at creation;
 * the generated RADIUS group is derived from that persisted slug.
 */
export function slugify(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return cleaned.length > 0 ? cleaned.slice(0, 60) : "plan";
}

/** Generate the initial network-facing group from a package's unique slug. */
export function groupNameFor(slug: string): string {
  const cleaned = slugify(slug);
  return cleaned === "plan" ? "default" : cleaned;
}
