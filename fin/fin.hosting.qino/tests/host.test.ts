import { test } from "node:test";
import { assertEquals, assertRejects } from "@qino/qino/tests";

import { domainSourceTypes } from "../plugin.ts";

const domains = (url: string | null) => domainSourceTypes.qino.domains({ name: "s4", type: "qino", url, user: null, secret: "qk_1" });

test("fin.hosting.qino: a server's projects by their main domain, the others as aliases", async () => {
  const fetch = globalThis.fetch;
  const asked: string[] = [];
  globalThis.fetch = (input, init) => {
    asked.push(`${input} ${new Headers(init?.headers).get("authorization")}`);
    if (String(input).includes("down")) return Promise.resolve(Response.json({ error: "Access denied" }, { status: 403 }));
    return Promise.resolve(Response.json([
      { name: "example.ch", domains: ["beispiel.ch", "www.example.ch", "example.ch"] },
      { name: "life.example.org", domains: ["www.example.org"] },
    ]));
  };
  try {
    assertEquals(await domains("http://127.0.0.1:8096"), [
      { name: "example.ch", aliases: ["beispiel.ch"] },
      { name: "example.org", aliases: [] },
    ]);
    assertEquals(asked, ["http://127.0.0.1:8096/api/cms.backend.hosting/domains Bearer qk_1"]);
    await assertRejects(() => domains("https://down.example.com"), Error, "down.example.com answered 403");
  } finally {
    globalThis.fetch = fetch;
  }
  await assertRejects(() => domains(null), Error, "no URL");
});
