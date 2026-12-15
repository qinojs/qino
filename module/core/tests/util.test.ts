import { test } from "node:test";
import { utimes } from "node:fs/promises";
import { fs } from "../lib/fs.ts";
import { assertEquals, assertThrows, testContext } from "./deps.ts";
import {
  HtmlString,
  Output,
  ensureSlash,
  header,
  hee,
  hostAllowed,
  html,
  newestMtime,
  sqlSearch,
  unhee,
  urlize,
} from "../lib/util.ts";
import { App } from "../lib/App.ts";
import { fakeRender } from "./sqlFake.ts";

test("util: hee escapes HTML-sensitive characters", () => {
  assertEquals(hee(`<a href="x&y">'ok'</a>`), "&lt;a href=&quot;x&amp;y&quot;&gt;&#039;ok&#039;&lt;/a&gt;");
  assertEquals(hee(null), "");
});

test("util: unhee undoes hee, and html`` escapes the result again", () => {
  const typed = `x" onfocus="alert(1)" <b> & 'q'`;
  assertEquals(unhee(hee(typed)), typed);
  assertEquals(unhee("A &amp; B&nbsp;&#33;&#x21; &eacute;"), "A & B\u00a0!! &eacute;"); // only what editors write
  assertEquals(unhee("&amp;lt;"), "&lt;", "one round, never two");
  // a decoded value cannot leave its attribute: html`` escapes it on the way back in
  assertEquals(String(html`<input value="${unhee("&quot;&gt;&lt;script&gt;")}">`), `<input value="&quot;&gt;&lt;script&gt;">`);
});

test("util: html template escapes values but keeps HtmlString values", () => {
  const value = `<b>x</b>`;
  const out = html`<p>${value}${new HtmlString("<br>")}</p>`;
  assertEquals(String(out), "<p>&lt;b&gt;x&lt;/b&gt;<br></p>");
  assertEquals(String(out.escaped()), "&lt;p&gt;&amp;lt;b&amp;gt;x&amp;lt;/b&amp;gt;&lt;br&gt;&lt;/p&gt;");
});

test("util: html escapes duck-typed { html } objects, coerces HtmlString input", () => {
  const value = { html: "<b>raw</b>", toString() { return this.html; } };
  assertEquals(String(html`<p>${value}</p>`), "<p>&lt;b&gt;raw&lt;/b&gt;</p>");
  assertEquals(new HtmlString(null).html, "");
  assertEquals(new HtmlString(42).html, "42");
});

test("util: html.async awaits promises, escapes plain values, keeps HtmlString", async () => {
  const out = await html.async`<p>${Promise.resolve("<b>x</b>")} ${Promise.resolve(new HtmlString("<br>"))} ${null}</p>`;
  assertEquals(String(out), "<p>&lt;b&gt;x&lt;/b&gt; <br> </p>");
});

test("util: html.async renders renderable values (Node-like .html()) recursively", async () => {
  const node = { html: () => Promise.resolve(new HtmlString("<i>raw</i>")) }; // like a cms Node/cont
  const textNode = { html: () => Promise.resolve("<plain>") };                // html() returning a string is still escaped
  const out = await html.async`<p>${node}|${Promise.resolve(node)}|${textNode}</p>`;
  assertEquals(String(out), "<p><i>raw</i>|<i>raw</i>|&lt;plain&gt;</p>");
});

test("util: html renders sync .html() too, and throws on what only html.async can await", () => {
  const box = { html: () => new HtmlString("<i>raw</i>") };
  assertEquals(String(html`<p>${box}|${{ html: () => "<plain>" }}</p>`), "<p><i>raw</i>|&lt;plain&gt;</p>");
  assertThrows(() => html`<p>${{ html: () => Promise.resolve("x") }}</p>`, TypeError, "html.async");
  assertThrows(() => html`<p>${Promise.resolve("x")}</p>`, TypeError, "html.async");
});

test("util: urlize transliterates and normalizes text", () => {
  assertEquals(urlize(" Äpfel & Öl — 100% "), "aepfel-oel-100");
  assertEquals(urlize("Beiträge &amp; Seiten"), "beitraege-seiten");
  assertEquals(urlize("foo---bar"), "foo-bar");
});

