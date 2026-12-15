import { test } from "node:test";
import { ApiError, contacts, Db, fs } from "@qino/qino";
import { assertEquals, assertRejects, assertStringIncludes, authAttemptDbSchema, contactDbSchema, DbFileManager, fileDbSchema, fakeT, journal, messagingDbSchema as messageSchema, templatePlaceholders } from "@qino/qino/tests";
import { outbox, pendingContacts } from "@qino/qino/messaging";

import { inbound } from "../lib/settings.ts";
import { addEmail, messagingChannel, send, setTransport, verifyEmail } from "../mod.ts";
import { api } from "../plugin.ts";

import type { App } from "@qino/qino";

async function makeApp() {
  const db = new Db("sqlite::memory:");
  await db.migrate({ properties: { ...fileDbSchema.properties, ...messageSchema.properties, ...contactDbSchema.properties, ...authAttemptDbSchema.properties } });
  await db.query`CREATE TABLE usr (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT, given_name TEXT, family_name TEXT, organization TEXT, lang TEXT)`;
  await db.query`CREATE TABLE grp (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT)`;
  await db.query`CREATE TABLE log (id INTEGER PRIMARY KEY AUTOINCREMENT)`;
  await db.loadTables();
  await db.table("usr").insert({ username: "one@qino.test", given_name: "One", family_name: "User" });
  await db.table("usr_contact").insert({ type: "email", address: "one@qino.test", usr_id: 1, main: true, created: 1 });
  const dir = await fs.tempDir();
  const app = {
    db,
    dir,
    settings: {
      core: { _secret: "test-secret" },
      "messaging.email": { address: "app@qino.test", name: "Qino", inbound: {}, transport: { smtp: {} } },
    },
    url: () => Promise.resolve("https://qino.test/"),
    modules: { linked: () => [{ name: "messaging", plugin: { templatePlaceholders } }] },
    t: fakeT,
  } as unknown as App;
  app.dbFiles = new DbFileManager(app, dir + "/files/");
  return app;
}

async function close(app: App) {
  await new Promise((r) => setTimeout(r, 0)); // send leaves contact bookkeeping running on purpose
  await app.db.close();
  await fs.remove(app.dir, { recursive: true });
}

test("a sender name with a comma is quoted, or the From header holds two addresses", async () => {
  const app = await makeApp();
  const sent: Record<string, unknown>[] = [];
  setTransport(app, { send: (message) => (sent.push(message as Record<string, unknown>), Promise.resolve({ successful: true, messageId: "<q@qino.test>" })) });
  (app.settings as Record<string, Record<string, unknown>>)["messaging.email"].name = 'Ada "A", Example';

  await send(app, { usr: 1 }, "Hello");
  assertEquals(sent[0].sender, { address: "app@qino.test", name: '"Ada \\"A\\", Example"' });
  assertEquals((sent[0].recipients as unknown[])[0], { address: "one@qino.test", name: "One User" }, "a plain name stays as it is");

  await close(app);
});

test("a mail to a user reaches their address and lands in the journal", async () => {
  const app = await makeApp();
  const sent: Record<string, unknown>[] = [];
  setTransport(app, { send: (message) => (sent.push(message as Record<string, unknown>), Promise.resolve({ successful: true, messageId: "<a@qino.test>" })) });

  assertEquals(await send(app, { usr: 1 }, { title: "Invoice", text: "Attached." }), 1);
  assertEquals(String(sent[0].subject), "Invoice");
  assertEquals(String((sent[0].sender as { address: string }).address), "app@qino.test");
  assertEquals(sent[0].replyRecipients, []);
  assertEquals(String((sent[0].recipients as { address: string }[])[0].address), "one@qino.test");

  const [journaled] = await journal(app);
  assertEquals(journaled.channel, "email");
  assertEquals(journaled.title, "Invoice");
  assertEquals(journaled.text, "Attached.");
  // the mail's own Message-ID, not the transport's receipt id: bounces and replies name it so
  const messageId = String(sent[0].messageId);
  assertStringIncludes(messageId, "@qino.test");
  assertEquals((await app.db.row`SELECT external_id FROM message_delivery`)?.external_id, `<${messageId}>`);
  assertEquals(journaled.deliveries, [{ id: 1, usr_id: 1, address: "one@qino.test", username: "one@qino.test", sent: journaled.deliveries[0].sent, due: null, attempts: 0, error: null }]);

  await close(app);
});

