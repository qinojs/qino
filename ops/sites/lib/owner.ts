import { rm } from "node:fs/promises";
import { addContact, getCtx, hee, login, Redirect } from "@qino/qino";
import { cms, cmsCtx, WRITE } from "@qino/qino/cms";
import { link, section, text } from "@qino/qino/starter.cms";

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

/** Branches of the backend that concern the server, not the site. */
const OPERATOR = ["cms.backend.superuser", "cms.backend.system"];
/** First steps of starter.cms that need a superuser or are done already. */
const DONE = ["todo-account", "todo-mail", "todo-languages"];
const PASSWORD = "cms.cont.my.password";
/** The one layout of the sites, instead of the starter's. */
export const LAYOUT = "cms.layout.studio.1";
/** Opens the layout's setup bar. */
const SETUP = "#studio-setup";
const STARTERS = "cms.layout.standard.2";
/** Modules a site has beside its starter. Strangers write the content: nothing here takes HTML, CSS or code. */
export const PARTS = [PASSWORD, LAYOUT, "fileEditor", "cms.cont.slideshow", "cms.cont.map.openstreet", "cms.cont.blog", "cms.cont.blog.post"];
/** And where there is AI: translation needs no more than `ai`, the text editor its assistant. */
export const AI_PARTS = ["ai", "cms.frontend.ai"];
/** Looks of the CMS itself: the owner has the choice of all that the stores offer. */
export const isTheme = (module: string): boolean => module.startsWith("cms.ui.");

const DESIGN_WAIT = 15_000;

type Owner = { title: string; email: string; lang: string };

/** Hands a fresh site to its owner: editor of everything, superuser of nothing, without a password yet. */
export async function settle(app: App, owner: Owner): Promise<void> {
  await app.db.transaction(() => build(app, owner));
  // the title is all we know: a design that suits it, as a surprise; the owner opens the site soon, so not for long
  const { designFor } = await import("@qino/qino/cms.layout.studio.1");
  await designFor(app, owner.title, { signal: AbortSignal.timeout(DESIGN_WAIT) });
  const starter = app.modules.get("starter.cms");
  if (starter) await rm(starter.data + "superuser.txt", { force: true });
}

/** Whatever way a page comes to hold an operator's module: without a superuser it stays shut. Other
 *  layouts work where they are, but none can be chosen. */
export function keepOut(app: App): void {
  cms(app).on("module:access", (e) => {
    if (!e.user?.superuser && OPERATOR.some((name) => `${e.module}.`.startsWith(name + "."))) e.access = 0;
    else if (!e.user?.superuser && e.module.startsWith("cms.layout.") && e.module !== LAYOUT) e.access = Math.min(e.access, WRITE);
  });
}

/** Who signs in came to write: every login starts in edit mode. */
export function editFirst(app: App): void {
  app.on("auth:login", async () => { await getCtx().settings.cms.editmode(true); });
  // the answer to the login form is not edited yet: the form leads on, instead of showing itself for editing
  app.on("route", ({ ctx }) => { if (ctx.userId && ctx.req.method === "POST" && ctx.req.body?.core_login != null) cmsCtx(ctx).editmode = 0; });
}

/** Signs the owner in and leads to the home page, the first time with the setup bar open, or with `superuser` the
 *  site's superuser to the start; with no `email` (a used link) to the login. */
export async function enter(ctx: Ctx, email: string, superuser = false): Promise<never> {
  const { app } = ctx;
  const id = email && (superuser ? await operator(app) : await app.db.one`SELECT id FROM usr WHERE username = ${email}`);
  const known = !!id && await login(ctx, Number(id), "sites");
  if (known && superuser) throw new Redirect(ctx.req.appUrl);
  const page = await cms(app).nodeByName(known ? "home" : "login");
  const fresh = known && !await ctx.settings["cms.frontend"].tour_seen(); // the tour follows the setup
  throw new Redirect((await page?.url() ?? ctx.req.appUrl) + (fresh ? SETUP : ""));
}

/** The starter's superuser, active but without a password: only `enter` leads in, and only a superuser may change it. */
async function operator({ db }: App) {
  const id = await db.one`SELECT id FROM usr WHERE superuser = ${true} ORDER BY id LIMIT 1`;
  if (id) await db.exec`UPDATE usr SET active = ${true}, pw = '' WHERE id = ${id}`;
  return id;
}

