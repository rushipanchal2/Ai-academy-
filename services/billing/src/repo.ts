import type { Pool } from "pg";
import type { Coupon, OrderSummary, Quote } from "@academy/shared/billing";
import type { Seller } from "./config.js";
import type { RzpPayment } from "./razorpay.js";

export type Buyer = {
  id: string; email: string; full_name: string | null; phone_e164: string | null;
  state_code: string | null; gstin: string | null; is_suspended: boolean;
};
export type CourseRow = { id: string; slug: string; title: string; price_paise: number; published: boolean };
export type OrderRow = {
  id: string; user_id: string; course_id: string; course_title: string; status: string; total_paise: number;
  razorpay_order_id: string | null; buyer: { name: string | null; email: string; phone: string | null };
  quote: Quote;
};
export type InvoiceRow = {
  id: string; order_id: string; user_id: string; number: string; issued_at: string;
  seller: Omit<Seller, "invoice_prefix" | "sac_code">;
  buyer: { name: string | null; email: string; phone: string | null; state_code: string | null; gstin: string | null };
  sac_code: string; description: string; supply_type: "intra" | "inter"; place_of_supply: string;
  list_paise: number; discount_paise: number; taxable_paise: number; gst_rate_bp: number;
  cgst_paise: number; sgst_paise: number; igst_paise: number; total_paise: number;
  payment_id: string | null; payment_method: string | null; coupon_code: string | null;
};
export type PaidResult = { order_id: string; newly_paid: boolean; invoice_id: string | null; invoice_number: string | null };
export type WebhookClaim = "new" | "retry" | "done";

export interface BillingRepo {
  course(id: string): Promise<CourseRow | null>;
  buyer(userId: string): Promise<Buyer | null>;
  isEnrolled(userId: string, courseId: string): Promise<boolean>;
  isAdmin(userId: string): Promise<boolean>;
  couponByCode(code: string): Promise<Coupon | null>;
  couponUsage(couponId: string, userId: string): Promise<{ total: number; byUser: number }>;
  orderByIdempotency(userId: string, key: string): Promise<OrderRow | null>;
  insertOrder(o: { userId: string; courseId: string; courseTitle: string; quote: Quote; couponId: string | null;
    buyer: OrderRow["buyer"] & { state_code: string | null; gstin: string | null }; idempotencyKey: string }): Promise<OrderRow>;
  setRazorpayOrderId(orderId: string, rzpOrderId: string): Promise<void>;
  order(orderId: string): Promise<OrderRow | null>;
  orderByRazorpayId(rzpOrderId: string): Promise<OrderRow | null>;
  markPaid(orderId: string, payment: RzpPayment | null, seller: Seller): Promise<PaidResult>;
  recordPayment(orderId: string, p: RzpPayment): Promise<void>;
  claimWebhook(eventId: string, event: string, payload: unknown): Promise<WebhookClaim>;
  finishWebhook(eventId: string, result: string, error?: string): Promise<void>;
  listOrders(filter: { userId?: string; limit: number }): Promise<OrderSummary[]>;
  invoice(id: string): Promise<InvoiceRow | null>;
  stats(): Promise<{ paid30_paise: number; paid30_count: number; pending7_count: number }>;
  listCoupons(): Promise<(Coupon & { description: string | null; redemptions: number })[]>;
  upsertCoupon(c: Omit<Coupon, "id"> & { description: string | null; created_by: string }): Promise<string>;
  setCouponActive(id: string, active: boolean): Promise<boolean>;
}

const ORDER_COLS = `o.id, o.user_id, o.course_id, o.course_title, o.status, o.total_paise::int, o.razorpay_order_id, o.buyer,
  o.list_paise::int, o.discount_paise::int, o.taxable_paise::int, o.gst_rate_bp, o.supply_type, o.place_of_supply,
  o.cgst_paise::int, o.sgst_paise::int, o.igst_paise::int, o.coupon_code`;

type RawOrder = Record<string, unknown> & { buyer: OrderRow["buyer"] };
const toOrder = (r: RawOrder): OrderRow => ({
  id: r.id as string, user_id: r.user_id as string, course_id: r.course_id as string, course_title: r.course_title as string,
  status: r.status as string, total_paise: r.total_paise as number, razorpay_order_id: r.razorpay_order_id as string | null,
  buyer: r.buyer,
  quote: {
    listPaise: r.list_paise as number, discountPaise: r.discount_paise as number, taxablePaise: r.taxable_paise as number,
    gstRateBp: r.gst_rate_bp as number, supplyType: r.supply_type as Quote["supplyType"], placeOfSupply: r.place_of_supply as string,
    cgstPaise: r.cgst_paise as number, sgstPaise: r.sgst_paise as number, igstPaise: r.igst_paise as number,
    totalPaise: r.total_paise as number, couponCode: r.coupon_code as string | null,
  },
});

