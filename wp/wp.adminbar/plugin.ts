import { cms, cmsCtx } from "@qino/qino/cms";

import type { App } from "@qino/qino";

const IS_BACKEND = /(^|\/)backend(\/|$)/;

export const settingsSchema = {
  properties: {
    enabled: { type: "boolean", default: true, description: "Show the top WordPress-style admin bar on frontend pages for logged-in editors." },
  },
};

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  app.on("html-ready", async ({ ctx }) => {
    if (!ctx.user || IS_BACKEND.test(ctx.req.appPath)) return;
    if (!await app.settings["wp.adminbar"].enabled) return;

    const c = cmsCtx(ctx);
    const page = c.mainNode.exists() ? await c.mainNode.page() : undefined;
    if (!page || page.vs.module === "cms.layout.backend" || await page.access() < 2) return;

    const cm = cms(app);
    const urlOf = async (mod: string) => {
      const n = await cm.nodeByModule(mod);
      return n ? await (await n.page()).url() : "";
    };

    const ident = app.settings.identity;
    const [siteName, backendUrl, postsUrl, taxUrl, acfUrl, mediaUrl, commentsUrl, seoUrl, customizerUrl, pendingComments] = await Promise.all([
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
    ]);

    const isPublic = await page.isPublic();
    const meta = await app.db.row`SELECT status FROM wp_page_meta WHERE page_id = ${page.id}`.catch(() => null);
    const status = meta?.status === "pending_review" ? "Pending Review" : isPublic ? "Published" : "Draft";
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
      editmode: Boolean(c.editmode),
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
      hasCache: Boolean(app.modules.get("wp.cache")),
      hasWorkflow: Boolean(app.modules.get("wp.workflow")),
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