test("util: small string helpers", () => {
  assertEquals(ensureSlash("/tmp/qino"), "/tmp/qino/");
  assertEquals(ensureSlash("/tmp/qino/"), "/tmp/qino/");
});

test("util: newestMtime finds nested files, ignores directory times and handles missing or empty dirs", async () => {
  const dir = await fs.tempDir();
  try {
    assertEquals(await newestMtime(dir), 0);
    assertEquals(await newestMtime(dir + "/missing"), 0);
    await fs.mkdir(dir + "/nested");
    for (const [name, ms] of [["a.txt", 1700000000000], ["nested/b.txt", 1700000001999]] as const) {
      await fs.write(`${dir}/${name}`, "");
      await utimes(`${dir}/${name}`, new Date(ms), new Date(ms));
    }
    assertEquals(await newestMtime(dir), 1700000001);
  } finally { await fs.remove(dir, { recursive: true }); }
});

test("util: Output passes Web BodyInit objects through", async () => {
  assertEquals(await new Output(new Blob(["abc"])).toResponse().text(), "abc");
  assertEquals(await new Output(new URLSearchParams({ a: "b" })).toResponse().text(), "a=b");
});

test("util: header.contentDisposition encodes RFC 5987 reserved characters", () => {
  assertEquals(
    header.contentDisposition("attachment", "report (final)*'ä.txt"),
    ["Content-Disposition", "attachment; filename=\"report (final)*'_.txt\"; filename*=UTF-8''report%20%28final%29%2A%27%C3%A4.txt"],
  );
});


test("util: sqlSearch builds parameterized LIKE fragments (words capped at 4)", () => {
  const res = sqlSearch(" Alpha beta gamma delta epsilon ", ["title", "body"]);
  const [whereSql, whereParams] = fakeRender(res.where, []);
  const w = "(LOWER(`title`) LIKE ? ESCAPE '!' OR LOWER(`body`) LIKE ? ESCAPE '!')";
  assertEquals(whereSql, `(${w} AND ${w} AND ${w} AND ${w})`);
  assertEquals(whereParams, ["%alpha%", "%alpha%", "%beta%", "%beta%", "%gamma%", "%gamma%", "%delta%", "%delta%"]);
  const exactTier = ["alpha beta gamma delta epsilon", "alpha beta gamma delta epsilon"];
  assertEquals(fakeRender(res.order, [])[1], [...exactTier, "alpha%", "alpha%", "beta%", "beta%", "gamma%", "gamma%", "delta%", "delta%"]);
});

test("util: sqlSearch exact columns, qualified names, wildcard escaping", () => {
  const res = sqlSearch("50%", ["m.subject"], { exact: ["m.code"] });
  const [whereSql, whereParams] = fakeRender(res.where, []);
  assertEquals(whereSql, "((LOWER(`m`.`subject`) LIKE ? ESCAPE '!') OR `m`.`code` = ?)");
  assertEquals(whereParams, ["%50!%%", "50%"]);
  const [orderSql, orderParams] = fakeRender(res.order, []);
  assertEquals(orderSql, "`m`.`code` = ? DESC, LOWER(`m`.`subject`) = ? DESC, LOWER(`m`.`subject`) LIKE ? ESCAPE '!' DESC");
  assertEquals(orderParams, ["50%", "50%", "50!%%"]);
});

test("util: sqlSearch skips integer id exact columns on non-integer input and binds numbers", () => {
  const text = sqlSearch("hello", ["m.subject"], { exact: ["m.id", "m.channel"] });
  assertEquals(fakeRender(text.where, []), ["((LOWER(`m`.`subject`) LIKE ? ESCAPE '!') OR `m`.`channel` = ?)", ["%hello%", "hello"]]);
  const num = sqlSearch("42", ["m.subject"], { exact: ["m.id"] });
  assertEquals(fakeRender(num.where, []), ["((LOWER(`m`.`subject`) LIKE ? ESCAPE '!') OR `m`.`id` = ?)", ["%42%", 42]]);
  const overflow = sqlSearch("9999999999999", ["m.subject"], { exact: ["m.id"] });
  assertEquals(fakeRender(overflow.where, []), ["((LOWER(`m`.`subject`) LIKE ? ESCAPE '!'))", ["%9999999999999%"]]);
  const idOnly = sqlSearch("abc", [], { exact: ["id"] });
  assertEquals(fakeRender(idOnly.where, []), ["?", [false]]);
  assertEquals(fakeRender(idOnly.order, [])[0], "(SELECT NULL)");
});

