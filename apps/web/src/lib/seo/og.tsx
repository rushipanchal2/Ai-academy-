import { ImageResponse } from "next/og";

export const OG_SIZE = { width: 1200, height: 630 };

/** Shared 1200x630 card: brand mark, eyebrow, title, footer line. System font only (no network fetch at render). */
export function ogCard({ eyebrow, title, footer }: { eyebrow: string; title: string; footer: string }) {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between",
        padding: 72, background: "linear-gradient(135deg, #0b0b1a 0%, #1e1b4b 55%, #4c1d95 100%)", color: "white" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 18, fontSize: 34, fontWeight: 700 }}>
          <div style={{ width: 56, height: 56, borderRadius: 14, display: "flex", alignItems: "center", justifyContent: "center",
            background: "linear-gradient(135deg, #6366f1, #8b5cf6, #d946ef)", fontSize: 30 }}>▲</div>
          AI Academy
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ fontSize: 28, color: "#c4b5fd", textTransform: "uppercase", letterSpacing: 3 }}>{eyebrow}</div>
          <div style={{ fontSize: title.length > 60 ? 54 : 68, fontWeight: 700, lineHeight: 1.1 }}>{title.slice(0, 110)}</div>
        </div>
        <div style={{ fontSize: 26, color: "#a5b4fc" }}>{footer}</div>
      </div>
    ),
    OG_SIZE,
  );
}
