import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import {
  authenticateCollector,
  nextCollectorJob,
  recordCollectorSeen,
} from "@/lib/network/discovery/collector";

export const dynamic = "force-dynamic";

/**
 * The collector's work queue.
 *
 * The collector polls this. It is authenticated by the collector's own
 * token — not by a staff session, because there is no staff member at the
 * far end of a site.
 *
 * The token authorises ONE thing: reading the work for the collector's
 * own site. It cannot read subscribers, it cannot see another operator's
 * data, and it cannot reach a site other than its own. The site id comes
 * from the collector's own record, never from the request, so a collector
 * cannot ask for another site's work.
 *
 * WHEN THERE IS NO WORK
 *
 * The answer is an empty list with a 200, not an error. A collector
 * polling every thirty seconds should not look like it is broken every
 * other time.
 */
export async function GET(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ")
    ? header.slice(7).trim()
    : "";

  if (!token) {
    return NextResponse.json(
      { error: "a collector token is required" },
      { status: 401 },
    );
  }

  const collector = await authenticateCollector(token);

  if (!collector) {
    return NextResponse.json(
      { error: "that collector token is not valid" },
      { status: 401 },
    );
  }

  const version = request.headers.get("x-collector-version");
  await recordCollectorSeen(collector, version);

  const job = await nextCollectorJob(collector);

  return json({
    collector: { name: collector.name, siteId: collector.siteId },
    job: job
      ? {
          id: job.id,
          kind: job.kind,
          siteId: job.siteId,
          range: job.range,
          ...(job.router ? { router: job.router } : {}),
        }
      : null,
  });
}
