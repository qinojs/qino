import { test } from "node:test";
import { invoke } from "@qino/qino";
import { assertEquals, assertRejects } from "@qino/qino/tests";

import { asUser, users, withFinApp } from "../../tests/app.ts";
import { api } from "../api.ts";

test("IBANs are a superuser's: a user does not even read their own", async () => {
  await withFinApp([], async (app) => {
    const { anna, boss } = await users(app);
    const iban = { usrId: anna, iban: "CH44 3199 9123 0008 8901 2" };
    await assertRejects(() => asUser(app, anna, () => invoke(api, "PUT", "/iban", iban)), Error, "Access denied");
    await assertRejects(() => asUser(app, anna, () => invoke(api, "GET", "/iban", { usrId: anna })), Error, "Access denied");
    await asUser(app, boss, () => invoke(api, "PUT", "/iban", iban));
    const read = await asUser(app, boss, () => invoke(api, "GET", "/iban", { usrId: anna }));
    assertEquals(read, { iban: "CH4431999123000889012" });
  });
});
