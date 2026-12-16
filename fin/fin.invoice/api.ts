import { Access, s, sql } from "@qino/qino";
import { found, OF_USER } from "@qino/qino/fin";

import {
  cancel, CATEGORIES, create, creditNote, finalize, issue, lines, methodsOf, pay, pdfUrl, remove, revise, setSent, update,
  writeOff,
} from "./mod.ts";

import type { ApiTree, Ctx, Params, Row } from "@qino/qino";

const LINE = s.object({
  name: s.string(),
  description: s.optional(s.string()).describe("Inline HTML (b, i, s, mark, a); newlines break."),
  quantity: s.optional(s.number()),
  unit: s.optional(s.string()),
  price: s.number().describe("Per unit, in minor units, finer if need be: 23.45 is 0.2345 CHF"),
  taxRate: s.optional(s.number().describe("Percent; none: the default (fin.invoice.taxRate)")),
  taxCategory: s.optional(s.string().describe(`EN 16931: ${CATEGORIES.join(", ")}; none: S with a rate, O without`)),
  account: s.optional(s.string().describe("Where bookkeeping books it")),
});

/** What a draft is given; changed, every field is optional. */
const VALUES = {
  currency: s.string().describe("ISO 4217"),
  lines: s.array(LINE),
  taxIncluded: s.optional(s.boolean()),
  party: s.optional(s.record().describe("The other side as printed, shaped like identity.organization")),
  usrId: s.optional(s.number().describe("The user it is for, or from")),
  ref: s.optional(s.string().describe("What it is for: <module>:<id>")),
  text: s.optional(s.string().describe("Notes below the lines: inline HTML (b, i, s, mark, a); newlines break.")),
  date: s.optional(s.string().describe("YYYY-MM-DD")),
  due: s.optional(s.string().describe("YYYY-MM-DD")),
  term: s.optional(s.number().describe("Days to pay")),
  number: s.optional(s.string().describe("The sender's, for a received invoice")),
  lang: s.optional(s.string()),
};

/** An invoice as the api shows it: its JSON read. */
function shown(row: Row) {
  const json = (value: unknown) => JSON.parse(String(value ?? "null"));
  return { ...row, party: json(row.party), data: json(row.data) };
}

