import { Access, s, sql, sqlSearch } from "@qino/qino";
import { cms, cmsCtx } from "@qino/qino/cms";
import { backend } from "@qino/qino/cms.backend";

import type { ApiTree, App, Ctx, Params } from "@qino/qino";

const EDITORIAL_GROUPS = [
  { name: "editor", cms_access: 2 },
  { name: "author", cms_access: 2 },
  { name: "contributor", cms_access: 1 },
  { name: "subscriber", cms_access: 0 },
];

// where WordPress users go out of habit; a redirect is only looked up for an address nothing else has
const WP_ADMIN = ["wp-admin", "wp-admin/", "wp-login.php"];

/** Seed standard WordPress-like editorial groups if missing; lead /wp-admin and /wp-login.php to the backend. */
export async function install({ app }: { app: App }): Promise<void> {
  for (const g of EDITORIAL_GROUPS) {
    if (!await app.db.one`SELECT id FROM grp WHERE name = ${g.name}`) await app.db.table("grp").insert(g);
  }
  const page = await (await cms(app).nodeByModule("cms.backend"))?.page();
  if (!page) return;
  for (const request of WP_ADMIN) {
    if (!await app.db.one`SELECT 1 FROM page_redirect WHERE request = ${request}`) await app.db.table("page_redirect").insert({ request, redirect: String(page.id) });
  }
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  const page = await (await cms(app).nodeByModule("cms.backend"))?.page();
  if (page) await app.db.exec`DELETE FROM page_redirect WHERE redirect = ${String(page.id)} AND ${sql.in("request", WP_ADMIN)}`;
}

/** Only who may open the backend: its page is accessible. */
const backendUser = async (_: Params, ctx: Ctx) => {
  const backend = await cms(ctx.app).nodeByModule("cms.backend");
  return !!backend && await (await backend.page()).access() > 0;
};

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  // Inject mobile touch-drawer fix, WP design system, header tools, At-a-Glance card & Cmd+K palette.
  app.on("html-ready", async ({ ctx }) => {
    const main = cmsCtx(ctx).mainNode;
    if (!ctx.user || main?.vs.module !== "cms.layout.backend") return;
    const cm = cms(app);
    const [dashboard, home] = await Promise.all([cm.nodeByModule("cms.backend"), cm.nodeByPath(["home"])]);
    const isDashboard = !!dashboard && (await dashboard.page()).id === main.id;
    const siteUrl = home ? await home.url() : `${ctx.req.appUrl}${ctx.lang}/`;

    const t = app.t.in("wp.backend_ux");
    const [glance, pending, review, visit, jump, jumpTo] = await Promise.all([
      t`At a Glance`, t`Pending Comments`, t`Review →`, t`Visit Site`, t`Quick Jump`, t`Jump to backend, page, or user…`,
    ]);
    ctx.res.html.jsData.wpPalette = {
      searchUrl: `${ctx.req.appUrl}api/wp.backend_ux/search`,
      glanceUrl: isDashboard ? `${ctx.req.appUrl}api/wp.backend_ux/glance` : "",
      siteUrl,
      labels: { glance, pending, review, visit, jump, jumpTo },
    };
    ctx.res.html.styles.add(ctx.req.moduleUrl + "wp.backend_ux/pub/ux.css");
    ctx.res.html.scripts.add(ctx.req.moduleUrl + "wp.backend_ux/pub/ux.js");
  }, { signal });
}

