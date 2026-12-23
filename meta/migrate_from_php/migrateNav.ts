import type { App } from "@qino/qino";

/** PHP's navigations had `all` for visible and hidden pages, cms.cont.nav an empty `filter_visible`. */
export async function migrateNav(app: App): Promise<void> {
  const nodes = await app.db.query`SELECT id, settings FROM page WHERE module IN ('cms.cont.nav', 'cms.cont.nav2', 'cms.cont.nav3')`;
  let changed = 0;
  for (const { id, settings } of nodes) {
    let values;
    try { values = JSON.parse(String(settings || "{}")); } catch { continue; }
    if (values?.filter_visible !== "all") continue;
    await app.db.exec`UPDATE page SET settings = ${JSON.stringify({ ...values, filter_visible: "" })} WHERE id = ${id}`;
    changed++;
  }
  if (changed) console.log(`[migrate_from_php] navigations: ${changed} show hidden pages too`);
}
