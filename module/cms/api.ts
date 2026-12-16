// deno-lint-ignore-file no-explicit-any
import { $item, s, sql, sqlSearch, Access, AccessError, ApiError, ConflictError, NotFoundError, ValidationError, itemReadDeep } from "@qino/qino";

import { cms } from "./lib/CMS.ts";
import { cmsCtx } from "./lib/CmsContext.ts";
import { ADMIN } from "./lib/access.ts";
import { parseXml } from "./lib/parseXml.ts";
import { policyOf, sanitizeHtml } from "./lib/sanitize.ts";
import * as fns from "./api-exports.ts";

import type { App, Ctx } from "@qino/qino";
import type { Node } from "./lib/Node.ts";
import type { XmlNode } from "./lib/parseXml.ts";


// Reading is open to anyone; more than read needs a user (without one, page.access gives at most 1).
// The actual level is checked per node in guard.
const nodeRead  = { access: Access.PUBLIC, guard: ({ node }: { node: Node }, ctx: Ctx) => node.access(ctx.user).then(a => a >= 2 || (a >= 1 && node.isOnline())) };
const nodeWrite = { access: Access.USER,   guard: ({ node }: { node: Node }, ctx: Ctx) => node.access(ctx.user).then(a => a >= 2) };
const nodeAdmin = { access: Access.USER,   guard: ({ node }: { node: Node }, ctx: Ctx) => node.access(ctx.user).then(a => a >= 3) };

// Adding/assigning a module needs ADMIN ("insertable") on the module axis: the module's own
// cms.node.access, or what cms.accessRules makes of it.
const requireModuleAdmin = async (module: string, ctx: Ctx) => {
  if (!ctx.app.modules.get(module)) throw new ValidationError([{ message: `Unknown module "${module}"`, path: ["module"] }]);
  if (await cms(ctx.app).moduleAccess(module, ctx.user) < ADMIN) throw new AccessError();
};

/** Modules a setting names: as its value ("default module") or in a subpage definition (childXML). */
function modulesIn(value: unknown, app: App): string[] {
  if (value && typeof value === "object") return Object.values(value).flatMap((v) => modulesIn(v, app));
  if (typeof value !== "string") return [];
  const inXml = (node: XmlNode | null): string[] => node ? [node.attrs.module, ...node.children.flatMap(inXml)] : [];
  return [value, ...value.includes("<") ? inXml(parseXml(value)) : []].filter((name) => name && app.modules.get(name));
}

/** Nodes are created from such settings later, maybe by a superuser: whoever names a module must be
 *  allowed to insert it. What is there already may stay. */
async function checkModules(node: Node, value: unknown, ctx: Ctx) {
  const named = modulesIn(value, ctx.app);
  if (!named.length) return;
  const had = new Set(modulesIn(JSON.parse(String(node.vs.settings || "{}")), ctx.app));
  for (const module of new Set(named)) if (!had.has(module)) await requireModuleAdmin(module, ctx);
}

const before = s.optional(s.string()).describe("Child of this node to insert above. Omit to append.");
const langParam = s.optional(s.string()).describe("Language code, e.g. \"de\". Default: current language.");
const settingsPath = s.array(s.string()).describe("Sub-path within settings, e.g. [\"theme\", \"color\"]");
const fileSource = s.optional(s.string()).describe("http(s) URL to fetch, a data: URI (`data:image/png;name=cat.png;base64,…`) to store inline, or an existing file ID to copy. Omit to create an empty slot");
const treeQuery = {
  filter: s.optional(s.string()).describe("Type filter, e.g. \"p\" for pages, \"*\" for all"),
  level: s.optional(s.number()).describe("Max depth (0 = unlimited)"),
};

/** Render without a page request: the rendered node is the request's main node. */
const asMainNode = async (node: Node, ctx: Ctx) => { cmsCtx(ctx).mainNode ??= await node.page(); };

