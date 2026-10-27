import { requireStaff } from "@/lib/auth";
import { listPlans } from "@/lib/data";
import { Card, PageHeader, Input, Select, Button } from "@/components/ui";
import { TRIAL_DAYS } from "@/lib/billing/trial";

export const dynamic = "force-dynamic";

export default async function NewSubscriberPage() {
  const session = await requireStaff("/dashboard/subscribers/new");
  const plans = await listPlans(session);

  return (
    <>
      <PageHeader
        title="Add subscriber"
        description="Create a customer and put them on service"
      />

      <div className="max-w-2xl">
        <Card>
          <form method="post" action="/api/subscribers" className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Full name"
                name="fullName"
                required
                placeholder="Grace Wanjiru"
              />
              <Input
                label="Account number"
                name="accountNumber"
                required
                placeholder="ACC-0009"
                hint="Shown on the bill and used as the M-Pesa account reference"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Phone (E.164)"
                name="phone"
                required
                placeholder="254712345009"
                hint="Required for M-Pesa STK push and expiry notices"
              />
              <Input
                label="Email"
                name="email"
                type="email"
                placeholder="grace@example.co.ke"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Select
                label="Plan"
                name="planId"
                required
                options={plans.map((p) => ({
                  value: p.id,
                  label: `${p.name} — KSh ${Number(p.priceMinor / 100n).toLocaleString("en-KE")}${p.priceMinor === 0n ? " (free)" : ""}`,
                }))}
              />
              <Input
                label="Location"
                name="location"
                placeholder="Kilimani, Nairobi"
              />
            </div>

            <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4">
              <label className="flex items-start gap-3">
                <input
                  type="checkbox"
                  name="startTrial"
                  value="1"
                  defaultChecked
                  className="mt-0.5 h-4 w-4 rounded border-zinc-700 bg-zinc-900 text-emerald-600"
                />
                <span>
                  <span className="block text-sm text-zinc-200">
                    Start a {TRIAL_DAYS}-day free trial
                  </span>
                  <span className="mt-0.5 block text-xs text-zinc-500">
                    The subscriber gets real connectivity on the trial RADIUS
                    profile. When the trial ends it either converts to the paid
                    plan automatically or is suspended.
                  </span>
                </span>
              </label>

              <label className="mt-3 flex items-start gap-3">
                <input
                  type="checkbox"
                  name="trialAutoConvert"
                  value="1"
                  className="mt-0.5 h-4 w-4 rounded border-zinc-700 bg-zinc-900 text-emerald-600"
                />
                <span>
                  <span className="block text-sm text-zinc-200">
                    Auto-convert when the trial ends
                  </span>
                  <span className="mt-0.5 block text-xs text-zinc-500">
                    Sends an STK push for the first payment. Without a phone
                    number the subscription is suspended instead.
                  </span>
                </span>
              </label>
            </div>

            <div className="flex gap-2 pt-1">
              <Button type="submit">Create subscriber</Button>
            </div>
          </form>
        </Card>
      </div>
    </>
  );
}
