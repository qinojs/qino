import { ApiError, hee, isEmptyObject, isOn, NotFoundError, sql, unixTime } from "@qino/qino";
import { addDays, addMonths, partyOf, today } from "@qino/qino/fin";
import { create as invoice, issue, send as sendInvoice } from "@qino/qino/fin.invoice";

import type { App, Row } from "@qino/qino";

const day = (value: unknown) => String(value).slice(0, 10);

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The catalog: what is offered, at which price, per which period. */
export const plans = (app: App): Promise<Row[]> => app.db.query`SELECT * FROM subscription_plan ORDER BY name`;

/** Add a plan to the catalog, or change one: a new price applies from each subscription's next period. */
export async function plan(app: App, values: {
  id?: number;
  name: string;
  description?: string | null;
  price: number;
  currency: string;
  taxRate?: number | null;
  unit?: "month" | "year";
  count?: number;
}): Promise<number> {
  if (!Number.isFinite(values.price)) throw new ApiError(400, "fin.subscription: price in minor units");
  const fields = {
    name: values.name,
    description: values.description || null,
    price: values.price,
    currency: values.currency.toUpperCase(),
    tax_rate: values.taxRate ?? null,
    interval_unit: values.unit ?? "year",
    interval_count: values.count ?? 1,
  };
  const table = app.db.table("subscription_plan");
  if (values.id) {
    await table.update(values.id, fields);
    return values.id;
  }
  return Number(await table.insert({ ...fields, created: unixTime() }));
}

/** Take a plan from the catalog — only one no subscription is on. Resolves whether it went. */
export async function removePlan(app: App, id: number): Promise<boolean> {
  if (await app.db.one`SELECT 1 FROM subscription WHERE plan_id = ${id} LIMIT 1`) return false;
  await app.db.table("subscription_plan").delete(id);
  return true;
}

/**
 * Subscriptions with what applies to them — their own fields, else their plan's — as `label`
 * (what the invoice line says), `detail`, `text` (what it includes), `amount`, `currencyCode`,
 * `rate`, `unit`, `count`, and the first day not billed yet as `next`.
 */
async function withNext(app: App, where: Record<string, unknown> = {}): Promise<Row[]> {
  const filter = isEmptyObject(where) ? sql`${true}` : app.db.table("subscription").valuesToFragment(where, "s");
  const rows = await app.db.query`SELECT s.*,
      (SELECT MAX(i.period_end) FROM subscription_invoice i WHERE i.subscription_id = s.id) AS billed
    FROM subscription s WHERE ${filter} ORDER BY s.usr_id, s.id`;
  const catalog = new Map((await plans(app)).map((p) => [Number(p.id), p]));
  return rows.map((s) => {
    const p = catalog.get(Number(s.plan_id));
    return {
      ...s,
      plan: p,
      label: String(p ? p.name : s.name ?? ""),
      detail: p ? String(s.name ?? "") : "",
      text: String(s.description || p?.description || ""),
      amount: Number(s.price ?? p?.price),
      currencyCode: String(s.currency ?? p?.currency ?? ""),
      rate: s.tax_rate ?? p?.tax_rate ?? null,
      unit: String(s.interval_unit ?? p?.interval_unit ?? "year"),
      count: Math.max(1, Number(s.interval_count ?? p?.interval_count ?? 1) || 1),
      next: s.billed ? addDays(day(s.billed), 1) : day(s.start_date),
    };
  });
}

async function existing(app: App, id: number): Promise<Row> {
  const [s] = await withNext(app, { id });
  if (!s) throw new NotFoundError(`fin.subscription: no subscription ${id}`);
  return s;
}

/** A user's subscriptions, or all, each with what applies to it (see `withNext`). */
export const subscriptions = (app: App, usrId?: number): Promise<Row[]> =>
  withNext(app, usrId === undefined ? {} : { usr_id: usrId });

/** What a subscription may be given; empty fields take the plan's. */
type Values = {
  planId?: number | null;
  name?: string;
  description?: string | null;
  price?: number | null;
  currency?: string | null;
  taxRate?: number | null;
  unit?: "month" | "year" | null;
  count?: number | null;
  start?: string;
  end?: string | null;
  ref?: string | null;
};

/** The columns for `values`, as far as given. */
function fieldsOf(values: Values): Record<string, unknown> {
  for (const date of [values.start, values.end]) {
    if (date && !DATE.test(date)) throw new ApiError(400, "fin.subscription: dates are YYYY-MM-DD");
  }
  if (values.price != null && !Number.isFinite(values.price)) throw new ApiError(400, "fin.subscription: price in minor units");
  const map: [keyof Values, string, (v: unknown) => unknown][] = [
    ["planId", "plan_id", (v) => v || null],
    ["name", "name", (v) => v],
    ["description", "description", (v) => v || null],
    ["price", "price", (v) => v],
    ["currency", "currency", (v) => v ? String(v).toUpperCase() : null],
    ["taxRate", "tax_rate", (v) => v],
    ["unit", "interval_unit", (v) => v || null],
    ["count", "interval_count", (v) => v || null],
    ["start", "start_date", (v) => v],
    ["end", "end_date", (v) => v || null],
    ["ref", "ref", (v) => v],
  ];
  return Object.fromEntries(map.filter(([key]) => values[key] !== undefined).map(([key, column, to]) =>
    [column, to(values[key])]));
}

/** A new subscription: a plan, or what it is and costs; it begins on `start`. */
export async function subscribe(app: App, values: Values & { usrId: number; start: string }): Promise<number> {
  if (!values.planId && (!values.name || values.price == null || !values.currency)) {
    throw new ApiError(400, "fin.subscription: a plan, or a name, price and currency");
  }
  const id = Number(await app.db.table("subscription").insert({
    ...fieldsOf(values),
    usr_id: values.usrId,
    created: unixTime(),
  }));
  await saved(app, id);
  return id;
}