const ACCESS_LIST = {
  usr: { table: "usr", link: "page_access_usr", key: "usr_id", cols: ["usr.given_name", "usr.family_name", "usr.username"], label: sql`usr.username`, where: sql`true` },
  grp: { table: "grp", link: "page_access_grp", key: "grp_id", cols: ["grp.name"], label: sql`grp.name`, where: sql`cms_access > 0` },
} as const;

/** Users or groups with their access level. Without search only those with a grant, unless the list is
  * short. Groups inherit, so a node without own settings reports the ancestor they come from. */
async function accessList(node: Node, kind: "usr" | "grp", search: string) {
  const c = ACCESS_LIST[kind];
  const db = node.app.db;
  const inheritsFrom = kind === "grp" && node.vs.access === null ? await node.accessInheritParent() : null;
  if (inheritsFrom) node = inheritsFrom;
  const total = Number(await db.one`SELECT count(*) FROM ${sql.id(c.table)} WHERE ${c.where}`);
  let tail;
  if (total <= 10) tail = sql` ORDER BY a.access DESC`;
  else if (!search) tail = sql` AND a.access IS NOT NULL ORDER BY a.access DESC`;
  else {
    const sh = sqlSearch(search, [...c.cols]);
    tail = sql` AND ${sh.where} ORDER BY ${sh.order}`;
  }
  const rows = await db.query`
    SELECT ${sql.id(c.table)}.id, ${c.label} AS label, a.access
    FROM ${sql.id(c.table)}
    LEFT JOIN ${sql.id(c.link)} a ON ${sql.id(c.table)}.id = a.${sql.id(c.key)} AND a.page_id = ${node.id}
    WHERE ${c.where} ${tail}, ${c.label} LIMIT 100`;
  return { total, rows, inheritsFrom: inheritsFrom ? { id: inheritsFrom.id, title: String(await inheritsFrom.showTitle()) } : null };
}

/** GET and POST of a render route differ only in how `vars` arrives. */
const renderVerb = (description: string, vars: any, run: (a: any) => Promise<string>) => ({
  description,
  ...nodeRead,
  input: s.object({ vars }),
  execute: async (a: any, ctx: Ctx) => { await asMainNode(a.node, ctx); return run(a); },
});
const renderHtml = async ({ node, vars }: any) => String(await node.html(vars));
const renderPart = async ({ node, part, vars }: any) => {
  const out = await node.htmlPart(part, vars);
  if (out !== undefined) return String(out);
  const parts = Object.keys(node.module?.plugin.cms?.node?.parts ?? {});
  throw new NotFoundError(`Unknown part "${part}", available: ${parts.join(", ") || "none"}`);
};

const contentsJson = (node: Node) => fns.treeToJson({
  node,
  type: "c",
  entry: async (n) => ({
    id: Number(n.id),
    module: String(n.vs?.module ?? ""),
    name: n.vs?.name ?? undefined,
    title: String(await n.showTitle()).trim() || undefined,
  }),
});
// Reads are sanitized like output (the stored text is raw). cmspid:// links stay unresolved, so
// they survive editing.
/** `lang`, else the request's. A translation in a language the app doesn't know would be kept, but never
 *  shown: refused, so the caller learns it. */
const knownLang = (ctx: Ctx, lang = ctx.lang) => {
  if (!ctx.app.languages.all.includes(lang)) throw new ApiError(422, `Unknown language "${lang}"`);
  return lang;
};

const textsJson = async (node: Node, lang?: string) => {
  const texts = (await node.texts()).entries();
  if (!lang) return Object.fromEntries(texts.map(([name, text]) => [name, text.id]));
  return Object.fromEntries(await Promise.all(
    [...texts].map(async ([name, text]) => [name, { id: text.id, value: sanitizeHtml(await text.lang(lang).get(), policyOf(node.app)) }]),
  ));
};

/** A node's contents, and the settings its module builds them from (values only; the schema at
 *  settings). Only complete after a render: modules create conts and texts lazily. */
