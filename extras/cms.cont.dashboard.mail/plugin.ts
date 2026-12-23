import { html } from "@qino/qino";
import { grantUrl, token } from "@qino/qino/auth.oauth.grant";
import * as u2 from "@qino/qino/u2";

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const NAME = "cms.cont.dashboard.mail";
/** A mailbox is asked at most every minute. */
const TTL = 60_000;
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me/";
const SCOPE = "https://www.googleapis.com/auth/gmail.readonly";

const settingsSchema = {
  properties: {
    host: { type: "string", description: "IMAP host. Without, the Gmail of a connected Google account." },
    port: { type: "integer", default: 993, description: "IMAP port; 993 is TLS." },
    user: { type: "string", description: "IMAP user, mostly the address; with Gmail which connected account, the first by default." },
    pass: { type: "string", description: "IMAP password; for Gmail an app password." },
    mailbox: { type: "string", default: "INBOX", description: "Folder to look into; with Gmail a label id." },
    count: { type: "integer", minimum: 0, maximum: 20, default: 5, description: "How many unread mails to list." },
    url: { type: "string", description: "Where the heading links to, e.g. the webmail." },
    title: { type: "string", description: "Heading of the tile; the user by default." },
  },
};

export type Account = { host: string; port: number; user: string; pass: string; mailbox: string };
export type Unread = { total: number; mails: { from: string; subject: string; date: number; url?: string }[] };

const boxes = new WeakMap<App, Map<string, { at: number; unread: Promise<Unread | undefined> }>>();

/**
 * The unread mails of a mailbox, newest first: over IMAP with a host, else of the user's connected Gmail
 * (undefined if none is). Only headers are fetched: nothing is marked read.
 */
export function unread(app: App, usrId: number, account: Account, count: number): Promise<Unread | undefined> {
  const map = boxes.getOrInsertComputed(app, () => new Map());
  const key = `${account.host ? "" : usrId}/${account.user}@${account.host}:${account.port}/${account.mailbox}/${count}`, hit = map.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.unread;
  const result = account.host ? imap(account, count) : gmail(app, usrId, account, count);
  result.then((r) => r ?? map.delete(key), () => map.delete(key)); // try again on the next render
  map.set(key, { at: Date.now(), unread: result });
  return result;
}

/** `Name <address>` → its name, else the address. */
export const sender = (from = ""): string => /^\s*"?([^"<]*?)"?\s*<([^>]*)>/.exec(from)?.slice(1).find(Boolean) ?? from.trim();

async function gmail(app: App, usrId: number, { user, mailbox }: Account, count: number): Promise<Unread | undefined> {
  const bearer = await token(app, usrId, "google", [SCOPE], user || undefined);
  if (!bearer) return;
  const get = (path: string) => fetch(GMAIL + path, { headers: { authorization: `Bearer ${bearer}` }, signal: AbortSignal.timeout(8000) })
    .then(async (res) => res.ok ? res.json() : Promise.reject(new Error(`gmail: ${res.status} ${(await res.json().catch(() => ({}))).error?.message ?? ""}`)));
  const q = new URLSearchParams([["labelIds", mailbox], ["labelIds", "UNREAD"], ["maxResults", String(count)]]);
  const head = new URLSearchParams([["format", "metadata"], ["metadataHeaders", "From"], ["metadataHeaders", "Subject"]]);
  const [label, list] = await Promise.all([get(`labels/${encodeURIComponent(mailbox)}`), count ? get(`messages?${q}`) : { messages: [] }]);
  const mails = await Promise.all((list.messages ?? []).map(async ({ id }: { id: string }) => {
    const m = await get(`messages/${id}?${head}`);
    const header = (name: string) => m.payload?.headers?.find((h: { name: string }) => h.name.toLowerCase() === name.toLowerCase())?.value;
    const url = `https://mail.google.com/mail/${user ? `?authuser=${encodeURIComponent(user)}` : ""}#all/${id}`;
    return { from: sender(header("From")), subject: header("Subject") ?? "", date: Number(m.internalDate), url };
  }));
  return { total: Number(label.messagesUnread ?? 0), mails };
}

async function imap({ host, port, user, pass, mailbox }: Account, count: number): Promise<Unread> {
  const { ImapFlow } = await import("imapflow");
  const client = new ImapFlow({ host, port, secure: port === 993, auth: { user, pass }, logger: false });
  client.on("error", (e: Error) => console.warn(NAME, e.message)); // unheard, it would end the process
  await client.connect();
  try {
    const lock = await client.getMailboxLock(mailbox, { readOnly: true });
    try {
      const uids = (await client.search({ seen: false }, { uid: true })) || [];
      const last = count ? uids.slice(-count) : [];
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
  const url = String(s.url() || (s.host() ? "" : "https://mail.google.com/"));
  const head = (total?: number) => html`<header class=-head>
    ${url ? html`<a href="${url}" target=_blank rel=noopener>${name}</a>` : name}
    ${total ? html`<span class=-count>${total}</span>` : ""}
  </header>`;
  // A private mailbox: not for every visitor.
  if (!ctx.user?.superuser) return html.async`<article class=u2-card>${head()}<p>${t`Only for administrators.`}</p></article>`;
  ctx.res.headers.set("Cache-Control", "private, no-store");
  const account = {
    host: String(s.host() || ""), port: Number(s.port() || 993), user: String(s.user() || ""), pass: String(s.pass() || ""),
    mailbox: String(s.mailbox() || "INBOX"),
  };
  if (account.host && (!account.user || !account.pass)) {
    return html.async`<article class=u2-card>${head()}<p>${t`Add host, user and password of the mailbox in this tile's settings.`}</p></article>`;
  }
  const box = await unread(node.app, ctx.userId, account, Number(s.count() ?? 5)).catch((e) => { console.warn(NAME, e.message); return null; });
  if (box === undefined) {
    return html.async`<article class=u2-card>${head()}<p>${t`Add host, user and password of an IMAP mailbox in this tile's settings, or`}
      <a href="${grantUrl(ctx, "google", [SCOPE])}">${t`connect a Gmail account`}</a>.</p></article>`;
  }
  if (!box) return html.async`<article class=u2-card>${head()}<p>${t`The mailbox cannot be reached.`}</p></article>`;
  const rows = box.mails.map((m) => html`<li>
    <span class=-from>${m.from}</span>
    <u2-time datetime=${new Date(m.date).toISOString()} type=relative></u2-time>
    ${m.url ? html`<a class=-subject href="${m.url}" target=_blank rel=noopener>${m.subject}</a>` : html`<span class=-subject>${m.subject}</span>`}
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