test("an inbound address becomes Reply-To unless the message overrides it", async () => {
  const app = await makeApp();
  const settings = (app.settings as unknown as Record<string, Record<string, unknown>>)["messaging.email"];
  settings.inbound = { enabled: true, address: "inbox@qino.test" };
  settings.transport = { smtp: { user: "mailbox", host: "mail.qino.test", pass: "secret" } };
  const sent: Record<string, unknown>[] = [];
  setTransport(app, { send: (message) => (sent.push(message as Record<string, unknown>), Promise.resolve({ successful: true })) });

  assertEquals(await inbound(app), {
    enabled: true, address: "inbox@qino.test", host: "mail.qino.test", port: 993,
    secure: true, user: "mailbox", pass: "secret", mailbox: "INBOX",
  });
  await send(app, { usr: 1 }, "First");
  await send(app, { usr: 1 }, { text: "Second", replyTo: "person@qino.test" });
  assertEquals((sent[0].replyRecipients as { address: string }[])[0].address, "inbox@qino.test");
  assertEquals((sent[1].replyRecipients as { address: string }[])[0].address, "person@qino.test");

  await close(app);
});

test("what only email understands survives the queue", async () => {
  const app = await makeApp();
  app.modules = { linked: () => [{ name: "messaging", plugin: { templatePlaceholders } }, { plugin: { messagingChannel } }] } as unknown as App["modules"];
  const sent: Record<string, unknown>[] = [];
  let up = false;
  setTransport(app, {
    send: (message) => {
      if (!up) throw new Error("connection refused"); // ours, not the address's
      sent.push(message as Record<string, unknown>);
      return Promise.resolve({ successful: true });
    },
  });

  assertEquals(await send(app, { usr: 1 }, { text: "Answer me", replyTo: "person@qino.test" }), 0);
  const [held] = await app.db.query`SELECT * FROM message_delivery`;
  assertEquals(held.sent, null);
  assertEquals(held.attempts, 1);

  up = true;
  await app.db.exec`UPDATE message_delivery SET due = ${1}`;
  assertEquals(await outbox(app), 1);
  // the column holds the text, the journal's data the rest — together they are the same mail again
  assertEquals((sent[0].replyRecipients as { address: string }[])[0].address, "person@qino.test");

  // naming no template means the main one — stored by name, so the queue wraps it the same way
  await app.db.table("message_template").insert({ name: "letter", channel: "email", main: true, text: "Hello\n\n{{content}}" });
  up = false;
  await send(app, { usr: 1 }, "Later");
  assertEquals(await app.db.one`SELECT template FROM message ORDER BY id DESC LIMIT 1`, "letter");
  up = true;
  await app.db.exec`UPDATE message_delivery SET due = ${1} WHERE sent IS NULL`;
  assertEquals(await outbox(app), 1);
  assertStringIncludes(String((sent[1].content as { text: string }).text), "Hello");
  await send(app, { usr: 1 }, { text: "Bare", template: null });
  assertEquals(await app.db.one`SELECT template FROM message ORDER BY id DESC LIMIT 1`, null, "null is none");

  await close(app);
});

test("a debug redirect is journaled as a delivery that never reached the recipient", async () => {
  const app = await makeApp();
  const settings = (app.settings as unknown as Record<string, Record<string, unknown>>)["messaging.email"];
  settings.debugTo = "dev@qino.test";
  const sent: Record<string, unknown>[] = [];
  setTransport(app, { send: (message) => (sent.push(message as Record<string, unknown>), Promise.resolve({ successful: true })) });

  assertEquals(await send(app, { usr: 1 }, { title: "Invoice", text: "Attached." }), 1);
  assertEquals(String((sent[0].recipients as { address: string }[])[0].address), "dev@qino.test");
  assertEquals(String(sent[0].subject), "Debug! Invoice");

  const [journaled] = await journal(app);
  assertEquals(journaled.deliveries.map((d) => [d.address, d.error]), [["one@qino.test", "redirected to debug address dev@qino.test"]]);
  await new Promise((r) => setTimeout(r, 0));
  assertEquals((await contacts(app.db, 1, "email"))[0].error, null, "a redirect says nothing about the address");

  // a refusal marks it, and a group send leaves it out from then on
  settings.debugTo = "";
  setTransport(app, { send: () => Promise.resolve({ successful: false, errorMessages: ["550 no such user"] }) });
  assertEquals(await send(app, { usr: 1 }, "Hi"), 0);
  await app.db.exec`INSERT INTO grp (name) VALUES ('Newsletter')`;
  await app.db.exec`CREATE TABLE usr_grp (usr_id INTEGER, grp_id INTEGER)`;
  await app.db.loadTables();
  await app.db.table("usr_grp").insert({ usr_id: 1, grp_id: 1 });
  assertEquals(await send(app, { grp: 1 }, "News"), 0);
  assertEquals(await app.db.one`SELECT COUNT(*) FROM message WHERE grp_id = ${1}`, 0, "nobody to send to: nothing journaled");

  await close(app);
});