/** Invoices are a superuser's here; a user sees and pays their own on a page (`cms.cont.fin.my.invoices`). */
export const api: ApiTree = {
  invoices: {
    get: {
      description: "Invoices, newest first, drafts too",
      access: Access.SUPERUSER,
      query: s.object({
        status: s.optional(s.string().describe("draft, open, paid, credited, uncollectible, canceled")),
        type: s.optional(s.string().describe("invoice, credit_note, proforma, reminder")),
        direction: s.optional(s.string().describe("out: issued, in: received")),
        ...OF_USER,
        offset: s.optional(s.number()),
      }),
      execute: async ({ status, type, direction, usrId, offset }: Params, ctx: Ctx) => {
        const where = [
          usrId == null ? null : sql`usr_id = ${Number(usrId)}`,
          status ? sql`status = ${status}` : null,
          type ? sql`type = ${type}` : null,
          direction ? sql`direction = ${direction}` : null,
        ].filter(term => term != null);
        const rows = await ctx.app.db.query`SELECT * FROM invoice
          WHERE ${where.length ? sql.join(where, " AND ") : sql`${true}`}
          ORDER BY id DESC LIMIT 100 OFFSET ${Number(offset ?? 0)}`;
        return rows.map(shown);
      },
    },
    post: {
      description: "A new draft; the id comes back",
      access: Access.SUPERUSER,
      input: s.object({
        ...VALUES,
        direction: s.optional(s.string().describe("out (default): we issue it, in: we received it")),
        type: s.optional(s.string().describe("invoice (default), or proforma: a pro forma invoice")),
      }),
      execute: (values: Params, ctx: Ctx) => {
        const direction = values.direction === "in" ? "in" : "out";
        const type = values.type === "proforma" ? "proforma" : "invoice";
        return create(ctx.app, { ...values, direction, type } as Parameters<typeof create>[1]);
      },
    },
  },

  invoice: {
    ":invoice": {
      paramSchema: s.number().describe("Invoice id"),
      resolve: async (id: number, ctx: Ctx) =>
        found(await ctx.app.db.row`SELECT * FROM invoice WHERE id = ${id}`, `invoice ${id}`),
      get: {
        description: "One invoice with its lines",
        access: Access.SUPERUSER,
        execute: async ({ invoice }: Params, ctx: Ctx) => {
          const row = invoice as Row;
          return { ...shown(row), lines: await lines(ctx.app, Number(row.id)) };
        },
      },
      patch: {
        description: "Change a draft; lines, if given, replace the old ones",
        access: Access.SUPERUSER,
        input: s.object({ ...VALUES, currency: s.optional(VALUES.currency), lines: s.optional(VALUES.lines) }),
        execute: async ({ invoice, ...values }: Params, ctx: Ctx) => {
          await update(ctx.app, Number((invoice as Row).id), values as Parameters<typeof update>[2]);
          return { ok: true };
        },
      },
      delete: {
        description: "Throw a draft away",
        access: Access.SUPERUSER,
        execute: async ({ invoice }: Params, ctx: Ctx) => {
          await remove(ctx.app, Number((invoice as Row).id));
          return { ok: true };
        },
      },
      pdf: {
        get: {
          description: "Where to download it as PDF — the print of an issued invoice, the original of a received "
          + "one — signed for this session, for some hours",
          access: Access.SUPERUSER,
          execute: ({ invoice }: Params, ctx: Ctx) => pdfUrl(ctx, invoice as Row),
        },
      },
      methods: {
        get: {
          description: "The ways to pay what is open on it: `method` and `label`",
          access: Access.SUPERUSER,
          execute: ({ invoice }: Params, ctx: Ctx) => methodsOf(ctx.app, invoice as Row),
        },
      },
      pay: {
        post: {
          description: "Start paying what is open, by one of its methods; `redirect` is where the payer goes on",
          access: Access.SUPERUSER,
          input: s.object({
            method: s.string().describe("As `methods` lists it, or just the provider to choose there"),
            return: s.optional(s.string().describe("Where the payer lands afterwards, paid or not: an address of this site")),
          }),
          execute: ({ invoice, method, return: back }: Params, ctx: Ctx) =>
            pay(ctx, invoice as Row, { method: String(method), back: back as string | undefined }),
        },
      },
      issue: { post: action("Issue a draft: it draws its number and is owed", issue) },
      cancel: {
        post: action(
          "Withdraw it: one of ours that went out by a credit note over all of it, else its number stays used",
          cancel,
        ),
      },
      revise: { post: action("Withdraw an open invoice nothing was paid on, for a draft with its content", revise) },
      creditNote: { post: action("A draft credit note for an issued invoice or reminder of ours", creditNote) },
      writeOff: { post: action("Give up what is left on an open invoice of ours: uncollectible", writeOff) },
      finalize: { post: action("Turn an issued pro forma into its invoice; the invoice's id comes back", finalize) },
      sent: {
        post: {
          description: "Say when it was sent — by post, from elsewhere; none: not yet",
          access: Access.SUPERUSER,
          input: s.object({ date: s.optional(s.string().describe("YYYY-MM-DD")) }),
          execute: async ({ invoice, date }: Params, ctx: Ctx) => {
            await setSent(ctx.app, Number((invoice as Row).id), (date as string | undefined) || null);
            return { ok: true };
          },
        },
      },
    },
  },
};

/** A superuser's step on one invoice; what it returns comes back. */
function action(description: string, fn: (app: Ctx["app"], id: number) => Promise<unknown>) {
  return {
    description,
    access: Access.SUPERUSER,
    execute: ({ invoice }: Params, ctx: Ctx) => fn(ctx.app, Number((invoice as Row).id)),
  };
}
