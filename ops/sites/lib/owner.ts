import { rm } from "node:fs/promises";
import { addContact } from "@qino/qino";
import { cms } from "@qino/qino/cms";

import type { App } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

/** Branches of the backend that concern the server, not the site. */
const OPERATOR = ["cms.backend.superuser", "cms.backend.system"];
/** First steps of starter.cms that need a superuser or are done already. */
const DONE = ["todo-account", "todo-mail", "todo-languages"];

/** Hands a fresh site to its owner: editor of everything, superuser of nothing. `pw` is a hash. */
export async function settle(app: App, owner: { title: string; email: string; pw: string; lang: string }): Promise<void> {
  await app.db.transaction(() => build(app, owner));
  const starter = app.modules.get("starter.cms");
  if (starter) await rm(starter.data + "superuser.txt", { force: true });
}

/** Whatever way a page comes to hold an operator's module: without a superuser it stays shut. */
export function keepOut(app: App): void {
  cms(app).on("module:access", (e) => {
    if (!e.user?.superuser && OPERATOR.some((name) => `${e.module}.`.startsWith(name + "."))) e.access = 0;
  });
}

async function build(app: App, { title, email, pw, lang }: { title: string; email: string; pw: string; lang: string }) {
  const { db, settings } = app;
  if (await db.one`SELECT id FROM usr WHERE username = ${email}`) return; // ended between commit and note
  // nobody knows the password of the starter's superuser, and nobody shall sign in with it
  await db.exec`UPDATE usr SET active = ${false} WHERE superuser = ${true}`;

  const admin = Number(await db.one`SELECT id FROM grp WHERE name = 'admin'`);
  if (!admin) throw new Error("The starter made no group admin: it has to build on starter.cms");
  const id = Number(await db.table("usr").insert({ username: email, pw, active: true, superuser: false }));
  await db.table("usr_grp").insert({ usr_id: id, grp_id: admin });
  await addContact(db, id, "email", email);

  await settings.core.langs(lang === "en" ? lang : `${lang},en`);
  await (await cms(app).node(1)).urlsGen(lang); // the CMS itself does it at the next start only
  await settings.identity.name(title);
  await settings.identity.contact.email(email);
  await settings["messaging.email"].name(title);

  await backendFor(app, admin);
  for (const name of DONE) {
    for (const node of (await cms(app).nodesByName(name)).values()) await (await node.parent())?.removeChild(node);
  }
}

/** Backend pages inherit no access, so each is granted. Reading is enough: who sees one may use it. */
async function backendFor(app: App, group: number) {
  const pageOf = async (module: string) => (await cms(app).nodeByModule(module))?.page();
  const closed = new Set((await Promise.all(OPERATOR.map(pageOf))).map((page) => page?.id));
  const grant = async (page: Node): Promise<void> => {
    if (closed.has(page.id)) return;
    await page.changeGroup(group, 1);
    for (const child of (await page.children({ type: "p" })).values()) await grant(child);
  };
  const backend = await pageOf("cms.backend");
  if (backend) await grant(backend);
}