/** Tell who listens what a subscription is now. */
async function saved(app: App, id: number) {
  await app.fire("subscription:save", { subscription: await app.db.row`SELECT * FROM subscription WHERE id = ${id}` });
}

/**
 * Change a subscription. Plan, name, price, tax and period apply from the next period not billed
 * yet; empty takes the plan's again. The end is any day, or `null` to run on. The start only while
 * nothing was billed: the billed periods hang on it.
 */
export async function update(app: App, id: number, values: Values): Promise<void> {
  const s = await existing(app, id);
  if (values.start != null && s.billed && values.start !== day(s.start_date)) {
    throw new ApiError(400, "fin.subscription: billed already — the start stays");
  }
  const fields = fieldsOf(values);
  if (isEmptyObject(fields)) return;
  await app.db.table("subscription").update(id, fields);
  await saved(app, id);
}

/** Throw away a subscription never billed: a mistake; one billed is canceled instead. Resolves whether it went. */
export async function remove(app: App, id: number): Promise<boolean> {
  if (await app.db.one`SELECT 1 FROM subscription_invoice WHERE subscription_id = ${id} LIMIT 1`) return false;
  await app.db.table("subscription").delete(id);
  return true;
}

/** The periods of a subscription billed so far, the latest first, with their invoices. */
export const periods = (app: App, id: number): Promise<Row[]> =>
  app.db.query`SELECT * FROM subscription_invoice WHERE subscription_id = ${id} ORDER BY period_start DESC`;

/** End it with the period under way: no period begins after it. */
export async function cancel(app: App, id: number): Promise<void> {
  const s = await existing(app, id);
  await app.db.exec`UPDATE subscription SET end_date = ${s.next} WHERE id = ${id}`;
}

/** The last day the next billing run reaches: today plus the lead time (`fin.subscription.lead`). */
export const horizon = async (app: App): Promise<string> =>
  addDays(today(), Number(await app.settings["fin.subscription"].lead ?? 30));

/** Whether a subscription renews by `until`: its next period begins then at the latest, before its end. */
export const renews = (sub: Row, until: string): boolean =>
  String(sub.next) <= until && (!sub.end_date || String(sub.next) < day(sub.end_date));

/**
 * Bill what renews within the lead time (`fin.subscription.lead` days, 30): per user and currency
 * one invoice, a line per period — the plan's name, the detail and the period as its description —
 * in advance, missed periods too. Drafts to look at, issued with `fin.subscription.issue`, and
 * mailed to the customer too with `fin.subscription.send`. Stops between invoices once `signal` aborts;
 * the next run goes on. Resolves with the invoices.
 */
export async function bill(
  app: App,
  { until, signal }: { until?: string; signal?: AbortSignal } = {},
): Promise<number[]> {
  if (until && !DATE.test(until)) throw new ApiError(400, "fin.subscription: dates are YYYY-MM-DD"); // else the periods below never end
  const settings = app.settings["fin.subscription"];
  const last = until ?? await horizon(app);
  const groups = new Map<string, { usrId: number; currency: string; periods: Row[] }>();
  for (const sub of await withNext(app)) {
    // periods keep the start's day of the month: begun on the 31st, a short month ends early, the next is the 31st again
    const anchor = day(sub.start_date).slice(8);
    for (let start = String(sub.next); start <= last && (!sub.end_date || start < day(sub.end_date));) {
      // the day after the period: so many months or years on
      const following = addMonths(`${start.slice(0, 8)}${anchor}`, Number(sub.count) * (sub.unit === "month" ? 1 : 12));
      const currency = String(sub.currencyCode);
      const key = `${sub.usr_id}:${currency}`;
      groups.getOrInsertComputed(key, () => ({ usrId: Number(sub.usr_id), currency, periods: [] }))
        .periods.push({ ...sub, period_start: start, period_end: addDays(following, -1) });
      start = following;
    }
  }
  const [send, shouldIssue] = (await Promise.all([settings.send, settings.issue])).map(isOn);
  const ids: number[] = [];
  for (const { usrId, currency, periods } of groups.values()) {
    if (signal?.aborted) break;
    const usr = await app.db.row`SELECT * FROM usr WHERE id = ${usrId}`;
    if (!usr) continue;
    const lang = String(usr.lang || app.languages.def);
    const dates = new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeZone: "UTC" });
    const of = (date: string) => dates.format(new Date(`${date}T00:00:00Z`));
    const id = await app.db.transaction(async () => {
      const id = await invoice(app, {
        currency,
        usrId,
        lang,
        party: partyOf(usr),
        lines: periods.map((p) => ({
          name: String(p.label),
          // the period first, after the detail; below it what it includes
          description: hee([
            [p.detail, `${of(String(p.period_start))} – ${of(String(p.period_end))}`].filter(Boolean).join(", "),
            p.text,
          ].filter(Boolean).join("\n")), // a line's description is inline HTML
          price: Number(p.amount),
          taxRate: p.rate == null ? undefined : Number(p.rate),
        })),
      });
      for (const p of periods) {
        await app.db.table("subscription_invoice").insert({
          subscription_id: p.id,
          period_start: p.period_start,
          period_end: p.period_end,
          invoice_id: id,
        });
      }
      return id;
    });
    if (send || shouldIssue) await issue(app, id);
    if (send) await sendInvoice(app, id).catch((e) => console.error("fin.subscription: not mailed", id, e));
    ids.push(id);
  }
  return ids;
}
