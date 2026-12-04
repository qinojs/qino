import { pwHash, unixTime } from "@qino/qino";

import type { App } from "@qino/qino";

/** Set or clear a page's shared password. */
export async function setPagePassword(app: App, pageId: number, password: string, hint = ""): Promise<void> {
  const table = app.db.table("wp_page_password");
  if (!password) {
    await table.delete(pageId);
    return;
  }
  await table.ensure({ page_id: pageId, password_hash: await pwHash(password), hint, updated: unixTime() });
}