test("util: sqlSearch is neutral on empty input", () => {
  const res = sqlSearch("   ", ["title"]);
  assertEquals(fakeRender(res.where, []), ["?", [true]]);
  assertEquals(fakeRender(res.order, [])[0], "(SELECT NULL)"); // a bare NULL is refused by Postgres
});

test("util: ctx.urlToLocalPath maps module and data public files", async () => {
  const ctx = await testContext({
    url: "http://h/app/",
    appUrl: "/app/",
    app: {
      dir: "/app/",
      modules: {
        get(name: string) {
          return name === "cms.foo" ? { pubDir: "/sys/cms.foo/pub" } : undefined;
        },
      },
    },
  });
  assertEquals(ctx.urlToLocalPath("http://h/app/m/cms.foo/pub/main.css"), "/sys/cms.foo/pub/main.css");
  // no directory of its own: what was mirrored into its cache on import
  assertEquals(ctx.urlToLocalPath("http://h/app/m/local.foo/pub/main.css"), "/app/cache/local.foo/remote/pub/main.css");
  assertEquals(ctx.urlToLocalPath("http://h/app/d/custom/pub/main.css"), "/app/data/custom/pub/main.css");
  // an asset revision in the path names the same file — it only makes the url cacheable
  assertEquals(ctx.urlToLocalPath("http://h/app/m.k9z/cms.foo/pub/main.css"), "/sys/cms.foo/pub/main.css");
  assertEquals(ctx.urlToLocalPath("http://h/app/d.k9z/custom/pub/main.css"), "/app/data/custom/pub/main.css");
  assertEquals(ctx.urlToLocalPath("http://h/app/m/cms.foo/pub/../mod.ts"), null);
  assertEquals(ctx.urlToLocalPath("http://h/app/m/cms.foo/pub/../../deps.ts"), null);
  assertEquals(ctx.urlToLocalPath("http://h/app/d/custom/pub/../mod.ts"), null);
  assertEquals(ctx.urlToLocalPath("http://h/app/m/../pub/main.css"), null);
  assertEquals(ctx.urlToLocalPath("http://h/app/d/../pub/main.css"), null);
  assertEquals(ctx.urlToLocalPath("http://h/xxxxm/local.foo/pub/main.css"), null);
  assertEquals(ctx.urlToLocalPath("http://h/other/main.css"), null);
  assertEquals(ctx.urlToLocalPath("file:///etc/passwd"), null);
  assertEquals(ctx.urlToLocalPath("file:///app/m/local.foo/pub/main.css"), null);
});

test("util: app.assertAllowedPath accepts app/module roots and rejects siblings", () => {
  const app = Object.assign(Object.create(App.prototype), {
    dir: "/var/www/workplace/qinojs/demo/",
    modules: {
      all() {
        return new Map([["cms.foo", { dir: "/var/www/workplace/qinojs/qino/module/cms.foo/" }]]);
      },
    },
  }) as App;
  app.assertAllowedPath("/var/www/workplace/qinojs/demo/data/core/file/a.txt");
  app.assertAllowedPath("/var/www/workplace/qinojs/qino/module/cms.foo/pub/a.css");
  assertThrows(
    () => app.assertAllowedPath("/var/www/workplace/qinojs/other/a.txt"),
    Output,
  );
});

test("util: hostAllowed matches exact hosts and *. subdomains", () => {
  assertEquals(hostAllowed("a.ch, *.b.ch", "a.ch"), true);
  assertEquals(hostAllowed("a.ch, *.b.ch", "x.b.ch"), true);
  assertEquals(hostAllowed("a.ch, *.b.ch", "b.ch"), false);
  assertEquals(hostAllowed("a.ch, *.b.ch", "evilb.ch"), false);
  assertEquals(hostAllowed("", "a.ch"), false);
});
