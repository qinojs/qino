# fin

The base of the `fin.*` modules. It carries

- `usr.iban`, the **account users are paid into**. Where an invoice goes is the user's postal
  address from [user.profile](../../module/user.profile/); an invoice keeps its own copy (`party`),
  as it was when issued;
- the **texts payers and recipients read** — the invoice document, payment pages — in the
  translation namespace `fin` (`locale/`), translated once for all of them;
- the **main currency** (`fin.mainCurrency`): the books keep it, new forms suggest it. Empty, it is
  the currency of the country the organization is in (`identity`), so a Swiss site has CHF
  without setting anything. `mainCurrency(app)` reads it;
- the **helpers they share** (`mod.ts`): days on the server's calendar (`today`, `addDays`,
  `addMonths`), amounts to and from minor units (`toMinor`, `fromMinor`), a user as an invoice's
  party (`partyOf`, `nameOf`).

## API

Each fin module has an `api` (its interfaces, tools for agents), without the CMS. For now it is a
**superuser's** alone: nobody else reads or does anything there, not even with what is theirs. Lists
show everyone's, `usrId` narrows them to one user. Paid is what a provider or the bank says, never the
payer. The backend pages are the CMS's: whoever reaches them acts there, through `mod.ts`.

| Module | API |
|---|---|
| `fin` | `iban` |
| `fin.invoice` | `invoices`, `invoice/:id`, `pdf`, `methods`, `pay`, `issue`, `cancel` … |
| `fin.payment` | `payments`, `payment/:id`, record, `sync`, `cancel`, `refund` |
| `fin.payment.credit` | balance and moves, add, take |
| `fin.subscription` | `subscriptions`, `subscription/:id`, `cancel`, `plans`, `bill` |
| `fin.hosting` | `domains`, `domain/:name`, `link`, `unlink` |
| `fin.accounting`, `fin.bank` … | entries, `reverse`, `close`, VAT, lines, `assign`, camt |

A signed-in user sees what is theirs on the pages of a site, each through its own node
(`nodeApi.ts`), not through that api: `cms.cont.fin.my.invoices` (each as
PDF, pay what is open), `.subscriptions` (when they renew, cancel), `.credit`, `.domains`; the address is
`cms.cont.my.address` of user.profile. Amounts
and days in the browser come from `pub/money.js`.

## Decisions that may change

- **The api is a superuser's.** Groups per area (read, manage) — a fiduciary who books, an auditor
  who reads — or a user's own, once someone needs them.

- **One address per user.** A billing or delivery address that differs belongs to the invoice or
  order that needs it; a second one on the user only once someone needs it.
- **Little code, so far.** What else the modules share (the `ref` convention) moves here once a
  second module needs it as code.
- **Backend pages** translate in their own namespace, as every backend page does.
