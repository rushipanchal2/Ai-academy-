import { Document, Page, Path, StyleSheet, Svg, Text, View, renderToBuffer } from "@react-pdf/renderer";
import QRCode from "qrcode";
import { certUrls, type CertificateView } from "@academy/shared/certificates";

const date = (d: string) => new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeZone: "Asia/Kolkata" }).format(new Date(d));
const INK = "#0f172a", MUTED = "#64748b", ACCENT = "#4f46e5", RULE = "#c7d2fe";

/** QR as one vector path (crisp at any zoom, no image decoding). Error correction M survives print smudges. */
export function qrPath(text: string): { size: number; d: string } {
  const qr = QRCode.create(text, { errorCorrectionLevel: "M" });
  const n = qr.modules.size;
  let d = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.modules.get(y, x)) d += `M${x} ${y}h1v1h-1z`;
  return { size: n, d };
}

const s = StyleSheet.create({
  page: { padding: 28, fontFamily: "Helvetica", color: INK, backgroundColor: "#ffffff" },
  frame: { flex: 1, borderWidth: 2, borderColor: ACCENT, padding: 6 },
  inner: { flex: 1, borderWidth: 0.75, borderColor: RULE, paddingVertical: 34, paddingHorizontal: 54, alignItems: "center" },
  brand: { fontSize: 11, fontFamily: "Helvetica-Bold", letterSpacing: 3, color: ACCENT, textTransform: "uppercase" },
  title: { marginTop: 22, fontSize: 30, fontFamily: "Times-Bold", letterSpacing: 1 },
  sub: { marginTop: 4, fontSize: 10, color: MUTED, letterSpacing: 2, textTransform: "uppercase" },
  lead: { marginTop: 26, fontSize: 11, color: MUTED },
  name: { marginTop: 8, fontSize: 32, fontFamily: "Times-BoldItalic", textAlign: "center" },
  rule: { marginTop: 6, width: 320, borderBottomWidth: 0.75, borderColor: RULE },
  course: { marginTop: 8, fontSize: 18, fontFamily: "Helvetica-Bold", textAlign: "center", maxWidth: 560 },
  meta: { marginTop: 8, fontSize: 10, color: MUTED },
  foot: { position: "absolute", left: 54, right: 54, bottom: 30, flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end" },
  label: { fontSize: 7, color: MUTED, textTransform: "uppercase", letterSpacing: 1 },
  value: { fontSize: 10, marginTop: 2 },
  small: { fontSize: 7, color: MUTED, marginTop: 3 },
});

export function CertificateDocument({ c, issuer, siteUrl }: { c: CertificateView; issuer: string; siteUrl: string }) {
  const url = certUrls(siteUrl, c.code).verify;
  const qr = qrPath(url);
  const level = c.course_level ? `${c.course_level[0]!.toUpperCase()}${c.course_level.slice(1)} level` : null;
  const score = c.score_pct !== null ? `Final score ${c.score_pct}%` : null;
  return (
    <Document title={`Certificate ${c.code}`} author={issuer} subject={`Certificate of completion: ${c.course_title}`}
      keywords={`certificate ${c.code}`} creator={issuer} producer={issuer}>
      <Page size="A4" orientation="landscape" style={s.page}>
        <View style={s.frame}>
          <View style={s.inner}>
            <Text style={s.brand}>{issuer}</Text>
            <Text style={s.title}>Certificate of Completion</Text>
            <Text style={s.sub}>Verified achievement</Text>
            <Text style={s.lead}>This certifies that</Text>
            <Text style={s.name}>{c.recipient_name}</Text>
            <View style={s.rule} />
            <Text style={s.lead}>has successfully completed the course</Text>
            <Text style={s.course}>{c.course_title}</Text>
            {level || score ? <Text style={s.meta}>{[level, score].filter(Boolean).join("  ·  ")}</Text> : null}

            <View style={s.foot}>
              <View>
                <Text style={s.label}>Issued</Text>
                <Text style={s.value}>{date(c.issued_at)}</Text>
                <Text style={[s.label, { marginTop: 10 }]}>Certificate ID</Text>
                <Text style={[s.value, { fontFamily: "Courier-Bold" }]}>{c.code}</Text>
              </View>
              <View style={{ alignItems: "center", width: 200 }}>
                <View style={{ width: 180, borderBottomWidth: 0.75, borderColor: MUTED }} />
                <Text style={[s.value, { fontFamily: "Helvetica-Bold" }]}>{issuer}</Text>
                <Text style={s.small}>Issuer · verify online for current status</Text>
              </View>
              <View style={{ alignItems: "center" }}>
                <Svg width={78} height={78} viewBox={`-2 -2 ${qr.size + 4} ${qr.size + 4}`}>
                  <Path d={qr.d} fill={INK} />
                </Svg>
                <Text style={s.small}>Scan to verify</Text>
                <Text style={s.small}>{url.replace(/^https?:\/\//, "")}</Text>
              </View>
            </View>
          </View>
        </View>
      </Page>
    </Document>
  );
}

export const renderCertificatePdf = (c: CertificateView, issuer: string, siteUrl: string) =>
  renderToBuffer(<CertificateDocument c={c} issuer={issuer} siteUrl={siteUrl} />);