const shape = async (node: Node) => {
  const [contents, texts, files, settings] = await Promise.all([
    contentsJson(node), textsJson(node), fns.nodeFilesJson(node), itemReadDeep(node.settings[$item]),
  ]);
  return { contents, texts, files, settings };
};

/** online_start / online_end: ISO string or Unix timestamp; "" removes the limit (inherit). */
const onlineTime = (v: string) => v === "" ? null : v.includes("T") ? Math.floor(Date.parse(v) / 1000) : v;
const onlineDesc = (sample: string) => `ISO string ("${sample}"), Unix timestamp, "0" for always, "" to inherit.`;


// ───── Node ───────────────────────────────────────────────────────────────

const node = {
  paramSchema: s.number().describe("Node id: a page, or a content block"),

  resolve: async (id: number, ctx: Ctx) => {
    const n = await cms(ctx.app).node(id);
    if (!n.exists()) throw new NotFoundError(`Node ${id} not found`);
    if (await n.access() < 1) throw new AccessError();
    return n;
  },

  get: {
    description: "Read node as JSON",
    ...nodeRead,
    execute: ({ node }: { node: Node }) => fns.nodeToJson(node),
  },

  delete: {
    description: "Delete node (may go to trash)",
    ...nodeWrite,
    execute: ({ node }: { node: Node }) => fns.nodeRemove(node),
  },

  patch: {
    description: "Update node properties; only the given fields change. Returns the node as JSON.",
    ...nodeWrite,
    input: s.object({
      name: s.optional(s.string()).describe("Internal name; superuser only — code finds pages by it"),
      visible: s.optional(s.boolean()),
      searchable: s.optional(s.boolean()),
      onlineStart: s.optional(s.string()).describe(onlineDesc("2024-01-01T00:00:00")),
      onlineEnd: s.optional(s.string()).describe(onlineDesc("2024-12-31T23:59:59")),
      // title: per language — PUT /cms/node/:node/title
      // module: own gate (requireModuleAdmin) and a recursive mode — PUT /cms/node/:node/module
    }),
    execute: async ({ node, name, visible, searchable, onlineStart, onlineEnd }: any, ctx: Ctx) => {
      // node.child(name) is how code finds structure (system/layout …): a renamed page would take its place
      if (name !== undefined && !ctx.user?.superuser) throw new AccessError();
      await node.set({
        ...name !== undefined && { name },
        ...visible !== undefined && { visible: visible ? 1 : 0 },
        ...searchable !== undefined && { searchable: searchable ? 1 : 0 },
        ...onlineStart !== undefined && { online_start: onlineTime(onlineStart) },
        ...onlineEnd !== undefined && { online_end: onlineTime(onlineEnd) },
      });
      return fns.nodeToJson(node);
    },
  },

  restore: {
    description: "Restore node from trash to original location",
    ...nodeWrite,
    execute: ({ node }: { node: Node }) => fns.nodeRestore(node),
  },

  sitemap: {
    get: {
      description: "Read page tree from this node (id and title only)",
      ...nodeRead,
      execute: async ({ node }: { node: Node }) => (await fns.treeToJson({
        node,
        self: true,
        type: "p",
        entry: async (n) => ({
          id: Number(n.id),
          title: String(await n.showTitle()).trim() || "-",
        }),
      }))[0],
    },
  },

  tree: {
    get: {
      description: "Read page tree from this node",
      ...nodeRead,
      query: s.object({ ...treeQuery }),
      execute: ({ node, filter, level }: any) =>
        fns.tree(node.id, { filter: filter ?? "*", level: level ?? 0 }),
    },
  },

  html: {
    get: renderVerb("Render node as HTML", s.optional(s.record()), renderHtml),
    post: renderVerb("Render node as HTML (vars as JSON body)", s.optional(s.any()), renderHtml),
    part: {
      ":part": {
        paramSchema: s.string(),
        get: renderVerb("Render a specific HTML part of the node", s.optional(s.record()), renderPart),
        post: renderVerb("Render a specific HTML part of the node (vars as JSON body)", s.optional(s.any()), renderPart),
      },
    },
  },

  title: {
    put: {
      description: "Set node title (language-specific)",
      ...nodeWrite,
      input: s.object({ value: s.string(), lang: langParam }),
      output: s.object({ changed: s.boolean() }),
      execute: async ({ node, value, lang }: any, ctx: Ctx) => {
        const changed = await node.title(knownLang(ctx, lang), value);
        return { changed: !!changed };
      },
    },
  },

  texts: {
    get: {
      description: "Text field names with their text id. Without `names`, only fields already written or rendered exist.",
      ...nodeRead,
      query: s.object({
        values: s.optional(s.boolean()).describe("Also return each field's html, so a form needs one request instead of one per field"),
        lang: langParam,
        names: s.optional(s.string()).describe("Comma-separated field names, e.g. \"title,intro\": answer only these, and create the missing ones when the caller may write. Without it, every field that exists."),
      }),
      execute: async ({ node, values, lang, names }: any, ctx: Ctx) => {
        // Create the named fields first: modules create texts lazily, and the panel needs ids.
        const wanted = String(names ?? "").split(",").map((n: string) => n.trim()).filter(Boolean);
        if (wanted.length && await node.access(ctx.user) >= 2) await Promise.all(wanted.map((n: string) => node.text(n)));
        const all = await textsJson(node, values ? lang ?? ctx.lang : undefined);
        return wanted.length ? Object.fromEntries(wanted.filter((n: string) => n in all).map((n: string) => [n, all[n]])) : all;
      },
    },
  },

  text: {
    ":name": {
      paramSchema: s.string().describe("Text field name from the module, e.g. \"main\"; unknown names are created."),
      get: {
        description: "Read a text field as html, null if unset",
        ...nodeRead,
        query: s.object({ lang: langParam }),
        execute: async ({ node, name, lang }: any, ctx: Ctx) => {
          const text = (await node.texts()).get(name);
          return text ? sanitizeHtml(await text.lang(lang ?? ctx.lang).get(), policyOf(ctx.app)) : null;
        },
      },
      put: {
        description: "Set a node text field (per language). Value is raw HTML, do not escape.",
        ...nodeWrite,
        input: s.object({ value: s.string(), lang: langParam }),
        output: s.object({ changed: s.boolean() }),
        execute: async ({ node, name, value, lang }: any, ctx: Ctx) => {
          const changed = await node.text(name, knownLang(ctx, lang), value);
          return { changed: !!changed };
        },
      },
    },
  },

  module: {
    put: {
      description: "Set the module of the node",
      ...nodeWrite,
      input: s.object({
        module: s.string().describe("Module name, e.g. \"cms.default\""),
        recursive: s.boolean().default(false).describe("If true, apply to all sub-pages too"),
      }),
      execute: async ({ node, module, recursive }: any, ctx: Ctx) => {
        await requireModuleAdmin(module, ctx);
        if (!recursive) {
          await node.set("module", module);
          return { ok: true };
        }
        let done = 0;
        const bough = await node.bough({ type: "p" });
        for (const page of bough.values()) {
          if (await page.access() < 2) continue;
          await page.set("module", module);
          done++;
        }
        return { done, has: bough.size };
      },
    },
  },

  children: {
    post: {
      description: "Create a new child page. Returns it with its containers and text fields.",
      ...nodeWrite,
      input: s.object({ title: s.string(), before }),
      execute: async ({ node, title, before }: any, ctx: Ctx) => {
        const c = await node.createChild();
        if (before) await node.insertBefore(c, before);
        await c.title(ctx.lang, title);
        await c.changeUser(ctx.user!, 3);
        await asMainNode(c, ctx);
        await c.html();
        return { ...await fns.nodeToJson(c), ...await shape(c) };
      },
    },
  },

  copy: {
    post: {
      description: "Copy node",
      ...nodeWrite,
      input: s.object({ deep: s.boolean().default(false).describe("If true, sub-pages are copied too") }),
      output: s.object({ id: s.string() }),
      execute: async ({ node, deep }: any, ctx: Ctx) => {
        const copied = await node.copy(deep, async (cp: any) => {
          if (await cp.access() < 1) return false;
        });
        if (!copied) throw new AccessError();
        await copied.set("name", null); // a second page of that name beside the first would confuse child(name)
        await copied.changeUser(ctx.user, 3);
        const titleStr = String(await copied.showTitle()).trim();
        await copied.title(ctx.lang, titleStr ? titleStr + " (copy)" : "");
        return { id: String(copied.id) };
      },
    },
  },

  "insert-before": {
    put: {
      description: "Move node `id` into this node; also reorders existing children",
      ...nodeWrite,
      input: s.object({
        id: s.string().describe("ID of the node to move"),
        before,
      }),
      execute: async ({ node, id, before }: any) => {
        const child = await node.cms.node(id);
        if (await child.access() < 2) throw new AccessError();
        if (await node.in(child)) throw new ConflictError("would create a loop");
        await node.insertBefore(child, before);
        return { ok: true };
      },
    },
  },

  shape: {
    get: {
      description: "What this node holds: content blocks, text field names, files, settings",
      ...nodeRead,
      execute: async ({ node }: { node: Node }, ctx: Ctx) => {
        await asMainNode(node, ctx);
        await node.html();
        return shape(node);
      },
    },
  },

  contents: {
    get: {
      description: "Read content blocks of this node (id, module, name, children)",
      ...nodeRead,
      execute: ({ node }: { node: Node }) => contentsJson(node),
    },

    post: {
      description: "Create a content block in this node. On a page, use one of its containers, not the page itself.",
      ...nodeWrite,
      input: s.object({ module: s.string().describe("Module name, e.g. \"cms.text\""), before }),
      execute: async ({ node, module, before }: any, ctx: Ctx) => {
        await requireModuleAdmin(module, ctx);
        const c = await node.createCont({ module });
        if (before) await node.insertBefore(c, before);
        await c.changeUser(ctx.user, 3);
        await asMainNode(node, ctx);
        return { id: c.id, html: String(await c.html()), ...await shape(c) };
      },
    },
  },

  access: {
    put: {
      description: "Set public access level of the node",
      ...nodeAdmin,
      input: s.object({ value: s.optional(s.number()).describe("Access level (0 = private, 1 = public). Omit to reset.") }),
      execute: async ({ node, value }: any, ctx: Ctx) => {
        await node.set("access", value == null ? null : Number(value));
        await node.changeUser(ctx.user, 3);
        return { public: !!value };
      },
    },

    users: {
      get: {
        description: "Users with their access level on this node. A long list returns only the granted ones — compare `total` with the rows to see whether a search is needed.",
        ...nodeAdmin,
        query: s.object({ search: s.optional(s.string()) }),
        execute: ({ node, search }: any) => accessList(node, "usr", String(search ?? "")),
      },

      ":user": {
        paramSchema: s.number(),
        put: {
          description: "Set a user's access level on this node",
          ...nodeAdmin,
          input: s.object({
            access: s.number().describe("Access level (1=read, 2=write, 3=admin, 0=revoke)"),
            recursive: s.boolean().default(false).describe("Apply to all sub-pages too"),
          }),
          execute: async ({ node, user, access, recursive }: any) => {
            await node.changeUser(user, access);
            if (!recursive) return { ok: true };
            const bough = await node.bough({ type: "p" });
            let done = 0;
            for (const page of bough.values()) {
              if (await page.access() < 3) continue;
              await page.changeUser(user, access);
              done++;
            }
            return { done, has: bough.size };
          },
        },
      },
    },

    groups: {
      get: {
        description: "Groups with their access level on this node. A long list returns only the granted ones — compare `total` with the rows to see whether a search is needed.",
        ...nodeAdmin,
        query: s.object({ search: s.optional(s.string()) }),
        execute: ({ node, search }: any) => accessList(node, "grp", String(search ?? "")),
      },

      ":group": {
        paramSchema: s.number(),
        put: {
          description: "Set a group's access level on this node",
          ...nodeAdmin,
          input: s.object({ access: s.number().describe("Access level (1=read, 2=write, 3=admin, 0=revoke)") }),
          execute: async ({ node, group, access }: any) => {
            await node.changeGroup(group, access);
            return { ok: true };
          },
        },
      },
    },
  },

  files: {
    get: {
      description: "List all files of the node, keyed by slot name, including empty placeholder slots",
      ...nodeRead,
      query: s.object({ thumb: s.optional(s.enum(Object.keys(fns.THUMB_SIZES) as fns.ThumbSize[])).describe("Preview size — omit for no preview") }),
      execute: ({ node, thumb }: any) => fns.nodeFilesJson(node, thumb),
    },

    post: {
      description: "Add an unnamed file to the node",
      ...nodeWrite,
      input: s.object({ file: fileSource }),
      execute: ({ node, file }: any) => fns.nodeFileAdd(node, file),
    },

    put: {
      description: "Set file order by slot names",
      ...nodeWrite,
      input: s.object({ sort: s.array(s.string()) }),
      execute: async ({ node, sort }: any) => {
        await node.sortFiles(sort);
        return { ok: true };
      },
    },

    doubles: {
      delete: {
        description: "Delete duplicate files (same MD5)",
        ...nodeWrite,
        execute: async ({ node }: { node: Node }) => {
          const seen = new Set<string>();
          for (const [name, file] of await node.files()) {
            const md5 = file.vs?.md5;
            if (!md5) continue;
            if (seen.has(md5)) await node.deleteFile(name);
            seen.add(md5);
          }
          return { ok: true };
        },
      },
    },

    all: {
      delete: {
        description: "Delete all files of the node",
        ...nodeWrite,
        execute: async ({ node }: { node: Node }) => {
          for (const name of [...(await node.filesAndPlaceholders()).keys()]) await node.deleteFile(name);
          return { ok: true };
        },
      },
    },

    order: {
      post: {
        description: "Sort files by criterion",
        ...nodeWrite,
        input: s.object({ by: s.string().describe("Sort criterion: \"name\" sorts naturally by filename; \"name_reverse\" compares filenames with their characters reversed (suffix first), not descending by name; \"date\" sorts by file log ID; \"reverse\" reverses the stored sort order.") }),
        execute: async ({ node, by }: any) => {
          await fns.filesSetOrder(node, by);
          return { ok: true };
        },
      },
    },
  },

  file: {
    ":slot": {
      paramSchema: s.string().describe("Slot name (key from GET files)"),
      put: {
        description: "Fill or replace the file in this slot",
        ...nodeWrite,
        input: s.object({ file: fileSource }),
        execute: ({ node, slot, file }: any) => fns.nodeFileAdd(node, file, slot),
      },
      delete: {
        description: "Delete the file in this slot",
        ...nodeWrite,
        execute: ({ node, slot }: any) => node.deleteFile(slot),
      },
    },
  },

  urls: {
    get: {
      description: "Custom URLs per language and the direct links pointing here",
      ...nodeRead,
      execute: async ({ node }: { node: Node }) => ({
        urls: await node.app.db.query`SELECT lang, url, custom, target FROM page_url WHERE page_id = ${node.id}`,
        redirects: await node.app.db.query`SELECT request FROM page_redirect WHERE redirect = ${node.id} ORDER BY request`,
      }),
    },

    ":lang": {
      paramSchema: s.string().describe("Language code, e.g. \"de\""),
      put: {
        description: "Set custom URL for a language",
        ...nodeWrite,
        input: s.object({ url: s.string() }),
        execute: async ({ node, lang, url }: any) => {
          await node.urlSet(lang, { url: cleanCustomUrl(url), custom: 1 });
          await node.urlsGen(lang);
          return node.urlSeo(lang);
        },
      },

      custom: {
        delete: {
          description: "Remove custom URL for a language (restores SEO URL)",
          ...nodeWrite,
          execute: async ({ node, lang }: any) => {
            await node.urlSet(lang, { custom: 0 });
            await node.urlsGen(lang);
            return node.urlSeo(lang);
          },
        },
      },

      target: {
        put: {
          description: "Set URL target for a language",
          ...nodeWrite,
          input: s.object({ value: s.optional(s.string()).describe("Link target, e.g. \"_blank\". Omit to reset.") }),
          execute: async ({ node, lang, value }: any) => {
            await node.urlSet(lang, { target: value });
            return { ok: true };
          },
        },
      },
    },
  },

  redirects: {
    post: {
      description: "Add a redirect URL",
      ...nodeWrite,
      input: s.object({ url: s.string() }),
      execute: async ({ node, url }: any, ctx: Ctx) => {
        url = fns.cleanRequest(url);
        if (await fns.requestUsed(url)) throw new ConflictError("URL already in use");
        await ctx.app.db.table("page_redirect").insert({ request: url, redirect: node.id });
        return { ok: true };
      },
    },

    delete: {
      description: "Remove a redirect URL",
      ...nodeWrite,
      input: s.object({ url: s.string() }),
      execute: async ({ node, url }: any, ctx: Ctx) => {
        await ctx.app.db.table("page_redirect").deleteWhere({ request: fns.cleanRequest(url), redirect: node.id });
        return { ok: true };
      },
    },
  },

  settings: {
    ":path*": {
      paramSchema: settingsPath,
      get: {
        description: "Read node settings at path",
        ...nodeRead,
        query: s.object({ schema: s.optional(s.boolean()).describe("If true, return the JSON schema instead of the value") }),
        execute: ({ node, path, schema }: any) => schema ? node.settings[$item].sub(path).schema ?? {} : itemReadDeep(node.settings[$item].sub(path)) },
      put: {
        description: "Set node settings at path",
        ...nodeWrite,
        input: s.object({ value: s.any().describe("Value to set (any JSON type)") }),
        execute: async ({ node, path, value }: any, ctx: Ctx) => {
          await checkModules(node, value, ctx);
          await node.settings[$item].sub(path).set(value);
          return { ok: true };
        },
      },
      delete: {
        description: "Delete node settings at path",
        ...nodeWrite,
        execute: async ({ node, path }: any) => {
          if (!path?.length) throw new ConflictError("Cannot delete node settings root");
          await node.settings[$item].sub(path).remove();
          return { ok: true };
        },
      },
    },
  },

  api: {
    post: {
      description: "Call module-specific node API",
      ...nodeRead,
      execute: async ({ node }: { node: Node }, ctx: Ctx) => {
        try {
          const api = node.module?.plugin?.cms?.node?.api;
          if (typeof api !== "function") return null;
          await asMainNode(node, ctx);
          const vars = ctx.req.body;
          return await api(node, vars) ?? null;
        } catch (e: any) {
          if (!e?.message?.includes("Module not found")) throw e;
          return null;
        }
      },
    },
  },
};

