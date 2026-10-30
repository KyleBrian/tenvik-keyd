import { ImageResponse } from "next/og";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "Tenvik — billing software for internet service providers";

/**
 * The social card.
 *
 * It is generated rather than shipped as a bitmap, so it cannot go stale
 * and it does not put a 200KB PNG in the repository. The mark is drawn with
 * the same geometry as the real favicon: a skewed bar over a stem, in a
 * rounded square.
 */
export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: "#0C1013",
          padding: 72,
          fontFamily: "sans-serif",
        }}
      >
        {/* The mark and the wordmark. */}
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          <div
            style={{
              width: 76,
              height: 76,
              borderRadius: 18,
              background: "#11161C",
              border: "2px solid rgba(255,255,255,0.22)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
              <div
                style={{
                  width: 44,
                  height: 11,
                  background: "#FFFFFF",
                  transform: "skewX(-28deg)",
                  marginBottom: 4,
                }}
              />
              <div
                style={{
                  width: 14,
                  height: 32,
                  background: "#FFFFFF",
                  marginTop: -4,
                }}
              />
            </div>
          </div>
          <div
            style={{
              color: "#FFFFFF",
              fontSize: 40,
              fontWeight: 700,
              letterSpacing: 10,
            }}
          >
            TENVIK
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column" }}>
          <div
            style={{
              color: "#2E9E82",
              fontSize: 20,
              letterSpacing: 5,
              textTransform: "uppercase",
              marginBottom: 24,
            }}
          >
            Billing software for ISPs
          </div>
          <div
            style={{
              color: "#FFFFFF",
              fontSize: 76,
              fontWeight: 700,
              lineHeight: 1.05,
              maxWidth: 980,
            }}
          >
            Get paid, every month, automatically.
          </div>
          <div
            style={{
              color: "rgba(255,255,255,0.58)",
              fontSize: 27,
              marginTop: 26,
              maxWidth: 900,
            }}
          >
            Invoices, M-Pesa collection, RADIUS provisioning and a customer
            portal — with a ledger that balances.
          </div>
        </div>
      </div>
    ),
    size,
  );
}
