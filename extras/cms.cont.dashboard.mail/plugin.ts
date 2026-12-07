import { html } from "@qino/qino";
import * as u2 from "@qino/qino/u2";

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const NAME = "cms.cont.dashboard.mail";
/** A mailbox is asked at most every minute. */
const TTL = 60_000;

const settingsSchema = {
  properties: {
    host: { type: "string", description: "IMAP host, e.g. imap.gmail.com" },
    port: { type: "integer", default: 993, description: "IMAP port; 993 is TLS." },
    user: { type: "string", description: "IMAP user, mostly the address." },
    pass: { type: "string", description: "IMAP password; for Gmail an app password." },
    mailbox: { type: "string", default: "INBOX", description: "Folder to look into." },
    count: { type: "integer", minimum: 0, maximum: 20, default: 5, description: "How many unread mails to list." },
    url: { type: "string", description: "Where the heading links to, e.g. the webmail." },
    title: { type: "string", description: "Heading of the tile; the user by default." },
  },
};

export type Account = { host: string; port: number; user: string; pass: string; mailbox: string };
export type Unread = { total: number; mails: { from: string; subject: string; date: number }[] };

const boxes = new WeakMap<App, Map<string, { at: number; unread: Promise<Unread> }>>();

/** The unread mails of a mailbox, newest first. Only envelopes are fetched: nothing is marked read. */
export function unread(app: App, account: Account, count: number): Promise<Unread> {
  let map = boxes.get(app);
  if (!map) boxes.set(app, map = new Map());
  const key = `${account.user}@${account.host}:${account.port}/${account.mailbox}/${count}`, hit = map.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.unread;
  const result = ask(account, count);
  result.catch(() => map.delete(key)); // try again on the next render
  map.set(key, { at: Date.now(), unread: result });
  return result;
}

async function ask({ host, port, user, pass, mailbox }: Account, count: number): Promise<Unread> {
  const { ImapFlow } = await import("imapflow");
  const client = new ImapFlow({ host, port, secure: port === 993, auth: { user, pass }, logger: false });
  client.on("error", (e: Error) => console.warn(NAME, e.message)); // unheard, it would end the process
  await client.connect();
  try {
    const lock = await client.getMailboxLock(mailbox, { readOnly: true });
    try {
      const uids = (await client.search({ seen: false }, { uid: true })) || [];
      const last = uids.slice(-count);
      const mails: Unread["mails"] = [];
      if (last.length) {
        for await (const m of client.fetch(last, { envelope: true }, { uid: true })) {
          const from = m.envelope?.from?.[0];
          mails.push({ from: from?.name || from?.address || "", subject: m.envelope?.subject ?? "", date: new Date(m.envelope?.date ?? 0).getTime() });
        }
      }
      return { total: uids.length, mails: mails.sort((a, b) => b.date - a.date) };
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
}

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const t = node.app.t.in(NAME);
  const s = node.settings;
  u2.assets(ctx, ["class/card/card.css", "el/time/time.js"]);
  const name = String(s.title() || s.user() || "") || await t`Mail`;
  const url = String(s.url() || "");
  const head = (total?: number) => html`<header class=-head>
    ${url ? html`<a href=${url} target=_blank rel=noopener>${name}</a>` : name}
    ${total ? html`<span class=-count>${total}</span>` : ""}
  </header>`;
  // A private mailbox: not for every visitor.
  if (!ctx.user?.superuser) return html.async`<article class=u2-card>${head()}<p>${t`Only for administrators.`}</p></article>`;
  ctx.res.headers.set("Cache-Control", "private, no-store");
  const account = {
    host: String(s.host() || ""), port: Number(s.port() || 993), user: String(s.user() || ""), pass: String(s.pass() || ""),
    mailbox: String(s.mailbox() || "INBOX"),
  };
  if (!account.host || !account.user || !account.pass) {
    return html.async`<article class=u2-card>${head()}<p>${t`Add host, user and password of the mailbox in this tile's settings.`}</p></article>`;
  }
  const box = await unread(node.app, account, Number(s.count() ?? 5)).catch((e) => void console.warn(NAME, e.message));
  if (!box) return html.async`<article class=u2-card>${head()}<p>${t`The mailbox cannot be reached.`}</p></article>`;
  const rows = box.mails.map((m) => html`<li>
    <span class=-from>${m.from}</span>
    <u2-time datetime=${new Date(m.date).toISOString()} type=relative></u2-time>
    <span class=-subject>${m.subject}</span>
  </li>`);
  return html.async`<article class=u2-card>
    ${head(box.total)}
    <div class=-body>
      ${box.total ? html.async`<ul>${rows}</ul>${box.total > rows.length ? html.async`<small>${t`and more`}</small>` : ""}`
        : html.async`<p>${t`No unread mail.`}</p>`}
    </div>
  </article>`;
}

export const cms = {
  node: {
    render,
    settingsSchema,
    css: ["pub/main.css"],
    js: ["pub/main.js"],
  },
};