// ───── Top-Level-API ──────────────────────────────────────────────────────

export const api = {
  tree: {
    get: {
      description: "Read the full page tree",
      access: Access.USER,
      query: s.object({
        ...treeQuery,
        expandTo: s.optional(s.number()).describe("Node to open the tree down to; every other branch stays closed and reports no children"),
      }),
      execute: ({ filter, level, expandTo }: any) =>
        fns.tree(0, { filter: filter ?? "*", level: level ?? 0, in: expandTo }),
    },
  },

  modules: {
    get: {
      description: "List modules assignable to a node — kind \"cont\" for content blocks, \"layout\" for pages",
      access: Access.USER,
      execute: () => fns.modules(),
    },
  },

  module: {
    ":name": {
      paramSchema: s.string().describe("Module name, e.g. \"cms.cont.image\""),
      get: {
        description: "One assignable module with its settings schema",
        access: Access.USER,
        execute: async ({ name }: any) => {
          const [mod] = await fns.modules(name);
          if (!mod) throw new NotFoundError();
          return mod;
        },
      },
    },
  },

  nodes: {
    get: {
      description: "Search nodes by title",
      access: Access.USER,
      input: s.object({ q: s.string().describe("Search query") }),
      execute: ({ q }: any) => fns.searchNodes(q),
    },
  },

  files: {
    get: {
      description: "Search files",
      access: Access.USER,
      input: s.object({ q: s.string().describe("Search query") }),
      execute: ({ q }: any) => fns.searchFiles(q),
    },
  },

  clipboard: {
    put: {
      description: "Set clipboard node (cut)",
      access: Access.USER,
      input: s.object({ value: s.optional(s.number()).describe("Node-ID to cut. Omit to clear clipboard.") }),
      execute: async ({ value }: any, ctx: Ctx) => {
        if (value) {
          const p = await cms(ctx.app).node(value);
          if (await p.access() < 2) throw new AccessError();
        }
        await ctx.settings.cms.clipboard(Number(value ?? 0));
        return { ok: true };
      },
    },
  },

  "request-used": {
    get: {
      description: "Check if a URL path is taken by a page or a redirect",
      access: Access.USER,
      input: s.object({ url: s.string() }),
      execute: ({ url }: any) => fns.requestUsed(url).then((used) => ({ used })),
    },
  },

  "node-id-from-txt-id": {
    get: {
      description: "Get node ID from a text ID (title or text field)",
      access: Access.USER,
      input: s.object({ id: s.number() }),
      execute: async ({ id }: any, ctx: Ctx) => {
        const db = ctx.app.db;
        const pid = await db.one`SELECT page_id FROM page_text WHERE text_id = ${id}`;
        if (pid) return { id: pid };
        const pid2 = await db.one`SELECT id FROM page WHERE title_id = ${id}`;
        if (pid2) return { id: pid2 };
        throw new NotFoundError(`no page for text_id ${id}`);
      },
    },
  },

  txt: {
    ":id": {
      paramSchema: s.number().describe("Text-ID"),
      put: {
        description: "Set text or title by text ID (inline editor)",
        access: Access.USER,
        input: s.object({ value: s.string(), lang: langParam }),
        execute: async ({ id, value, lang }: any, ctx: Ctx) => {
          const db = ctx.app.db;
          const lang_ = knownLang(ctx, lang);
          const row = await db.row`SELECT name, page_id FROM page_text WHERE text_id = ${id}`;
          if (row) {
            const n = await cms(ctx.app).node(row.page_id);
            if (!n.exists()) throw new NotFoundError();
            if (await n.access() < 2) throw new AccessError();
            const changed = await n.text(row.name, lang_, value);
            return { changed: !!changed, kind: "text" };
          }
          const pid = await db.one`SELECT id FROM page WHERE title_id = ${id}`;
          if (pid) {
            const n = await cms(ctx.app).node(Number(pid));
            if (!n.exists()) throw new NotFoundError();
            if (await n.access() < 2) throw new AccessError();
            const changed = await n.title(lang_, value);
            return { changed: !!changed, kind: "title" };
          }
          throw new NotFoundError(`no node for text_id ${id}`);
        },
      },
    },
  },

  node: {
    ":node": node,
  },
};


// Normalize and validate a custom URL path (page_url.url). Only for manual urls, not generated ones.
function cleanCustomUrl(raw: string) {
  const url = raw.trim().replace(/^\/+|\/+$/g, ""); // strip slashes (also neutralizes //protocol-relative)
  const invalid = /[\x00-\x1f\x7f]/.test(url) // control chars: header/log injection
    || /^[a-z][a-z0-9+.-]*:/i.test(url)             // absolute scheme (javascript:, http:, ...)
    || url.length > 255;                             // page_url.url column width
  if (invalid) throw new ValidationError([{ message: "invalid custom url", path: ["url"] }]);
  return url;
}