export const api: ApiTree = {
  glance: {
    get: {
      description: "WordPress-style At-a-Glance summary counts and quick links for the backend dashboard",
      access: Access.USER,
      guard: backendUser,
      execute: async (_args: unknown, ctx: Ctx) => {
        const db = ctx.app.db;
        const cm = cms(ctx.app);
        const has = (t: string) => Object.hasOwn(db.tables, t);
        const urlOf = async (mod: string) => {
          const n = await cm.nodeByModule(mod);
          return n ? await (await n.page()).url() : "";
        };

        const [pages, drafts, comments, pendingComments, terms, files, errors404, pendingList] = await Promise.all([
          // the site's pages: the backend's own pages are not content
          db.one`SELECT count(*) FROM page WHERE type = ${"p"} AND access = ${1} AND module NOT IN (${"cms.layout.backend"}, ${"cms.layout.system"})`,
          db.one`SELECT count(*) FROM page WHERE type = ${"p"} AND access = ${0} AND module NOT IN (${"cms.layout.backend"}, ${"cms.layout.system"})`,
          has("wp_comment") ? db.one`SELECT count(*) FROM wp_comment WHERE status = ${"approved"}` : 0,
          has("wp_comment") ? db.one`SELECT count(*) FROM wp_comment WHERE status = ${"pending"}` : 0,
          has("wp_term") ? db.one`SELECT count(*) FROM wp_term` : 0,
          db.one`SELECT count(*) FROM file WHERE size > 0`,
          has("wp_404_log") ? db.one`SELECT count(*) FROM wp_404_log` : 0,
          has("wp_comment") ? db.query`SELECT id, author_name, body, page_id FROM wp_comment WHERE status = ${"pending"} ORDER BY created DESC LIMIT 3` : [],
        ]);

        const [postsUrl, commentsUrl, taxUrl, mediaUrl, redirectsUrl, seoUrl, customizerUrl] = await Promise.all([
          urlOf("cms.backend.cms.wp_posts"),
          urlOf("cms.backend.cms.wp_comments"),
          urlOf("cms.backend.cms.wp_taxonomy"),
          urlOf("cms.backend.cms.wp_media"),
          urlOf("cms.backend.cms.wp_redirects"),
          urlOf("cms.backend.cms.wp_seo_audit"),
          urlOf("cms.backend.config.wp_customizer"),
        ]);

        const t = ctx.app.t.in("wp.backend_ux");
        const L = Object.fromEntries(await Promise.all(Object.entries({
          published: t`Published`, drafts: t`Drafts`, comments: t`Comments`, pending: t`pending`, terms: t`Terms`,
          media: t`Media`, paths404: t`404 Paths`, write: t`Write Post / Page`, customize: t`Customize Site`,
          seo: t`SEO Audit`, library: t`Media Library`, guest: t`Guest`,
        }).map(async ([key, text]) => [key, await text])));
        return {
          stats: [
            { label: L.published, count: Number(pages), url: postsUrl },
            { label: L.drafts, count: Number(drafts), url: postsUrl && backend.toUrl(postsUrl, { status: "draft" }) },
            { label: L.comments, count: Number(comments), note: Number(pendingComments) ? `${pendingComments} ${L.pending}` : "", url: commentsUrl },
            { label: L.terms, count: Number(terms), url: taxUrl },
            { label: L.media, count: Number(files), url: mediaUrl },
            { label: L.paths404, count: Number(errors404), url: redirectsUrl },
          ].filter((s) => s.url),
          shortcuts: [
            postsUrl && { label: L.write, url: postsUrl },
            customizerUrl && { label: L.customize, url: customizerUrl },
            seoUrl && { label: L.seo, url: seoUrl },
            mediaUrl && { label: L.library, url: mediaUrl },
          ].filter(Boolean),
          pending: pendingList.map((c) => ({
            author: String(c.author_name || L.guest),
            excerpt: String(c.body || "").slice(0, 90),
            url: commentsUrl && backend.toUrl(commentsUrl, { status: "pending" }),
          })),
        };
      },
    },
  },
  search: {
    get: {
      description: "Quick-jump search across backend pages, CMS pages, and users for the Cmd+K command palette",
      access: Access.USER,
      guard: backendUser,
      query: s.object({ q: s.optional(s.string()) }),
      execute: async ({ q: rawQ }: { q?: string }, ctx: Ctx) => {
        const q = (rawQ ?? "").trim().toLowerCase();
        const cm = cms(ctx.app);
        const results: { kind: string; title: string; url: string }[] = [];

        const backendNode = await cm.nodeByModule("cms.backend");
        if (backendNode) {
          const bPage = await backendNode.page();
          for (const child of (await bPage.bough({ type: "p" })).values()) {
            if (!await child.access()) continue;
            const title = String((await child.showTitle()).plain() || child.vs.name || `#${child.id}`);
            if (!q || title.toLowerCase().includes(q)) {
              results.push({ kind: "backend", title, url: await child.url() });
            }
            if (results.length >= 25) break;
          }
        }

        if (q) {
          // Also search site CMS pages (jump directly to visual edit mode)
          const root = await cm.node(1);
          const scan = async (parent: Awaited<ReturnType<typeof cm.node>>) => {
            for (const child of (await parent.children({ type: "p" })).values()) {
              if (results.length >= 25) return;
              const cname = String(child.vs.name ?? "");
              if (cname === "backend" || cname === "system") continue;
              const title = (await child.showTitle()).plain() || cname || `#${child.id}`;
              if (title.toLowerCase().includes(q) && await child.access()) {
                results.push({ kind: "page", title, url: backend.toUrl(await child.url(), { cms_editmode: 1 }) });
              }
              await scan(child);
            }
          };
          await scan(root);

          const userUrl = await backend.toModuleUrl(root, "cms.backend.users");
          const { where, order } = sqlSearch(q, ["username"], { exact: ["id"] });
          const users = await ctx.app.db.query`SELECT id, username FROM usr WHERE ${where} ORDER BY ${order}, id DESC LIMIT 10`;
          for (const u of users) {
            const url = userUrl({ id: u.id });
            if (url) results.push({ kind: "user", title: String(u.username), url });
          }
        }

        return results.slice(0, 30);
      },
    },
  },
};
