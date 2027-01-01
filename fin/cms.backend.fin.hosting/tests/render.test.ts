import { test } from "node:test";
import { link, OURS, save } from "@qino/qino/fin.hosting";
import { subscribe } from "@qino/qino/fin.subscription";
import { assert, assertEquals, assertStringIncludes } from "@qino/qino/tests";

import { backendNode, inRequest, withFinApp } from "../../tests/app.ts";
import api from "../nodeApi.ts";
import { backendDashboardWidget, backendRowWidget } from "../plugin.ts";
import { render } from "../render.ts";

import type { App, Ctx } from "@qino/qino";

const FIN = ["fin.payment", "fin.invoice", "fin.subscription", "fin.hosting"];
const BASE = "http://qino.test/backend/domains";

type Answer = { ok: boolean; message?: string; url?: string };

const customer = (app: App, organization: string) =>
  app.db.table("usr").insert({ active: 1, pw: "", superuser: 0, given_name: "", family_name: "", organization }).then(Number);

test("domains: the list shows owner, aliases, host and billing, flags what is not billed for registration or hosting", async () => {
  await withFinApp(FIN, async (app) => {
    const node = backendNode(app, "/backend/domains");
    const anna = await customer(app, "Anna AG");
    await save(app, "anna.ch", { usrId: anna, registrar: "Hostpoint", host: "plesk:s3" });
    await save(app, "anna.com", { aliasOf: "anna.ch", registrar: "infomaniak" }); // its own registration: to bill
    await save(app, "unbilled.ch", { usrId: anna, host: "plesk:s3" }); // registered by the customer, hosted by us
    await save(app, "theirs.ch", { usrId: anna }); // the customer keeps it elsewhere: nothing to bill
    await save(app, "ours.ch", { usrId: OURS, registrar: "infomaniak" });
    await save(app, "nobodys.ch", { registrar: "infomaniak" });
    const sub = await subscribe(app, { usrId: anna, name: "Webspace", price: 24000, currency: "CHF", start: "2026-01-01" });
    await link(app, "anna.ch", sub, "hosting");

    await save(app, "anna.net", { aliasOf: "anna.ch" }); // nothing to bill: folded under its domain
    const page = String(await inRequest(app, BASE, (ctx) => render(node, { ctx })));
    assertStringIncludes(page, `<a href="/backend/domains?id=anna.ch">anna.ch</a>`);
    assertStringIncludes(page, `<tr data-alias-of="anna.ch" hidden>`);
    assertStringIncludes(page, `<button data-aliases="anna.ch" class=u2-unstyle>+1</button>`);
    assertStringIncludes(page, `<tr>\n        <td style="white-space:nowrap"><small>↳</small> <a href="/backend/domains?id=anna.com">`); // to bill: shown
    assert(/<small>Hosting<\/small> Webspace <small>CHF\s240\.00 \/ year<\/small>/.test(page)); // Intl puts a no-break space
    const row = (name: string) => page.slice(page.lastIndexOf(`>${name}</a>`)).split("<tr>")[0];
    assertStringIncludes(row("anna.ch"), "Domain not billed"); // its hosting is, its registration not
    assert(!row("anna.ch").includes("Hosting not billed"));
    assertStringIncludes(row("unbilled.ch"), "Hosting not billed");
    assertStringIncludes(row("unbilled.ch"), "plesk:s3");
    assertStringIncludes(row("ours.ch"), "Ours");
    assert(!row("ours.ch").includes("not billed"));
    assert(!row("theirs.ch").includes("not billed"));
    assertStringIncludes(page, `>no customer</small>`);
    assertStringIncludes(page, "Anna AG");

    const filtered = String(await inRequest(app, `${BASE}?search=ours`, (ctx) => render(node, { ctx })));
    assert(filtered.includes("ours.ch") && !filtered.includes("?id=theirs.ch")); // the to-do card lists the others still
    // searched for, an alias shows unfolded
    assert(!String(await inRequest(app, `${BASE}?search=anna.com`, (ctx) => render(node, { ctx }))).includes("data-alias-of="));

    const widget = String(await inRequest(app, BASE, async () => backendDashboardWidget(app, await node.page())));
    assertStringIncludes(widget, "<b>7</b> domains · <small class=u2-badge style=\"--color:var(--orange)\">4 to do");
    assertStringIncludes(widget, "?id=anna.com"); // what is to do, linked to the domain
    const card = String(await inRequest(app, BASE, async () => backendRowWidget.usr(app, anna, await node.page())));
    assertStringIncludes(card, "anna.com");
    assertEquals(String(await inRequest(app, BASE, async () => backendRowWidget.usr(app, anna + 1, await node.page()))), "");
  });
});