const COUPON_COLS = `id, code, kind, percent_off, amount_off_paise::int as amount_off_paise, course_id, max_redemptions, per_user_limit,
  starts_at, ends_at, active`;

export class PgBillingRepo implements BillingRepo {
  constructor(private pool: Pool) {}

  private async one<T>(sql: string, params: unknown[]): Promise<T | null> {
    const r = await this.pool.query(sql, params);
    return (r.rows[0] as T | undefined) ?? null;
  }

  course(id: string) {
    return this.one<CourseRow>(`select id, slug, title, price_paise::int as price_paise, published from public.billing_course($1)`, [id]);
  }
  buyer(userId: string) {
    return this.one<Buyer>(`select * from public.billing_buyer($1)`, [userId]);
  }
  async isEnrolled(userId: string, courseId: string) {
    return (await this.one<{ ok: boolean }>(`select public.billing_is_enrolled($1, $2) as ok`, [userId, courseId]))?.ok ?? false;
  }
  async isAdmin(userId: string) {
    return (await this.one<{ ok: boolean }>(`select public.billing_is_admin($1) as ok`, [userId]))?.ok ?? false;
  }
  couponByCode(code: string) {
    return this.one<Coupon>(`select ${COUPON_COLS} from billing.coupons where code = $1`, [code]);
  }
  async couponUsage(couponId: string, userId: string) {
    const r = await this.one<{ total: number; by_user: number }>(
      `select count(*)::int as total, count(*) filter (where user_id = $2)::int as by_user
         from billing.coupon_redemptions where coupon_id = $1`, [couponId, userId]);
    return { total: r?.total ?? 0, byUser: r?.by_user ?? 0 };
  }
  async orderByIdempotency(userId: string, key: string) {
    const r = await this.one<RawOrder>(`select ${ORDER_COLS} from billing.orders o where o.user_id = $1 and o.idempotency_key = $2`, [userId, key]);
    return r && toOrder(r);
  }
  async insertOrder(o: Parameters<BillingRepo["insertOrder"]>[0]) {
    const q = o.quote;
    // ON CONFLICT: a concurrent retry with the same idempotency key returns the first row.
    const r = await this.one<RawOrder>(
      `with ins as (
         insert into billing.orders (user_id, course_id, course_title, list_paise, discount_paise, taxable_paise, gst_rate_bp,
           cgst_paise, sgst_paise, igst_paise, total_paise, supply_type, place_of_supply, coupon_id, coupon_code, buyer, idempotency_key)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
         on conflict (user_id, idempotency_key) do nothing
         returning *)
       select ${ORDER_COLS} from ins o
       union all
       select ${ORDER_COLS} from billing.orders o where o.user_id = $1 and o.idempotency_key = $17 and not exists (select 1 from ins)`,
      [o.userId, o.courseId, o.courseTitle, q.listPaise, q.discountPaise, q.taxablePaise, q.gstRateBp, q.cgstPaise, q.sgstPaise,
       q.igstPaise, q.totalPaise, q.supplyType, q.placeOfSupply, o.couponId, q.couponCode, JSON.stringify(o.buyer), o.idempotencyKey]);
    // A concurrent insert committed after our snapshot: read it back.
    return r ? toOrder(r) : (await this.orderByIdempotency(o.userId, o.idempotencyKey))!;
  }
  async setRazorpayOrderId(orderId: string, rzpOrderId: string) {
    await this.pool.query(`update billing.orders set razorpay_order_id = $2 where id = $1 and razorpay_order_id is null`, [orderId, rzpOrderId]);
  }
  async order(orderId: string) {
    const r = await this.one<RawOrder>(`select ${ORDER_COLS} from billing.orders o where o.id = $1`, [orderId]);
    return r && toOrder(r);
  }
  async orderByRazorpayId(rzpOrderId: string) {
    const r = await this.one<RawOrder>(`select ${ORDER_COLS} from billing.orders o where o.razorpay_order_id = $1`, [rzpOrderId]);
    return r && toOrder(r);
  }
  async markPaid(orderId: string, payment: RzpPayment | null, seller: Seller) {
    const r = await this.one<PaidResult>(`select * from billing.mark_order_paid($1, $2, $3)`,
      [orderId, payment && JSON.stringify(payment), JSON.stringify(seller)]);
    return r!;
  }
  async recordPayment(orderId: string, p: RzpPayment) {
    // Never downgrades a captured payment (events can arrive out of order).
    await this.pool.query(
      `insert into billing.payments (id, order_id, status, method, amount_paise, error_code, error_reason, raw)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (id) do update set status = excluded.status, method = excluded.method, error_code = excluded.error_code,
         error_reason = excluded.error_reason, raw = excluded.raw, updated_at = now()
       where billing.payments.status <> 'captured' and billing.payments.order_id = excluded.order_id`,
      [p.id, orderId, p.status, p.method, p.amount, p.error_code ?? null, p.error_reason ?? p.error_description ?? null, JSON.stringify(p)]);
  }
  async claimWebhook(eventId: string, event: string, payload: unknown): Promise<WebhookClaim> {
    const r = await this.one<{ inserted: boolean; processed: boolean }>(
      `insert into billing.webhook_events as w (event_id, event, payload) values ($1, $2, $3)
       on conflict (event_id) do update set attempts = w.attempts + 1
       returning (xmax = 0) as inserted, processed_at is not null as processed`,
      [eventId, event, JSON.stringify(payload)]);
    return r!.inserted ? "new" : r!.processed ? "done" : "retry";
  }
  async finishWebhook(eventId: string, result: string, error?: string) {
    await this.pool.query(
      `update billing.webhook_events set processed_at = case when $3::text is null then now() end, result = $2, last_error = left($3, 1000)
        where event_id = $1`, [eventId, result, error ?? null]);
  }
  async listOrders(f: { userId?: string; limit: number }) {
    const r = await this.pool.query<OrderSummary>(
      `select o.id, o.course_id, o.course_title, o.status, o.total_paise::int, o.created_at, o.paid_at, o.coupon_code,
              i.id as invoice_id, i.number as invoice_number,
              (select p.method from billing.payments p where p.order_id = o.id and p.status = 'captured' limit 1) as payment_method,
              o.user_id, o.buyer->>'email' as buyer_email
         from billing.orders o left join billing.invoices i on i.order_id = o.id
        where ($1::uuid is null or o.user_id = $1)
          and (o.status <> 'created' or o.created_at > now() - case when $1::uuid is null then interval '7 days' else interval '1 day' end)
        order by o.created_at desc limit $2`, [f.userId ?? null, f.limit]);
    return r.rows;
  }
  async stats() {
    return (await this.one<{ paid30_paise: number; paid30_count: number; pending7_count: number }>(
      `select coalesce(sum(total_paise) filter (where status = 'paid' and paid_at > now() - interval '30 days'), 0)::bigint::float8 as paid30_paise,
              count(*) filter (where status = 'paid' and paid_at > now() - interval '30 days')::int as paid30_count,
              count(*) filter (where status = 'created' and created_at > now() - interval '7 days')::int as pending7_count
         from billing.orders where created_at > now() - interval '400 days'`, []))!;
  }
  invoice(id: string) {
    return this.one<InvoiceRow>(
      `select i.id, i.order_id, i.user_id, i.number, i.issued_at, i.seller, i.buyer, i.sac_code, i.description, i.supply_type,
              i.place_of_supply, i.list_paise::int, i.discount_paise::int, i.taxable_paise::int, i.gst_rate_bp, i.cgst_paise::int,
              i.sgst_paise::int, i.igst_paise::int, i.total_paise::int, i.payment_id, i.payment_method, o.coupon_code
         from billing.invoices i join billing.orders o on o.id = i.order_id where i.id = $1`, [id]);
  }
  async listCoupons() {
    const r = await this.pool.query(
      `select c.id, c.code, c.kind, c.percent_off, c.amount_off_paise::int as amount_off_paise, c.course_id, c.max_redemptions,
              c.per_user_limit, c.starts_at, c.ends_at, c.active, c.description, (select count(*)::int from billing.coupon_redemptions r where r.coupon_id = c.id) as redemptions
         from billing.coupons c order by c.created_at desc limit 200`);
    return r.rows;
  }
  async upsertCoupon(c: Parameters<BillingRepo["upsertCoupon"]>[0]) {
    const r = await this.one<{ id: string }>(
      `insert into billing.coupons (code, description, kind, percent_off, amount_off_paise, course_id, max_redemptions, per_user_limit,
                                    starts_at, ends_at, active, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       on conflict (code) do update set description = excluded.description, kind = excluded.kind, percent_off = excluded.percent_off,
         amount_off_paise = excluded.amount_off_paise, course_id = excluded.course_id, max_redemptions = excluded.max_redemptions,
         per_user_limit = excluded.per_user_limit, starts_at = excluded.starts_at, ends_at = excluded.ends_at, active = excluded.active
       returning id`,
      [c.code, c.description, c.kind, c.percent_off, c.amount_off_paise, c.course_id, c.max_redemptions, c.per_user_limit,
       c.starts_at, c.ends_at, c.active, c.created_by]);
    return r!.id;
  }
  async setCouponActive(id: string, active: boolean) {
    const r = await this.pool.query(`update billing.coupons set active = $2 where id = $1`, [id, active]);
    return r.rowCount === 1;
  }
}