test("literal addresses find owners, keep sending past invalid ones, and journal every result", async () => {
  const app = await makeApp();
  setTransport(app, { send: () => Promise.resolve({ successful: false, errorMessages: ["mailbox full"] }) });
  const errors: string[] = [];

  assertEquals(await send(app, { email: ["one@qino.test", "invalid", "other@qino.test"] }, "Hello", { onError: (error) => errors.push(error) }), 0);

  const [journaled] = await journal(app);
  assertEquals(journaled.text, "Hello");
  assertEquals(journaled.deliveries.map((d) => [d.address, d.usr_id, d.error]), [
    ["one@qino.test", 1, "mailbox full"],
    ["invalid", null, "Use an email address such as name@example.com"],
    ["other@qino.test", null, "mailbox full"],
  ]);
  assertEquals(errors, ["mailbox full", "Use an email address such as name@example.com", "mailbox full"]);
  setTransport(app, { send: () => Promise.resolve({ successful: false, errorMessages: [] }) });
  await send(app, { email: "other@qino.test" }, "Test", { onError: (error) => errors.push(error) });
  assertEquals(errors.at(-1), `mail sending failed: {"successful":false,"errorMessages":[]}`); // silent failure, said out loud

  await close(app);
});

test("a markdown mail carries both parts, a plain one only text", async () => {
  const app = await makeApp();
  const sent: Record<string, unknown>[] = [];
  setTransport(app, { send: (message) => (sent.push(message as Record<string, unknown>), Promise.resolve({ successful: true })) });

  await send(app, { usr: 1 }, { text: "Hi **there**", format: "md" });
  assertEquals((sent[0].content as { html: string; text: string }).html, "<p>Hi <strong>there</strong></p>");
  assertEquals((sent[0].content as { html: string; text: string }).text, "Hi there");

  await send(app, { usr: 1 }, "Hi **there**");
  assertEquals(sent[1].content, { text: "Hi **there**" });

  const [plain, markdown] = await journal(app); // newest first: the plain mail, then the markdown one
  assertEquals([markdown.text, markdown.format], ["Hi **there**", "md"]); // the journal keeps the source
  assertEquals([plain.text, plain.format], ["Hi **there**", null]);
  await close(app);
});

test("email carries generic attachments as MIME files", async () => {
  const app = await makeApp();
  const sent: Record<string, unknown>[] = [];
  setTransport(app, { send: (message) => (sent.push(message as Record<string, unknown>), Promise.resolve({ successful: true })) });

  await send(app, { usr: 1 }, {
    text: "Files attached.",
    attachments: [
      new File(["invoice"], "invoice.txt", { type: "application/pdf" }),
      { name: "terms.txt", type: "application/pdf", content: new TextEncoder().encode("terms") },
    ],
  });

  const files = sent[0].attachments as { filename: string; contentType: string; content: unknown }[];
  assertEquals(files.map((file) => [file.filename, file.contentType]), [
    ["invoice.txt", "application/pdf"],
    ["terms.txt", "application/pdf"],
  ]);
  // upyo 0.6 may hand the content over as a reader factory instead of bytes
  const text = async (content: unknown) =>
    new Response(typeof content === "function" ? ReadableStream.from(await content()) : await content as BodyInit).text();
  assertEquals(await Promise.all(files.map((file) => text(file.content))), ["invoice", "terms"]);

  const [journaled] = await journal(app);
  assertEquals(journaled.attachments.map((file) => [file.name, file.mime, file.size, file.sort]), [
    ["invoice.txt", "application/pdf", 7, 0],
    ["terms.txt", "application/pdf", 5, 1],
  ]);
  assertEquals(await fs.text((await app.dbFiles.file(Number(journaled.attachments[0].file_id))).path), "invoice");
  await close(app);
});

test("an attachment without a type is journaled with the one its name tells", async () => {
  const app = await makeApp();
  setTransport(app, { send: () => Promise.resolve({ successful: true }) });
  await send(app, { usr: 1 }, { text: "Card attached.", attachments: [{ name: "card.pdf", content: new Uint8Array([37, 80, 68, 70]) }] });
  const [journaled] = await journal(app);
  assertEquals(journaled.attachments.map((file) => file.mime), ["application/pdf"]);
  await close(app);
});

