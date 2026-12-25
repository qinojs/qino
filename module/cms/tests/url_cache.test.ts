import { test } from "node:test";
import { App, fs } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { assertEquals } from "@qino/qino/tests";

test("cms: a renamed page is found under its new url, not the cached old one", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(import.meta.resolve("../../store.json")).add("cms");
  await app.init();
  try {
    const status = async (path: string) => {
      const res = await app.handle(new Request("http://localhost/" + path));
      await res.body?.cancel();
      return res.status;
    };
    const page = await (await cms(app).node(1)).createChild();
    await page.title("en", "alpha");
    assertEquals(await status("en/alpha"), 200);
    assertEquals(await status("en/alpha"), 200); // served from the cache

    await page.title("en", "beta");
    assertEquals(await status("en/beta"), 200);
    assertEquals(await status("en/alpha"), 404); // also without a not-found page

    await (await cms(app).node(1)).removeChild(page);
    assertEquals((await cms(app).node(page.id)).exists(), undefined);
    assertEquals(await status("?cmspid=" + page.id), 404);
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});
