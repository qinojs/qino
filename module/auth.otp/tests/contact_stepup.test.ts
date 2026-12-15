import { test } from "node:test";
import { ApiError, requestStorage } from "@qino/qino";
import { assertEquals, assertRejects, testContext } from "@qino/qino/tests";

import { invoke } from "../../core/lib/api/invoke.ts";
import { api as email } from "../../messaging.email/plugin.ts";
import { api as sms } from "../../messaging.sms/plugin.ts";
import { api as telegram } from "../../messaging.telegram/plugin.ts";

import type { ApiTree } from "@qino/qino";

// A contact is a factor (and e-mail the way to a new password), so an open session is not enough.
test("adding or removing one's own contact needs a fresh proof", async () => {
  const ctx = await testContext({
    userId: 7,
    sess: { data: { core: { userId: () => 7, via: () => ({}) } } }, // no proof recorded
    app: {
      db: { table: () => ({ row: () => ({}) }) }, // the signed-in user
      modules: { linked: () => [{ name: "core", plugin: { authFactors: [{ name: "password", label: "Password", stepUp: true }] } }] },
    },
  });
  const calls: [ApiTree, string, string, Record<string, unknown>?][] = [
    [email, "POST", "/emails", { address: "a@example.test" }],
    [email, "DELETE", "/email/a@example.test"],
    [sms, "POST", "/phones", { number: "+41791234567" }],
    [sms, "DELETE", "/phone/+41791234567"],
    [telegram, "POST", "/link"],
    [telegram, "DELETE", "/link"],
  ];
  await requestStorage.run(ctx, async () => {
    for (const [api, method, path, input] of calls) {
      const e = await assertRejects(() => invoke(api, method, path, input), ApiError);
      assertEquals(e.code, "step_up_required", `${method} ${path}`);
    }
  });
});
