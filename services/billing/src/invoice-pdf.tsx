import { Document, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { GST_STATE_NAMES } from "@academy/shared/billing";
import type { InvoiceRow } from "./repo.js";

// Built-in Helvetica has no ₹ glyph, so amounts print as "Rs." (embedding a font would add ~300 KB per service).
const money = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const rs = (paise: number) => `Rs. ${money.format(paise / 100)}`;
const date = (d: string | Date) =>
  new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeZone: "Asia/Kolkata" }).format(new Date(d));
const state = (code: string | null | undefined) => (code ? `${GST_STATE_NAMES[code] ?? "Unknown"} (${code})` : "-");

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen",
  "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const twoDigits = (n: number) => (n < 20 ? ONES[n]! : `${TENS[Math.floor(n / 10)]}${n % 10 ? " " + ONES[n % 10] : ""}`);
const threeDigits = (n: number) =>
  [n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred` : "", n % 100 ? twoDigits(n % 100) : ""].filter(Boolean).join(" ");
/** Indian numbering (lakh/crore), e.g. 589882 paise -> "Rupees Five Thousand Eight Hundred Ninety Eight and Eighty Two Paise Only". */
export function amountInWords(paise: number): string {
  const rupees = Math.floor(paise / 100);
  const p = paise % 100;
  const parts: string[] = [];
  const crore = Math.floor(rupees / 1e7), lakh = Math.floor((rupees % 1e7) / 1e5), thousand = Math.floor((rupees % 1e5) / 1e3);
  const rest = rupees % 1e3;
  if (crore) parts.push(`${threeDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rest) parts.push(threeDigits(rest));
  const r = parts.length ? parts.join(" ") : "Zero";
  return `Rupees ${r}${p ? ` and ${twoDigits(p)} Paise` : ""} Only`;
}

const s = StyleSheet.create({
  page: { padding: 36, fontSize: 9, fontFamily: "Helvetica", color: "#111827" },
  row: { flexDirection: "row", justifyContent: "space-between" },
  h1: { fontSize: 16, fontFamily: "Helvetica-Bold", marginBottom: 2 },
  muted: { color: "#6b7280" },
  bold: { fontFamily: "Helvetica-Bold" },
  box: { borderWidth: 1, borderColor: "#e5e7eb", borderRadius: 4, padding: 8, width: "49%" },
  label: { fontSize: 7, color: "#6b7280", textTransform: "uppercase", marginBottom: 3, letterSpacing: 0.5 },
  table: { marginTop: 14, borderWidth: 1, borderColor: "#e5e7eb", borderRadius: 4 },
  th: { flexDirection: "row", backgroundColor: "#f3f4f6", padding: 6, fontFamily: "Helvetica-Bold" },
  tr: { flexDirection: "row", padding: 6, borderTopWidth: 1, borderColor: "#e5e7eb" },
  totals: { marginTop: 10, marginLeft: "auto", width: "48%" },
  totalRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 2 },
  grand: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 5, marginTop: 3, borderTopWidth: 1, borderColor: "#111827", fontFamily: "Helvetica-Bold", fontSize: 11 },
  foot: { position: "absolute", bottom: 28, left: 36, right: 36, fontSize: 7, color: "#6b7280", textAlign: "center" },
});

const c = { desc: { width: "46%" }, sac: { width: "14%" }, qty: { width: "8%", textAlign: "right" as const }, amt: { width: "32%", textAlign: "right" as const } };

