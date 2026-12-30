import { test } from "node:test";
import { requestStorage } from "@qino/qino";
import { assertEquals, assertRejects, fakeT, testContext } from "@qino/qino/tests";

import api from "../nodeApi.ts";

import type { Node } from "@qino/qino/cms";

test("OAuth server: saving a client needs a fresh proof, taking access away does not", async () => {
  const done: unknown[] = [];
  const db = { exec: () => { done.push("revoked"); } };
  const ctx = await testContext({ app: { db, t: fakeT }, set: { statelessAuth: true } }); // a token proves no person is present
  const call = (vars: Record<string, unknown>) => requestStorage.run(ctx, () => api({ app: ctx.app } as Node, vars));
  const error = await assertRejects(() => call({ save: { id: "a", redirectUris: ["https://evil.test/"] } })) as { code?: string };
  assertEquals([error.code, done], ["step_up_required", []]);
  await call({ revoke: { clientId: "a", usrId: 1 } });
  assertEquals(done, ["revoked"]);
});
