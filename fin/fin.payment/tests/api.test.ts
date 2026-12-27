import { test } from "node:test";
import { invoke } from "@qino/qino";
import { assertEquals, assertRejects } from "@qino/qino/tests";

import { asUser, users, withFinApp } from "../../tests/app.ts";
import { api } from "../api.ts";
import { record } from "../mod.ts";

test("payments are a superuser's: a user reads not even their own", async () => {
  await withFinApp(["fin.payment"], async (app) => {
    const { anna, ben, boss } = await users(app);
    const own = await record(app, { direction: "in", provider: "cash", amount: 1000, currency: "CHF", usrId: anna });
    await record(app, { direction: "in", provider: "cash", amount: 2000, currency: "CHF", usrId: ben });
    const recorded = { direction: "in", provider: "cash", amount: 500, currency: "CHF", usrId: anna };
    const denied = (method: string, path: string, params?: Record<string, unknown>) =>
      assertRejects(() => asUser(app, anna, () => invoke(api, method, path, params)), Error, "Access denied");
    await denied("GET", "/payments");
    await denied("GET", `/payment/${own}`);
    await denied("POST", "/payments", recorded);
    for (const step of ["sync", "cancel", "refund"]) await denied("POST", `/payment/${own}/${step}`);

    const as = <T>(method: string, path: string, params?: Record<string, unknown>) =>
      asUser(app, boss, () => invoke(api, method, path, params)) as Promise<T>;
    const id = await as<number>("POST", "/payments", recorded);
    assertEquals((await as<unknown[]>("GET", "/payments")).length, 3);
    assertEquals((await as<{ id: number }[]>("GET", "/payments", { usrId: anna })).map((p) => p.id), [id, own]);
    assertEquals((await as<{ status: string }>("GET", `/payment/${id}`)).status, "paid");
    await assertRejects(() => as("GET", "/payment/99"), Error, "no payment");
  });
});