async function build(app: App, { title, email, lang }: Owner) {
  const { db, settings } = app;
  if (await db.one`SELECT id FROM usr WHERE username = ${email}`) return; // ended between commit and note
  // nobody knows the password of the starter's superuser, and nobody shall sign in with it
  await db.exec`UPDATE usr SET active = ${false} WHERE superuser = ${true}`;

  const admin = Number(await db.one`SELECT id FROM grp WHERE name = 'admin'`);
  if (!admin) throw new Error("The starter made no group admin: it has to build on starter.cms");
  const id = Number(await db.table("usr").insert({ username: email, pw: "", active: true, superuser: false }));
  await db.table("usr_grp").insert({ usr_id: id, grp_id: admin });
  await addContact(db, id, "email", email);

  await settings.core.langs(lang === "en" ? lang : `${lang},en`);
  await (await cms(app).node(1)).urlsGen(lang); // the CMS itself does it at the next start only
  await settings.identity.name(title);
  await settings.identity.contact.email(email);
  await settings["messaging.email"].name(title);

  await relayout(app);
  await backendFor(app, admin);
  for (const name of DONE) {
    for (const node of (await cms(app).nodesByName(name)).values()) await (await node.parent())?.removeChild(node);
  }
  await askPassword(app, email);
  await greet(app, title);
}

/** Every page of the starter's layout gets `LAYOUT`. So does the page that keeps the layout's own content: the footer stays. */
async function relayout(app: App): Promise<void> {
  const cm = cms(app), root = await cm.node(1), own = await cm.layoutPage(STARTERS);
  for (const page of [root, ...(await root.bough({ type: "p" })).values()]) if (page.vs.module === STARTERS) await page.set("module", LAYOUT);
  await own.set("name", LAYOUT);
  for (const lang of app.languages.all) await own.title(lang, LAYOUT);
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

/** First of the first steps: without a password the way back in is closed once the session ends. */
async function askPassword(app: App, email: string) {
  const cm = cms(app), page = await cm.nodeByName("first-steps"), signIn = await cm.nodeByName("login");
  if (!page || !signIn) return;
  const form = await section(page, "cms.cont.flexible");
  await form.settings.__inited(true);
  await text(await form.createCont({ module: "cms.cont.text" }), "main", {
    en: `<h2>Choose a password</h2>\n<p>You are signed in until you close the browser. With a password you get back in, under ${link(signIn, "Login")} with ${hee(email)}.</p>`,
    de: `<h2>Passwort wählen</h2>\n<p>Sie sind angemeldet, bis Sie den Browser schliessen. Mit einem Passwort kommen Sie wieder hinein, unter ${link(signIn, "Anmelden")} mit ${hee(email)}.</p>`,
    fr: `<h2>Choisir un mot de passe</h2>\n<p>Vous êtes connecté jusqu'à la fermeture du navigateur. Avec un mot de passe, vous pourrez revenir, sous ${link(signIn, "Connexion")} avec ${hee(email)}.</p>`,
    it: `<h2>Scegliere una password</h2>\n<p>Siete connessi finché non chiudete il browser. Con una password potrete rientrare, sotto ${link(signIn, "Accesso")} con ${hee(email)}.</p>`,
  });
  await form.createCont({ module: PASSWORD });
  const block = (await form.parent())!, main = (await block.parent())!;
  await main.insertBefore(block, (await main.conts())[1]); // below the greeting
}

/** The starter's welcome explains how to sign in and start editing. The owner is past that. */
async function greet(app: App, title: string) {
  const cm = cms(app), home = await cm.nodeByName("home"), steps = await cm.nodeByName("first-steps");
  const node = (await home?.bough({ type: "c" }))?.values().find((c) => c.vs.module === "cms.cont.text");
  if (!node || !steps) return;
  const h1 = `<h1>${hee(title)}</h1>\n`;
  await text(node, "main", {
    en: `${h1}<p>Click this text and write your own.</p>\n<p>${link(steps, "First steps")} shows what is left to do, such as choosing a password.</p>`,
    de: `${h1}<p>Klicken Sie in diesen Text und schreiben Sie Ihren eigenen.</p>\n<p>Unter ${link(steps, "Erste Schritte")} steht, was noch zu tun ist, zum Beispiel ein Passwort wählen.</p>`,
    fr: `${h1}<p>Cliquez dans ce texte et écrivez le vôtre.</p>\n<p>${link(steps, "Premiers pas")} indique ce qu'il reste à faire, par exemple choisir un mot de passe.</p>`,
    it: `${h1}<p>Cliccate su questo testo e scrivete il vostro.</p>\n<p>${link(steps, "Primi passi")} mostra cosa resta da fare, per esempio scegliere una password.</p>`,
  });
}
