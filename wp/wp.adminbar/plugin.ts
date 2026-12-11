import { cms, cmsCtx } from "@qino/qino/cms";

import type { App } from "@qino/qino";

export const settingsSchema = {
  properties: {
    enabled: { type: "boolean", default: true, description: "Show the top WordPress-style admin bar on frontend pages for logged-in editors." },
  },
};

const PANEL_MODS = [
  "cms.backend", "cms.backend.cms.wp_posts", "cms.backend.cms.wp_taxonomy", "cms.backend.cms.wp_acf",
  "cms.backend.cms.wp_media", "cms.backend.cms.wp_comments", "cms.backend.cms.wp_seo_audit", "cms.backend.config.wp_customizer",
] as const;
const panelCache = new WeakMap<App, Promise<Map<string, number>>>();

async function panelIds(app: App): Promise<Map<string, number>> {
  const cm = cms(app);
  return new Map(await Promise.all(PANEL_MODS.map(async (mod) => {
    const n = await cm.nodeByModule(mod);
    return [mod, n ? (await n.page()).id : 0] as const;
  })));
}

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  const clearPanels = (e: { table: { name: string } }) => { if (e.table.name === "page") panelCache.delete(app); };
  app.db.on("table:insert-after", clearPanels, { signal });
  app.db.on("table:update-after", clearPanels, { signal });
  app.db.on("table:delete-after", clearPanels, { signal });
  app.on("html-ready", async ({ ctx }) => {
    const c = cmsCtx(ctx);
    if (!ctx.user || !c.mainNode?.exists() || c.mainNode.vs.module === "cms.layout.backend") return;
    if (!await app.settings["wp.adminbar"].enabled) return;

    const page = await c.mainNode.page();
    if (await page.access() < 2) return;

    const cm = cms(app);
    const ids = await panelCache.getOrInsertComputed(app, () => panelIds(app).catch((e) => { panelCache.delete(app); throw e; }));
    const urlOf = async (mod: string) => {
      const id = ids.get(mod);
      return id ? await (await cm.node(id)).url() : "";
    };

    const ident = app.settings.identity;
    const [siteName, backendUrl, postsUrl, taxUrl, acfUrl, mediaUrl, commentsUrl, seoUrl, customizerUrl, pendingComments, isPublic, metaStatus] = await Promise.all([
      ident?.name.then((v) => v || ident?.organization?.name),
      urlOf("cms.backend"),
      urlOf("cms.backend.cms.wp_posts"),
      urlOf("cms.backend.cms.wp_taxonomy"),
      urlOf("cms.backend.cms.wp_acf"),
      urlOf("cms.backend.cms.wp_media"),
      urlOf("cms.backend.cms.wp_comments"),
      urlOf("cms.backend.cms.wp_seo_audit"),
      urlOf("cms.backend.config.wp_customizer"),
      app.db.one`SELECT count(*) FROM wp_comment WHERE status = ${"pending"}`.catch(() => 0),
      page.isPublic(),
      app.db.one`SELECT status FROM wp_page_meta WHERE page_id = ${page.id}`.catch(() => null),
    ]);
    const status = metaStatus === "pending_review" ? "Pending Review" : isPublic ? "Published" : "Draft";
    const t = app.t.in("wp.adminbar");
    const [
      statusLabel, newLabel, postPageLabel, taxLabel, acfLabel, mediaLabel, seoLabel,
      editPageLabel, exitEditLabel, customizeLabel, previewLabel, copiedLabel,
      purgeLabel, purgedLabel, howdyLabel, pendingLabel,
    ] = await Promise.all([
      status === "Pending Review" ? t`Pending Review` : status === "Published" ? t`Published` : t`Draft`,
      t`New`, t`Post / Page`, t`Category / Tag`, t`Custom Fields`, t`Media Library`, t`SEO Audit`,
      t`Edit Page`, t`Exit Edit`, t`Customize`, t`Preview Link`, t`Copied`,
      t`Purge Cache`, t`Purged`, t`Howdy`, t`pending comment(s)`,
    ]);

    ctx.res.html.jsData.wpAdminBar = {
      siteName: String(siteName || "Qino"),
      username: ctx.user.username || `#${ctx.user.id}`,
      pageId: page.id,
      status,
      editmode: !!c.editmode,
      appUrl: ctx.req.appUrl,
      backendUrl: backendUrl || `${ctx.req.appUrl}${ctx.lang}/backend`,
      postsUrl,
      taxUrl,
      acfUrl,
      mediaUrl,
      commentsUrl,
      seoUrl,
      customizerUrl,
      pendingComments: Number(pendingComments || 0),
      hasCache: !!app.modules.get("wp.cache"),
      hasWorkflow: !!app.modules.get("wp.workflow"),
      labels: {
        status: statusLabel,
        new: newLabel,
        postPage: postPageLabel,
        tax: taxLabel,
        acf: acfLabel,
        media: mediaLabel,
        seo: seoLabel,
        editPage: editPageLabel,
        exitEdit: exitEditLabel,
        customize: customizeLabel,
        preview: previewLabel,
        copied: copiedLabel,
        purge: purgeLabel,
        purged: purgedLabel,
        howdy: howdyLabel,
        pending: pendingLabel,
      },
    };
    ctx.res.html.styles.add(ctx.req.moduleUrl + "wp.adminbar/pub/bar.css");
    ctx.res.html.scripts.add(ctx.req.moduleUrl + "wp.adminbar/pub/bar.js");
  }, { signal });
}