test("unsubscribe headers ride along only where the message offers the way out", async () => {
  const app = await makeApp();
  const db = app.db;
  await db.exec`INSERT INTO grp (name) VALUES ('Newsletter')`;
  await db.exec`CREATE TABLE usr_grp (usr_id INTEGER, grp_id INTEGER)`;
  await db.loadTables();
  await db.table("usr_grp").insert({ usr_id: 1, grp_id: 1 });
  await db.table("message_template").insert({
    name: "news", channel: "email", main: 1, format: "md", text: "{{content}}\n\n[{{unsubscribe}}]",
  });
  const sent: Record<string, unknown>[] = [];
  setTransport(app, { send: (message) => (sent.push(message as Record<string, unknown>), Promise.resolve({ successful: true })) });

  await send(app, { grp: 1 }, { title: "News", text: "Hello.", format: "md" });
  const headers = sent[0].headers as Headers;
  assertStringIncludes(headers.get("List-Unsubscribe") ?? "", "messaging/unsubscribe/");
  assertEquals(headers.get("List-Unsubscribe-Post"), "List-Unsubscribe=One-Click");

  // the same mail without the template: nothing to leave, so the client is offered nothing
  await send(app, { grp: 1 }, { title: "News", text: "Hello.", format: "md", template: null });
  assertEquals((sent[1].headers as Headers).get("List-Unsubscribe"), null);

  // a selection is a union: someone named beside the group is not in it, and has nothing to leave
  await db.table("usr").insert({ username: "two@qino.test", given_name: "Two" });
  await db.table("usr_contact").insert({ type: "email", address: "two@qino.test", usr_id: 2, main: true, created: 1 });
  await send(app, { grp: 1, usr: [2] }, { title: "News", text: "Hello.", format: "md" });
  const address = (mail: Record<string, unknown>) => String((mail.recipients as { address: string }[])[0].address);
  const both = new Map(sent.slice(2).map((mail) => [address(mail), mail]));
  assertEquals(both.size, 2);
  assertStringIncludes((both.get("one@qino.test")!.headers as Headers).get("List-Unsubscribe") ?? "", "unsubscribe/");
  assertEquals((both.get("two@qino.test")!.headers as Headers).get("List-Unsubscribe"), null);
  assertStringIncludes((both.get("two@qino.test")!.content as { text: string }).text, "[]"); // the placeholder stays empty too
  await close(app);
});

test("the connection pool serves the batch and is closed after it", async () => {
  const app = await makeApp();
  let closed = 0;
  setTransport(app, {
    send: () => Promise.resolve({ successful: true }),
    closeAllConnections: () => (closed++, Promise.resolve()),
  });

  assertEquals(await send(app, { email: ["one@qino.test", "other@qino.test"] }, "Hello"), 2);
  assertEquals(closed, 1); // once for the batch, not once per mail
  await close(app);
});

test("a failure that names no reason is tried once more on a fresh connection", async () => {
  const app = await makeApp();
  let sends = 0, closed = 0;
  setTransport(app, {
    send: () => Promise.resolve(++sends === 1 ? { successful: false, errorMessages: [""] } : { successful: true }),
    closeAllConnections: () => (closed++, Promise.resolve()),
  });
  assertEquals(await send(app, { email: "one@qino.test" }, "Hello"), 1);
  assertEquals([sends, closed], [2, 2]); // once more after the silent failure, and once for the batch

  const errors: string[] = [];
  setTransport(app, { send: () => Promise.resolve({ successful: false, errorMessages: ["mailbox full"] }) });
  await send(app, { email: "one@qino.test" }, "Hello", { onError: (error) => errors.push(error) });
  assertEquals(errors, ["mailbox full"]); // a server that says why is believed the first time
  await close(app);
});

test("a user verifies an address by mailed code and cannot claim another user's", async () => {
  const app = await makeApp();
  const sent: Record<string, unknown>[] = [];
  setTransport(app, { send: (message) => (sent.push(message as Record<string, unknown>), Promise.resolve({ successful: true })) });
  await app.db.table("usr").insert({ username: "two" });

  assertEquals((await addEmail(app, 2, " Two@Qino.Test ")).address, "two@qino.test");
  assertEquals(await contacts(app.db, 2, "email"), []); // nothing is the user's before the code
  assertEquals((await pendingContacts(app, "email", 2)).map((c) => c.address), ["two@qino.test"]);
  const code = String((sent[0].content as { text: string }).text).match(/\d{6}/)![0];

  await assertRejects(() => verifyEmail(app, 2, "two@qino.test", "000000"), ApiError, "Verification code is invalid");
  assertEquals(Boolean((await verifyEmail(app, 2, "two@qino.test", code)).main), true);
  assertEquals(await pendingContacts(app, "email", 2), []);
  await assertRejects(() => addEmail(app, 2, "one@qino.test"), ApiError, "Email address is unavailable");

  setTransport(app, { send: () => Promise.resolve({ successful: false, errorMessages: ["mailbox unknown"] }) });
  await assertRejects(() => addEmail(app, 2, "three@qino.test"), ApiError, "mailbox unknown");

  await close(app);
});

// it receives sign-in codes, so an open session is not enough to change it
test("adding or removing one's own e-mail address needs a fresh proof", () => {
  // deno-lint-ignore no-explicit-any
  assertEquals((api as any).emails.post.requireStepUp, true);
  // deno-lint-ignore no-explicit-any
  assertEquals((api as any).email[":address"].delete.requireStepUp, true);
});
