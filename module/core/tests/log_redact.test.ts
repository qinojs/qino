import { test } from "node:test";
import { fs } from "../lib/fs.ts";
import { App } from "../mod.ts";
import { assertEquals } from "./deps.ts";
import { redactBody, redactQuery } from "../lib/ctx/init.ts";

test("log: query values that grant access are redacted, the rest is kept", () => {
  const cases: [string, string][] = [
    // a signed dbFile link stays replayable once it is in the log; short values vanish entirely
    ["https://x.tld/dbFile/7/a.jpg?exp=123&sig=abc", "https://x.tld/dbFile/7/a.jpg?exp=123&sig=-----"],
    // long ones keep a prefix: recognisable across log lines, useless as a credential
    ["https://x.tld/a?sig=abcdefghijklmnopqrstuvwxyz", "https://x.tld/a?sig=abcdef%E2%80%A6%2826%29"],
    // OAuth callback: code and state are single-use credentials
    ["https://x.tld/cb?code=abc&state=xyz&err=0", "https://x.tld/cb?code=-----&state=-----&err=0"],
    ["https://x.tld/a?api_token=t&password=p", "https://x.tld/a?api_token=-----&password=-----"],
    // anchored, so these are not secrets
    ["https://x.tld/a?design=flat&postcode=8000", "https://x.tld/a?design=flat&postcode=8000"],
    // what makes a request log useful stays readable
    ["https://x.tld/shop?q=schuhe&page=2", "https://x.tld/shop?q=schuhe&page=2"],
    ["https://x.tld/a/b", "https://x.tld/a/b"],
    ["", ""],
    ["not a url ?x=1", "not a url ?x=1"],
  ];
  for (const [input, want] of cases) assertEquals(redactQuery(input), want, input);
});

test("log: body values named by a sibling field or URL path are redacted", () => {
  const cases: [unknown, string, string][] = [
    // generic { name, value } (e.g. cms.backend.users)
    [{ save: 7, name: "pw", value: "s3cr3t" }, "/api/cms/node/5/api", '{"save":7,"name":"pw","value":"-----"}'],
    [{ save: 7, name: "pw", value: "very-long-secret-pw" }, "/api/cms/node/5/api", '{"save":7,"name":"pw","value":"very-l…(19)"}'],
    [{ save: 7, name: "given_name", value: "Anna" }, "/api/cms/node/5/api", '{"save":7,"name":"given_name","value":"Anna"}'],
    // other sibling key fields (dbtable, etc.)
    [{ edit: 1, field: "api_token", value: "tok123" }, "/api/cms/node/9/api", '{"edit":1,"field":"api_token","value":"-----"}'],
    // settings API: secret is in the URL path (including URL-encoded)
    [{ value: "sk_live_1234567890abcdef" }, "/api/core/settings/fin.payment.stripe/secretKey", '{"value":"sk_liv…(24)"}'],
    [{ value: "sk_live_1234567890abcdef" }, "/api/core/settings/fin.payment.stripe/secret%4bey", '{"value":"sk_liv…(24)"}'],
    [{ value: { openai: "sk-proj-12345678901234567" } }, "/api/core/settings/core/keys", '{"value":"-----"}'],
    [{ value: "My Site" }, "/api/core/settings/core/siteName", '{"value":"My Site"}'],
    // nested secret inside non-secret settings path
    [{ value: { host: "mail.x", pass: "smtp-pw" } }, "/api/core/settings/messaging.email/transport/smtp", '{"value":{"host":"mail.x","pass":"-----"}}'],
    // non-value fields on a path matching SECRET stay readable
    [{ email: "a@b.ch" }, "/de/passwort-vergessen", '{"email":"a@b.ch"}'],
    // raw primitive or array on a secret path / secret key never leaks elements
    ["raw-secret-string", "/api/core/settings/core/_secret", '"raw-se…(17)"'],
    [{ pw: ["secret-one-1234567890", "secret-two-1234567890"] }, "", '{"pw":"-----"}'],
    [null, "/api/core/settings/core/_secret", ""],
  ];
  for (const [body, path, want] of cases) assertEquals(redactBody(body, path), want, `${path} ${JSON.stringify(body)}`);
});

test("log: generic user-pw and settings secret writes never reach log.post (even when rejected)", async () => {
  const app = new App({ db: "sqlite::memory:", dir: await fs.tempDir() + "/" });
  await app.init();
  try {
    const json = (url: string, method: string, body: unknown) =>
      app.fetch(new Request(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

    // rejected (403) before handler — initLog still runs and must mask the secret
    const r1 = await json("https://example.test/api/core/settings/fin.payment.stripe/secretKey", "PUT", { value: "sk_test_supersecret99" });
    await r1.text();
    const r2 = await json("https://example.test/api/cms/node/1/api", "POST", { save: 1, name: "pw", value: "UserSecretPw!" });
    await r2.text();
    const r3 = await json("https://example.test/api/core/settings/core/siteName", "PUT", { value: "Public Title" });
    await r3.text();

    await new Promise((resolve) => setTimeout(resolve, 200));
    const posts = (await app.db.query<{ post: string }>`SELECT post FROM log ORDER BY id`).map((r) => r.post);
    assertEquals(posts.length, 3);
    assertEquals(posts[0].includes("supersecret99"), false, posts[0]);
    assertEquals(posts[0], '{"value":"sk_tes…(21)"}');
    assertEquals(posts[1].includes("UserSecretPw!"), false, posts[1]);
    assertEquals(posts[1], '{"save":1,"name":"pw","value":"-----"}');
    assertEquals(posts[2], '{"value":"Public Title"}');
  } finally {
    await app.db.close();
    await fs.remove(app.dir, { recursive: true });
  }
});