test("domains: one is added, changed, linked, unlinked and removed; refusals come back as message", async () => {
  await withFinApp(FIN, async (app) => {
    const node = backendNode(app, "/backend/domains");
    const as = (run: (ctx: Ctx) => Promise<unknown>) => inRequest(app, BASE, run) as Promise<Answer>;
    const anna = await customer(app, "Anna AG");
    // named after no domain: nothing links it by itself, here it is done by hand
    const sub = await subscribe(app, { usrId: anna, name: "Domain", price: 2500, currency: "CHF", start: "2026-01-01" });

    const added = await as(() => api(node, { save: { name: "Anna.CH", usrId: String(anna), aliasOf: "", registrar: "" } }));
    assertEquals(added.url, "/backend/domains?id=anna.ch");
    assertEquals((await as(() => api(node, { save: { name: "nonsense", usrId: "" } }))).message, "not a domain: nonsense");

    const detail = String(await inRequest(app, `${BASE}?id=anna.ch`, (ctx) => render(node, { ctx })));
    assertStringIncludes(detail, `<option value="${sub}">Domain`); // the owner's subscription, ready to link
    assertStringIncludes(detail, "data-remove=");

    await as(() => api(node, { link: { id: "anna.ch", subscription: String(sub), kind: "domain" } }));
    assertEquals(await app.db.one`SELECT ref FROM subscription WHERE id = ${sub}`, "fin.hosting:anna.ch/domain");
    const linked = String(await inRequest(app, `${BASE}?id=anna.ch`, (ctx) => render(node, { ctx })));
    assertStringIncludes(linked, `data-unlink="${sub}"`);
    assertStringIncludes(linked, "It cannot be removed: Subscriptions still run for it.</small>");
    assertEquals((await as(() => api(node, { remove: "anna.ch" }))).ok, false);

    await as(() => api(node, { unlink: { id: "anna.ch", subscription: String(sub) } }));
    const saved = { id: "anna.ch", usrId: String(OURS), aliasOf: "", registrar: "Infomaniak", host: "plesk:s3" };
    assertEquals((await as(() => api(node, { save: saved }))).ok, true);
    const row = await app.db.row`SELECT usr_id, registrar, host FROM fin_hosting_domain WHERE name = 'anna.ch'`;
    assertEquals([row?.usr_id, row?.registrar, row?.host], [OURS, "Infomaniak", "plesk:s3"]); // "0": ours, not none
    assertEquals((await as(() => api(node, { remove: "anna.ch" }))).url, "/backend/domains");
    assertStringIncludes(String(await inRequest(app, `${BASE}?id=anna.ch`, (ctx) => render(node, { ctx }))), "No domain anna.ch");
  });
});

test("domains: the customer is searched for, \"Ours\" among them; only the chosen one is in the page", async () => {
  await withFinApp([...FIN, "cms"], async (app) => {
    const node = backendNode(app, "/backend/domains");
    const anna = await customer(app, "Anna AG"), bert = await customer(app, "Bert GmbH");
    await save(app, "anna.ch", { usrId: anna });
    const find = (users: string) => inRequest(app, BASE, () => api(node, { users })) as Promise<{ value: number; label: string }[]>;
    assertEquals((await find("Bert")).map((u) => [u.value, u.label]), [[bert, "Bert GmbH"]]); // a company without a person
    assertEquals((await find("our")).map((u) => u.value), [OURS]);
    const all = (await find("")).map((u) => u.value);
    assert(all[0] === OURS && all.includes(anna) && all.includes(bert));
    const page = String(await inRequest(app, `${BASE}?id=anna.ch`, (ctx) => render(node, { ctx })));
    assertStringIncludes(page, `<option value="${anna}" selected>Anna AG`);
    assert(!page.includes("Bert GmbH"));
  });
});

test("domains: an alias's page offers no customer and no host — they are its domain's — but its own subscriptions to link", async () => {
  await withFinApp(FIN, async (app) => {
    const node = backendNode(app, "/backend/domains");
    const anna = await customer(app, "Anna AG");
    await save(app, "anna.ch", { usrId: anna });
    await save(app, "anna.com", { aliasOf: "anna.ch" });
    await subscribe(app, { usrId: anna, name: "Hosting", price: 24000, currency: "CHF", start: "2026-01-01" });
    const page = String(await inRequest(app, `${BASE}?id=anna.com`, (ctx) => render(node, { ctx })));
    assert(!page.includes("name=usrId") && !page.includes("name=host") && page.includes("data-link="));
    assert(!page.includes("<option value=hosting>")); // nor a hosting to link
    assertStringIncludes(page, `<option selected>anna.ch`);
    // saved without a customer field, it stays its domain's
    await inRequest(app, BASE, () => api(node, { save: { id: "anna.com", aliasOf: "anna.ch", registrar: "x" } }));
    assertEquals(await app.db.one`SELECT usr_id FROM fin_hosting_domain WHERE name = 'anna.com'`, anna);
  });
});

test("domains: sources are added, changed without showing the secret, and removed", async () => {
  await withFinApp([...FIN, "fin.hosting.plesk"], async (app) => {
    const node = backendNode(app, "/backend/domains");
    const as = (run: (ctx: Ctx) => Promise<unknown>) => inRequest(app, BASE, run) as Promise<Answer>;
    const source = { name: "s3", type: "plesk", url: "https://s3.example.com:8443", user: "admin", secret: "s3cr3t" };
    assertEquals((await as(() => api(node, { source }))).ok, true);
    const page = String(await inRequest(app, BASE, (ctx) => render(node, { ctx })));
    assertStringIncludes(page, `<button data-source-dialog>Edit</button><template>`); // changed in a dialog
    assertStringIncludes(page, `value="admin"`);
    assertStringIncludes(page, `placeholder="unchanged"`);
    assert(!page.includes("s3cr3t"));
    assertStringIncludes(page, "<button data-sync"); // a source there: something to sync
    assertEquals((await as(() => api(node, { source: { ...source, type: "nowhere" } }))).message, "no source type nowhere");
    await as(() => api(node, { removeSource: "s3" }));
    assert(!String(await inRequest(app, BASE, (ctx) => render(node, { ctx }))).includes("data-source-dialog>Edit"));
  });
});
