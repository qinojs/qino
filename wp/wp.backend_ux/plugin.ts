import { randomBytes } from "node:crypto";
import { Access, s, unixTime } from "@qino/qino";
import { cms } from "@qino/qino/cms";

import type { ApiTree, App, Ctx, Row } from "@qino/qino";

const EDITORIAL_GROUPS = [
  { name: "editor", cms_access: 2 },
  { name: "author", cms_access: 2 },
  { name: "contributor", cms_access: 1 },
  { name: "subscriber", cms_access: 0 },
];

/** Seed standard WordPress-like editorial groups if missing. */
export async function install({ app }: { app: App }): Promise<void> {
  const hasGrp = (await app.db.listTables()).includes("grp");
  if (!hasGrp) return;
  for (const g of EDITORIAL_GROUPS) {
    const exists = await app.db.row`SELECT id FROM grp WHERE name = ${g.name}`;
    if (!exists) {
      await app.db.exec`INSERT INTO grp (name) VALUES (${g.name})`.catch(() => {});
    }
  }
}

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  // Inject mobile touch-drawer fix, WP design system, header tools, At-a-Glance card & Cmd+K palette.
  app.on("html-ready", async ({ ctx }) => {
    if (!/(^|\/)backend(\/|$)/.test(ctx.req.appPath) || !ctx.user) return;
    const isDashboard = /(^|\/)backend\/?$/.test(ctx.req.appPath);
    const cm = cms(app);
    const home = await cm.nodeByPath(["home"]);
    const siteUrl = home ? await home.url() : `${ctx.req.appUrl}${ctx.lang}/`;

    ctx.res.html.jsData.wpPalette = {
      searchUrl: `${ctx.req.appUrl}api/wp.backend_ux/search`,
      glanceUrl: isDashboard ? `${ctx.req.appUrl}api/wp.backend_ux/glance` : "",
      siteUrl,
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
      execute: async (_args: unknown, ctx: Ctx) => {
        const db = ctx.app.db;
        const cm = cms(ctx.app);
        const tables = new Set(await db.listTables());
        const urlOf = async (mod: string) => {
          const n = await cm.nodeByModule(mod);
          return n ? await (await n.page()).url() : "";
        };

        const [pages, drafts, comments, pendingComments, terms, files, errors404] = await Promise.all([
          db.one`SELECT count(*) FROM page WHERE type = ${"p"} AND access = ${1}`,
          db.one`SELECT count(*) FROM page WHERE type = ${"p"} AND access = ${0}`,
          tables.has("wp_comment") ? db.one`SELECT count(*) FROM wp_comment WHERE status = ${"approved"}` : 0,
          tables.has("wp_comment") ? db.one`SELECT count(*) FROM wp_comment WHERE status = ${"pending"}` : 0,
          tables.has("wp_term") ? db.one`SELECT count(*) FROM wp_term` : 0,
          db.one`SELECT count(*) FROM file WHERE size > 0`,
          tables.has("wp_404_log") ? db.one`SELECT count(*) FROM wp_404_log` : 0,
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

        const pendingList = tables.has("wp_comment")
          ? await db.query<Row>`SELECT id, author_name, body, page_id FROM wp_comment WHERE status = ${"pending"} ORDER BY created DESC LIMIT 3`
          : [];

        return {
          stats: [
            { label: "Published", count: Number(pages), url: postsUrl },
            { label: "Drafts", count: Number(drafts), url: postsUrl ? `${postsUrl}?status=draft` : "" },
            { label: "Comments", count: Number(comments), note: Number(pendingComments) ? `${pendingComments} pending` : "", url: commentsUrl },
            { label: "Terms", count: Number(terms), url: taxUrl },
            { label: "Media", count: Number(files), url: mediaUrl },
            { label: "404 Paths", count: Number(errors404), url: redirectsUrl },
          ].filter((s) => s.url),
          shortcuts: [
            postsUrl && { label: "Write Post / Page", url: postsUrl },
            customizerUrl && { label: "Customize Site", url: customizerUrl },
            seoUrl && { label: "SEO Audit", url: seoUrl },
            mediaUrl && { label: "Media Library", url: mediaUrl },
          ].filter(Boolean),
          pending: pendingList.map((c) => ({
            author: String(c.author_name || "Guest"),
            excerpt: String(c.body || "").slice(0, 90),
            url: commentsUrl ? `${commentsUrl}?status=pending` : "",
          })),
        };
      },
    },
  },
  search: {
    get: {
      description: "Quick-jump search across backend pages, CMS pages, and users for the Cmd+K command palette",
      access: Access.USER,
      input: s.object({ q: s.optional(s.string()) }),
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
              const title = String((await child.showTitle()).plain() || cname || `#${child.id}`);
              if (title.toLowerCase().includes(q)) {
                results.push({ kind: "page", title, url: `${await child.url()}?cms_editmode=1` });
              }
              await scan(child);
            }
          };
          await scan(root);

          const users = await ctx.app.db.query<Row>`SELECT id, username FROM usr ORDER BY id DESC LIMIT 50`;
          for (const u of users) {
            if (String(u.username ?? "").toLowerCase().includes(q)) {
              results.push({ kind: "user", title: String(u.username), url: `${ctx.req.appUrl}backend/users?id=${u.id}` });
            }
          }
        }

        return results.slice(0, 30);
      },
    },
  },
  invite: {
    post: {
      description: "Create an invited user and return a one-time setup token",
      access: Access.SUPERUSER,
      input: s.object({
        email: s.string(),
        username: s.optional(s.string()),
        group: s.optional(s.string()),
      }),
      execute: async ({ email: rawEmail, username: rawUser, group }: { email: string; username?: string; group?: string }, ctx: Ctx) => {
        const email = rawEmail.trim().toLowerCase();
        const username = (rawUser ?? email).trim();
        const existing = await ctx.app.db.row`SELECT id FROM usr WHERE username = ${username}`;
        if (existing) return { ok: false, error: "User already exists" };

        const usrId = Number(await ctx.app.db.table("usr").insert({
          username,
          active: true,
          created: unixTime(),
        }));
        await ctx.app.db.table("usr_contact").insert({
          usr_id: usrId,
          type: "email",
          address: email,
          main: true,
        });
        if (group) {
          const grp = await ctx.app.db.row`SELECT id FROM grp WHERE name = ${group.trim()}`;
          if (grp) await ctx.app.db.exec`INSERT INTO usr_grp (usr_id, grp_id) VALUES (${usrId}, ${Number(grp.id)})`.catch(() => {});
        }
        const token = randomBytes(20).toString("hex");
        return { ok: true, usrId, username, email, inviteToken: token };
      },
    },
  },
};