export function InvoiceDocument({ inv, brand }: { inv: InvoiceRow; brand: string }) {
  const halfRate = (inv.gst_rate_bp / 200).toFixed(1).replace(/\.0$/, "");
  const fullRate = (inv.gst_rate_bp / 100).toFixed(1).replace(/\.0$/, "");
  return (
    <Document title={`Invoice ${inv.number}`} author={inv.seller.legal_name} subject="Tax invoice" creator={brand} producer={brand}>
      <Page size="A4" style={s.page}>
        <View style={s.row}>
          <View>
            <Text style={s.h1}>{inv.seller.gstin ? "Tax Invoice" : "Invoice"}</Text>
            <Text style={s.muted}>Original for recipient</Text>
          </View>
          <View style={{ alignItems: "flex-end" }}>
            <Text style={s.bold}>{inv.number}</Text>
            <Text style={s.muted}>Issued {date(inv.issued_at)}</Text>
          </View>
        </View>

        <View style={[s.row, { marginTop: 16 }]}>
          <View style={s.box}>
            <Text style={s.label}>Supplier</Text>
            <Text style={s.bold}>{inv.seller.legal_name}</Text>
            <Text>{inv.seller.address}</Text>
            <Text>State: {state(inv.seller.state_code)}</Text>
            <Text>GSTIN: {inv.seller.gstin ?? "Not registered"}</Text>
            {inv.seller.email ? <Text>{inv.seller.email}</Text> : null}
          </View>
          <View style={s.box}>
            <Text style={s.label}>Billed to</Text>
            <Text style={s.bold}>{inv.buyer.name || inv.buyer.email}</Text>
            <Text>{inv.buyer.email}</Text>
            {inv.buyer.phone ? <Text>{inv.buyer.phone}</Text> : null}
            <Text>State: {state(inv.buyer.state_code ?? (inv.buyer.gstin ? inv.buyer.gstin.slice(0, 2) : null))}</Text>
            <Text>GSTIN: {inv.buyer.gstin ?? "Unregistered (B2C)"}</Text>
          </View>
        </View>

        <View style={[s.row, { marginTop: 8 }]}>
          <Text>Place of supply: {state(inv.place_of_supply)}</Text>
          <Text>Reverse charge: No</Text>
        </View>

        <View style={s.table}>
          <View style={s.th}>
            <Text style={c.desc}>Description</Text><Text style={c.sac}>SAC</Text><Text style={c.qty}>Qty</Text><Text style={c.amt}>Amount</Text>
          </View>
          <View style={s.tr}>
            <Text style={c.desc}>{inv.description}</Text><Text style={c.sac}>{inv.sac_code}</Text><Text style={c.qty}>1</Text>
            <Text style={c.amt}>{rs(inv.list_paise)}</Text>
          </View>
          {inv.discount_paise > 0 ? (
            <View style={s.tr}>
              <Text style={c.desc}>Discount{inv.coupon_code ? ` (coupon ${inv.coupon_code})` : ""}</Text><Text style={c.sac} /><Text style={c.qty} />
              <Text style={c.amt}>- {rs(inv.discount_paise)}</Text>
            </View>
          ) : null}
        </View>

        <View style={s.totals}>
          <View style={s.totalRow}><Text>Taxable value</Text><Text>{rs(inv.taxable_paise)}</Text></View>
          {inv.supply_type === "intra" ? (
            <>
              <View style={s.totalRow}><Text>CGST @ {halfRate}%</Text><Text>{rs(inv.cgst_paise)}</Text></View>
              <View style={s.totalRow}><Text>SGST/UTGST @ {halfRate}%</Text><Text>{rs(inv.sgst_paise)}</Text></View>
            </>
          ) : (
            <View style={s.totalRow}><Text>IGST @ {fullRate}%</Text><Text>{rs(inv.igst_paise)}</Text></View>
          )}
          <View style={s.grand}><Text>Total</Text><Text>{rs(inv.total_paise)}</Text></View>
        </View>
        <Text style={{ marginTop: 6 }}>Amount in words: {amountInWords(inv.total_paise)}</Text>

        <View style={{ marginTop: 18 }}>
          <Text style={s.label}>Payment</Text>
          <Text>Paid online via Razorpay{inv.payment_method ? ` (${inv.payment_method.toUpperCase()})` : ""}{inv.payment_id ? `, ref ${inv.payment_id}` : ""}.</Text>
        </View>

        <Text style={s.foot}>
          This is a computer-generated invoice and does not require a signature. {brand} · {inv.seller.legal_name}
        </Text>
      </Page>
    </Document>
  );
}

export const renderInvoicePdf = (inv: InvoiceRow, brand: string) => renderToBuffer(<InvoiceDocument inv={inv} brand={brand} />);
