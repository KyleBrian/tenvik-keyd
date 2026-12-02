# Mobile Sasa SMS integration

Tenvik sends transactional SMS through Mobile Sasa v2. Africa's Talking remains
the WhatsApp provider; it is not used as an automatic SMS fallback.

## Server environment

Configure these values in the server environment (Vercel, worker or deployment
secret store). Never expose the API token to browser code or commit real values.

| Variable | Purpose |
| --- | --- |
| `MOBILESASA_API_TOKEN` | Server-side Mobile Sasa token with message-send scope. |
| `MOBILESASA_SENDER_ID` | Approved general transactional sender ID. |
| `MOBILESASA_OTP_SENDER_ID` | Dedicated approved OTP sender with duplicate sends enabled. |
| `MOBILESASA_TIMEOUT_MS` | HTTP timeout; defaults to 15000. |
| `MOBILESASA_DLR_CALLBACK_URL` | Optional public HTTPS override for the DLR endpoint. |
| `MOBILESASA_WEBHOOK_SECRET` | Signing secret from Mobile Sasa Settings → Webhooks. |

If `MOBILESASA_DLR_CALLBACK_URL` is empty, Tenvik derives the callback URL
from `APP_URL` (or `APP_BASE_URL`) as `/api/webhooks/mobilesasa/dlr`.

## Delivery reports

Each v2 send includes a tenant-prefixed tracking ID and the per-message callback
URL. The receiver is:

`POST /api/webhooks/mobilesasa/dlr`

The endpoint verifies the raw-body HMAC-SHA256 signature from
`X-MobileSasa-Signature`, including its five-minute timestamp window, before
parsing the payload. It uses the tenant prefix to restore the database RLS
context, then updates the notification's separate delivery fields. Provider
acceptance (`sent`) is not confused with handset delivery.

DLR delivery is at-least-once. Updates are idempotent, and a final delivery
outcome cannot be overwritten by a later interim `Sent` report. Unknown or old
tracking IDs are acknowledged without changing another tenant's records.

## Provider setup

1. Create a Mobile Sasa API token scoped to send messages.
2. Configure the approved general sender ID.
3. Configure a dedicated OTP sender and enable duplicate sends for it.
4. In Mobile Sasa Settings → Webhooks, copy the webhook signing secret into
   `MOBILESASA_WEBHOOK_SECRET`.
5. Ensure `APP_URL` is the public HTTPS application URL, or set
   `MOBILESASA_DLR_CALLBACK_URL` explicitly.
6. Deploy the server/worker with the same provider settings.
7. Send one controlled test to the account's registered phone while the trial
   restriction applies. Confirm both API acceptance and a subsequent DLR before
   enabling customer traffic.

Do not blindly retry ambiguous network timeouts: the provider may have accepted
the request even when the client did not receive its response. Reconcile using
the stable tracking ID and delivery reports.
