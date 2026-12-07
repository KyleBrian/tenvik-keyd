import { z } from "zod";
import { json } from "@/lib/http";
import { withToken } from "@/lib/db";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { hashSiteRuntimeDeviceCode, normalizeSiteRuntimeDeviceCode } from "@/lib/network/device-authorization";

export const dynamic = "force-dynamic";

const ConfirmRequest = z.object({
  userCode: z.string().regex(/^[A-Fa-f0-9]{16}$/),
}).strict();

export async function POST(request: Request) {
  const limited = await limit(request, BUDGETS.general);
  if (limited) return limited;

  const parsed = ConfirmRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: "invalid_setup_code" }, { status: 400 });

  const code = normalizeSiteRuntimeDeviceCode(parsed.data.userCode);
  if (!code) return json({ error: "invalid_setup_code" }, { status: 400 });
  const codeHash = hashSiteRuntimeDeviceCode(code);
  const now = new Date();

  const confirmed = await withToken(codeHash, async (tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      UPDATE public.site_runtime_device_authorizations
      SET confirmed_at = COALESCE(confirmed_at, ${now}),
          management_token_ciphertext = NULL,
          discovery_token_ciphertext = NULL
      WHERE user_code_hash = ${codeHash}
        AND (
          confirmed_at IS NOT NULL
          OR recovery_expires_at > ${now}
        )
      RETURNING id
    `;
    return rows.length === 1;
  });

  if (!confirmed) return json({ error: "setup_confirmation_expired" }, { status: 410 });
  return json({ confirmed: true });
}
