import { test } from "node:test";
import { App, fs, unixTime } from "@qino/qino";
import { assertEquals } from "@qino/qino/tests";

import { save, scopesOf } from "../lib/save.ts";
import { grants, token, ungrant } from "../mod.ts";

const TOKEN_URL = "https://provider.test/token";

/** An app with a plain OAuth2 provider `test` and `fn` run in it; `fetch` answers the token endpoint. */
async function withApp(answer: (form: URLSearchParams) => Record<string, unknown> | Response, fn: (app: App, calls: URLSearchParams[]) => Promise<void>) {
  const dir = await fs.tempDir();
  const app = new App({ db: "sqlite::memory:", dir: dir + "/" });
  const store = app.stores.add(new URL("../../store.json", import.meta.url));
  const real = globalThis.fetch, calls: URLSearchParams[] = [];
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url) !== TOKEN_URL) throw new Error(`unexpected fetch ${url}`);
    const form = new URLSearchParams(String(init?.body));
    calls.push(form);
    const out = answer(form);
    return out instanceof Response ? out : Response.json(out);
  }) as typeof fetch;
  try {
    await app.init();
    await store.install("auth.oauth.grant");
    await app.db.table("oauth_provider").insert({
      name: "test", authorize_url: "https://provider.test/authorize", token_url: TOKEN_URL, client_id: "cid", client_secret: "secret", scopes: "",
    });
    await fn(app, calls);
  } finally {
    globalThis.fetch = real;
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
}

const row = { usr_id: 7, provider: "test", account: "a1", label: "me@example.com" };

test("scopesOf reads space- and comma-separated scopes", () => {
  assertEquals(scopesOf("repo,gist  read:user repo"), ["repo", "gist", "read:user"]);
});

test("token: a valid one as is; only with all scopes; by account", () => withApp(() => ({}), async (app, calls) => {
  await save(app, row, { access_token: "A", expires_in: 3600, refresh_token: "R", scope: "cal mail" });
  await save(app, { ...row, account: "a2", label: "other@example.com" }, { access_token: "B", scope: "cal" });
  assertEquals(await token(app, 7, "test", ["cal", "mail"]), "A");
  assertEquals(await token(app, 7, "test", ["cal"], "other@example.com"), "B");
  assertEquals(await token(app, 7, "test", ["files"]), undefined);
  assertEquals(await token(app, 8, "test", ["cal"]), undefined);
  assertEquals(calls.length, 0);
  assertEquals((await grants(app, 7)).map((g) => [g.account, g.scopes]), [["a1", "cal mail"], ["a2", "cal"]]);
  assertEquals(await ungrant(app, 7, "test", "a2"), 1);
  assertEquals((await grants(app, 7)).length, 1);
}));

test("token: renews a due one once for concurrent calls and keeps a rotated refresh token", () => withApp(
  (form) => ({ access_token: "A2", expires_in: 3600, refresh_token: form.get("refresh_token") + "+" }),
  async (app, calls) => {
    await save(app, row, { access_token: "A", expires_in: 30, refresh_token: "R", scope: "cal" });
    assertEquals(await Promise.all([token(app, 7, "test", ["cal"]), token(app, 7, "test", ["cal"])]), ["A2", "A2"]);
    assertEquals(calls.length, 1);
    assertEquals([calls[0].get("grant_type"), calls[0].get("refresh_token"), calls[0].get("client_secret")], ["refresh_token", "R", "secret"]);
    const stored = await app.db.row`SELECT * FROM oauth_grant WHERE usr_id = 7`;
    assertEquals([stored?.access_token, stored?.refresh_token, stored?.scopes], ["A2", "R+", "cal"]);
    assertEquals(Number(stored?.expires) > unixTime() + 3000, true);
  },
));

test("token: a revoked grant clears its tokens; one without expiry stays in use", () => withApp(
  () => Response.json({ error: "invalid_grant" }, { status: 400 }),
  async (app, calls) => {
    await save(app, row, { access_token: "A", expires_in: 1, refresh_token: "R", scope: "cal" });
    assertEquals(await token(app, 7, "test", ["cal"]), undefined);
    const stored = await app.db.row`SELECT * FROM oauth_grant WHERE usr_id = 7`;
    assertEquals([stored?.access_token, stored?.refresh_token], ["", ""]);
    await save(app, { ...row, account: "a2" }, { access_token: "B", scope: "cal" });
    assertEquals(await token(app, 7, "test", ["cal"]), "B"); // the next account that still has access
    await save(app, row, { access_token: "G", scope: "repo" }); // GitHub: no expires_in, no refresh token
    assertEquals(await token(app, 7, "test", ["repo"]), "G");
    assertEquals(calls.length, 1);
  },
));
