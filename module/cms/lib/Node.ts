import { $item, bildJsonItem, enableItemSchemaDefaults, hee, html, getCtx, unixTime, fs, sql, tableRef, DbFile, isEmptyObject, Output, unhee } from "@qino/qino";

import { cmsCtx } from "./CmsContext.ts";
import { generate, hasOwnUrl } from "./urls.ts";
import { resolveText } from "./resolveText.ts";
import { policyOf, sanitizeHtml } from "./sanitize.ts";
import { parseXml } from "./parseXml.ts";
import { postedVars } from "./postedVars.ts";

import type { HtmlString, DbText, DbTextLang, ItemProxy, Usr, DbRow, Module } from "@qino/qino";
import type { CMS } from "./CMS.ts";
import type { XmlNode } from "./parseXml.ts";
import { ADMIN } from "./access.ts";

const TAG = /<[^>]*>/g;
const isAbsolute = (f: string) => f.startsWith("http://") || f.startsWith("https://") || f.startsWith("/");
// a module file below `base`; "../" is resolved, so a file shared by several modules is one url
const fileUrl = (base: string, f: string) => isAbsolute(f) ? f : new URL(f, "q:" + base).href.slice(2);

/** Plain text of CMS html: tags removed, the entities an editor writes decoded, trimmed. */
const plainOf = (str: string) => (/[<&]/.test(str) ? unhee(str.replace(TAG, "")) : str).trim();

/** Node class
 * represents both "Page" (type "p") and "Cont"/"Content" (type "c") entries in the database
 */
export class Node {

    cms: CMS;
    app: CMS["app"];
    db: CMS["app"]["db"];

    id = 0;
    vs: Record<string, string | number | null> = {};

    #is = true;

    #title: DbText | null = null;
    #texts: Promise<Map<string, DbText>> | null = null;
    #files: Promise<{ files: Map<string, DbFile>; all: Map<string, DbFile> }> | null = null;
    #urls: Promise<Map<string, Record<string, string>>> | null = null;

    #children: Promise<Map<number, Node>> | null = null;
    #conts: Promise<Node[]> | null = null;
    #parent?: Node;

    constructor(cms: CMS, id = 0, vs?: Record<string, string | number>) {
        this.cms = cms;
        this.app = cms.app;
        this.db = cms.app.db;
        this.id = Number(id);
        if (vs) this.vs = vs;
    }

    async init(): Promise<this> {
        if (isEmptyObject(this.vs)) {
            this.vs = await this.db.row`SELECT * FROM ${sql.id(tableRef("page"))} WHERE id = ${this.id}` ?? {};
        }
        await this.cms.fire("node:construct", { node: this });
        if (isEmptyObject(this.vs)) {
            this.vs = { id: this.id, basis: 0, type: "p" };
            this.#is = false;
            return this;
        }

        this.settings = bildJsonItem(
            this.vs.settings as string | null | undefined,
            async (json: string) => {
                this.vs = { ...this.vs, settings: json };
                await this.db.table("page").update(this.id, { settings: json });
            },
        ).proxy;

        try {
            const schema = this.module?.plugin.cms?.node?.settingsSchema;
            if (schema) this.settings[$item].setSchema(schema);
        } catch {/**/}
        enableItemSchemaDefaults(this.settings[$item]);

        if (!this.vs.title_id) {
            const text = await this.app.dbTexts.generate();
            await this.set("title_id", text.id);
        }
        return this;
    }

    exists(): this | undefined { return this.#is ? this : undefined; }

    /* Cache invalidation */
    // Again after the commit: what is read during a transaction may lack its changes.
    #clear(clear: () => void) { clear(); this.db.afterCommit(clear); }
    #clearTreeCache() { this.#clear(() => { this.#children = this.#conts = null; }); }
    /** Public: a `file` row replaced in place leaves page_file untouched (see cms/plugin.ts). */
    clearFileCache(): void { this.#clear(() => { this.#files = null; }); }
    #clearUrlCache() { this.#clear(() => { this.#urls = null; }); }

    async set(data: string | Record<string, any>, value?: any): Promise<void> {
        if (!this.#is) {
            console.warn(`Node ${this.id} does not exist! (::set)`);
            return;
        }
        if (typeof data === "string") data = { [data]: value };

        if (!Object.keys(data).some(n => this.vs[n] !== data[n])) return;

        this.vs = { ...this.vs, ...data };
        await this.db.table("page").update(this.id, data);
    }

    // Access control
    async access(user?: Usr | null): Promise<number> {
        const ctx = getCtx();
        user ??= ctx.user;
        const usrId = Number(user);
        const cache = cmsCtx(ctx).accessCache;
        const key = `${this.id}:${usrId}`;
        const hit = cache.get(key);
        if (hit !== undefined) return hit;
        let access = (await this.cms.fire("node:access", { node: this, user: user ?? undefined, access: await this.#rawAccess(user) })).access;
        if (access > 0 && !user?.superuser) access = Math.min(access, await this.#moduleLevel(user));
        cache.set(key, access);
        return access;
    }

    /** The module axis for this node: a logged-in user never gets less than a guest. */
    async #moduleLevel(user?: Usr | null) {
        const module = String(this.vs.module ?? "");
        const level = await this.cms.moduleAccess(module, user);
        if (level > 0 || !user || !await this.isPublic()) return level;
        return Math.min(1, await this.cms.moduleAccess(module));
    }

    /** Node access before node:access adjustments and the module axis. Children inherit this, so a
     *  parent's module rules don't apply to them. */
    async #rawAccess(user?: Usr | null) {
        const cache = cmsCtx(getCtx()).accessCache;
        const key = `${this.id}:${Number(user)}:raw`;
        const hit = cache.get(key);
        if (hit !== undefined) return hit;
        const access = await this.#calcUsrAccess(user);
        cache.set(key, access);
        return access;
    }

    async #calcUsrAccess(user?: Usr | null): Promise<number> {

        if (user?.superuser) return 3;

        const nodeLevel = this.vs.access === null ? null : Number(this.vs.access ?? 0);

        // inherited (or explicit user) access level
        const parent = nodeLevel === null ? await this.parent() : undefined;
        if (parent)
            return Math.max(await parent.#rawAccess(user), await this.#accessUserLevel(user));

        if (!user) return nodeLevel ?? 0; // no user, return node level (or 0 if null)
        const access = Math.max(nodeLevel ?? 0, await this.#accessUserLevel(user));
        if (access === 3) return 3; // already ADMIN, no need to check groups

        const grpAccess = await this.#accessGroupLevel(await user.grps());

        // return the higher of the two
        return Math.max(access, grpAccess);
    }
    async #accessGroupLevel(grps?: number[] | null) {
        if (!grps?.length) return 0;
        return Number(await this.db.one`
            SELECT max(access) AS access FROM page_access_grp
            WHERE page_id = ${this.id}
                AND ${sql.in("grp_id", grps)}`) || 0;
    }
    async #accessUserLevel(user?: Usr | null) {
        if (!user?.$exists) return 0;
        return Number(await this.db.one`SELECT access FROM page_access_usr WHERE page_id = ${this.id} AND usr_id = ${String(user)}`) || 0;
    }

    /* Render */
    async html(vars: Record<string, any> = {}): Promise<HtmlString> {
        if (!(await this.isReadable())) return html.raw("");
        const ctx = getCtx();

        const posted = postedVars(this.id);
        if (posted) vars = { ...vars, ...posted };

        const renderPath = cmsCtx(ctx).renderPath;
        if (renderPath.has(this.id)) {
            return html.raw(await this.edit() ? `<div qcms-id=${this.id}>Recursion, Content ${this.id} again!</div>` : "");
        }
        const mod = this.module;
        const nodeExports = mod?.plugin.cms?.node;
        for (const file of nodeExports?.css ?? []) ctx.res.html.styles.add(fileUrl(mod!.modUrl, file));
        for (const file of nodeExports?.js ?? [])  ctx.res.html.scripts.add(fileUrl(mod!.modUrl, file));
        // App-specific css of this module
        if (mod && await fs.isFile(mod.data + "pub/main.css")) ctx.res.html.styles.add(mod.dataUrl + "pub/main.css");

        renderPath.add(this.id);
        try { return await this.htmlPrepared(vars); }
        finally { renderPath.delete(this.id); }
    }

    async htmlPrepared(vars: Record<string, any> = {}): Promise<HtmlString> {
        const ctx = getCtx();
        let str = (await this.htmlRaw(vars) ?? "").trim();
        str ||= "<div></div>";
        const moduleName = this.module?.name ?? "";
        let attr = ` qcms-id=${this.id} qcms-mod="${hee(moduleName.replace(/^cms\./, ""))}"`;
        if (await this.edit()) {
            attr += " qcms-edit";
            if (moduleName.startsWith("cms.cont.flexible")) attr += " qcms-drop";
            if (!(await this.isOnline())) attr += " qcms-offline";
        }
        if (this.vs.type === "c" && this.vs.visible) {
            const url = await this.urlSeo(ctx.lang);
            attr += ` id="${hee(url.startsWith("#") ? url.slice(1) : "cmspid" + this)}"`;
        }
        if (this.vs.name) attr += ` qcms-name="${hee(this.vs.name)}"`;
        const rendered = str.replace(/^<([^\s>]+)(\s?)/, (_m, tag, sp) => `<${tag}${attr}${sp}`); // a function: no $-patterns in attr
        return html.raw(rendered !== str ? rendered : `<div${attr}>${str}</div>`);
    }

    async htmlRaw(vars: Record<string, any> = {}): Promise<string | undefined> {
        if (!this.#is) { console.warn("Page does not exist!"); return; }
        return this.#renderGuarded(async () => {
            const mod = this.module;
            if (!mod) throw new Error(`Module "${this.vs.module}" is not imported`);
            let render = mod.plugin.cms?.node?.render;
            render ??= (await this.cms.fire("node:render-fallback", { node: this, render: null })).render;
            if (!render) throw new Error(`No render function for module "${this.vs.module}"`);
            return render(this, {ctx:getCtx(), vars});
        });
    }

    async htmlPart(part: string, vars: Record<string, any> = {}): Promise<HtmlString | undefined> {
        if (!(await this.isReadable()) || /[/\\]/.test(part)) return;
        const parts = this.module?.plugin.cms?.node?.parts ?? {};
        const fn = Object.hasOwn(parts, part) && typeof parts[part] === "function" ? parts[part] : undefined;
        if (!fn) return;
        return html.raw(await this.#renderGuarded(() => fn(this, {ctx:getCtx(), vars})));
    }

    /** Run a module render callback, returning error markup instead of throwing. */
    async #renderGuarded(run: () => unknown) {
        try {
            return String(await run());
        } catch (err: any) {
            if (err instanceof Output) throw err; // a download or another whole answer
            console.error(`Error in module "${this.vs.module}": ${err.message}`, err);
            return await this.edit() ? `<div>Webmaster: ${await this.app.t`module error!`} <code>${hee(err.message)}</code></div>` : "<div></div>";
        }
    }

    get module(): Module | undefined {
        return this.app.modules.get(String(this.vs.module ?? ""));
    }
    /* Online state */
    async #online(field: "online_start" | "online_end"): Promise<number> {
        const p = this.vs[field] === null ? await this.parent() : undefined;
        return p ? p.#online(field) : Number(this.vs[field] ?? 0);
    }
    onlineStart(): Promise<number> { return this.#online("online_start"); }
    onlineEnd(): Promise<number> { return this.#online("online_end"); }
    async isOnline(): Promise<boolean> {
        // one walk up for both fields: null inherits from the parent
        let start: number | undefined, end: number | undefined;
        for (let n: Node | undefined = this; n; n = await n.parent()) {
            if (start === undefined && n.vs.online_start !== null) start = Number(n.vs.online_start ?? 0);
            if (end === undefined && n.vs.online_end !== null) end = Number(n.vs.online_end ?? 0);
            if (start !== undefined && end !== undefined) break;
        }
        start ??= 0; end ??= 0;
        if (start === 0 && end === 0) return true;
        // small grace window so a freshly set online_start/end takes effect despite clock skew
        const now = unixTime() + 99;
        return (start === 0 || now > start) && (end === 0 || now < end);
    }
    async isReadable(): Promise<boolean> {
        return (await this.edit()) || ((await this.access()) > 0 && (await this.isOnline()));
    }
    async isPublic(): Promise<boolean> {
        const p = this.vs.access === null ? await this.parent() : undefined;
        return p ? p.isPublic() : !!this.vs.access;
    }
    async accessInheritParent(): Promise<Node> {
        const p = this.vs.access === null ? await this.parent() : undefined;
        return p ? p.accessInheritParent() : this;
    }

    async edit(): Promise<boolean> {
        return !!cmsCtx(getCtx()).editmode && (await this.access()) > 1; // editmode first, avoids the access lookup
    }

    async page(): Promise<Node> {
        const parent = this.vs.type === "p" ? undefined : await this.parent();
        return parent ? parent.page() : this;
    }

    settings = {} as ItemProxy;

    get modUrl(): string { return this.module?.modUrl ?? getCtx().req.moduleUrl + this.vs.module + "/"; }

    /* Tree traversal */
    children(filter?: any): Promise<Map<number, Node>> {
        this.#children ??= (async () => {
            const map = new Map<number, Node>();
            const rows = await this.db.query`SELECT * FROM ${sql.id(tableRef("page"))} WHERE basis = ${this.id} ORDER BY type DESC, sort, id DESC`;
            const e = await this.cms.fire("node:children", { node: this, rows });
            for (const row of e.rows) {
                const id = Number(row.id);
                if (map.has(id)) continue;
                const child = await this.cms.node(id, row);
                if (!child.exists() || Number(child.vs.basis) !== this.id) continue;
                map.set(id, child);
            }
            return map;
        })().catch((e) => { this.#children = null; throw e; });
        if (filter) return this.#children.then((map) => this.cms.filter(map, filter));
        return this.#children;
    }

    conts(): Promise<Node[]> {
        return this.#conts ??= this.children({ type: "c" }).then((map) => [...map.values()])
            .catch((e) => { this.#conts = null; throw e; });
    }

    async parent(level?: number): Promise<Node | undefined> {
        if (level !== undefined) {
            let i = 0;
            for (const page of (await this.path()).values()) if (i++ === level) return page;
            return;
        }
        const basis = Number(this.vs.basis ?? 0);
        // keyed by basis, so a move invalidates it
        if (this.#parent?.id !== basis) this.#parent = basis ? await this.cms.node(basis) : undefined;
        return this.#parent;
    }

    async path(): Promise<Map<number, Node>> {
        const parent = await this.parent();
        const path = parent ? await parent.path() : new Map<number, Node>();
        path.set(this.id, this);
        return path;
    }

    async bough(filter?: any): Promise<Map<number, Node>> {
        const bough = new Map<number, Node>([[this.id, this]]);
        for (const child of (await this.children()).values())
            for (const [k, v] of await child.bough()) bough.set(k, v);
        return filter ? this.cms.filter(bough, filter) : bough;
    }

    async in(ref: Node | number): Promise<boolean> {
        const id = Number(ref);
        for (let node: Node | undefined = this; node; node = await node.parent()) if (node.id === id) return true;
        return false;
    }

    /* Texts */

    async #showTextLang(dbText: DbText, lang?: string | null) {
        const ctx = getCtx();
        const textLang = lang == null ? await dbText.orFallback(ctx.lang) : dbText.lang(lang);
        let text = await textLang.get();
        if (text.includes("cmspid://") || text.includes("/dbFile/")) text = await resolveText(this.cms, text, !(await this.edit()));
        if (/[<&>]/.test(text)) text = sanitizeHtml(text, policyOf(this.app)); // plain text without markup needs no HTML parse
        return {
            lang: textLang.lang,
            id: textLang.text.id,
            toString() { return text; },
            html: () => html.raw(text),
            plain: () => plainOf(text),
        };
    }

    async showText(name = "main", lang?: string | null) {
        return this.#showTextLang(await this.text(name), lang);
    }

    async showTitle(lang?: string | null) {
        return this.#showTextLang(await this.title(), lang);
    }

    texts(): Promise<Map<string, DbText>> {
        // the promise, so parallel callers share one map: each own one would lose what the others add
        return this.#texts ??= this.db.indexCol`SELECT name, text_id FROM ${sql.id(tableRef("page_text"))} WHERE page_id = ${this.id}`
            .then((rows) => new Map([...rows].map(([name, id]) => [name, this.app.dbTexts.text(Number(id))])))
            .catch((e) => { this.#texts = null; throw e; });
    }

    async text(name?: string): Promise<DbText>;
    async text(name: string, lang: string | null): Promise<DbTextLang>;
    async text(name: string, lang: string | null, value: any): Promise<DbTextLang | undefined>;
    async text(name = "main", lang?: string | null, value?: any): Promise<DbText | DbTextLang | undefined> {
        const texts = await this.texts();
        let text = texts.get(name);
        if (!text) {
            text = await this.db.transaction(async () => {
                const created = await this.app.dbTexts.generate();
                await this.db.table("page_text").insert({ name, page_id: String(this), text_id: created.id });
                return created;
            }).catch(async (e) => { // a parallel request was first
                const id = await this.db.one`SELECT text_id FROM ${sql.id(tableRef("page_text"))} WHERE page_id = ${this.id} AND name = ${name}`;
                if (!id) throw e;
                return this.app.dbTexts.text(Number(id));
            });
            texts.set(name, text);
        }
        if (lang == null) return text;
        const textLang = text.lang(lang);
        if (value === undefined) return textLang;
        if (await textLang.get() === value) return;
        await textLang.set(value);
        return textLang;
    }

    async textDelete(name: string): Promise<void> {
        const texts = await this.texts();
        const text = texts.get(name);
        if (!text) return;
        await this.db.table("text").delete(text.id); // cascades to text_lang
        texts.delete(name);
    }

    async title(lang?: string | null, value?: any): Promise<any> {
        this.#title ??= this.app.dbTexts.text(Number(this.vs.title_id ?? 0));
        if (lang == null) return this.#title;
        const textLang = this.#title.lang(lang);
        if (value === undefined) return textLang.get();
        if (await textLang.get() === value) return;
        await textLang.set(value);
        await this.urlsGen();
        return textLang;
    }

    /* Files */
    // Both lists from one promise: a parallel addFile() may clear the cache meanwhile.
    #filesLoad() {
        return this.#files ??= (async () => {
            const files = new Map<string, DbFile>(), all = new Map<string, DbFile>();
            const rows = await this.db.query`
                    SELECT f.*, pf.name as pf_name
                    FROM ${sql.id(tableRef("page_file"))} pf
                      LEFT JOIN ${sql.id(tableRef("file"))} f ON f.id = pf.file_id
                    WHERE pf.page_id = ${this.id}
                    ORDER BY sort`;
            const dbFiles = await Promise.all(rows.map((vs) => this.app.dbFiles.file(vs.id, vs)));
            const exist = await Promise.all(dbFiles.map((f) => f.exists()));
            rows.forEach((vs, i) => {
                all.set(vs.pf_name, dbFiles[i]);
                if (exist[i]) files.set(vs.pf_name, dbFiles[i]);
            });
            return { files, all };
        })().catch((e) => { this.#files = null; throw e; });
    }

    async files(): Promise<Map<string, DbFile>> { return (await this.#filesLoad()).files; }
    async filesAndPlaceholders(): Promise<Map<string, DbFile>> { return (await this.#filesLoad()).all; }

    async file(name: string): Promise<DbFile> {
        return (await this.filesAndPlaceholders()).get(name) ?? this.addFile(undefined, name);
    }

    async addFile(file?: DbFile | string, name?: string): Promise<DbFile> {

        const dbFile = file instanceof DbFile ? file : await this.app.dbFiles.add(file);

        const row: Record<string, string | number> = { page_id: String(this), file_id: String(dbFile) };
        if (!name) {
            const minSort = await this.db.one`SELECT min(sort) FROM ${sql.id(tableRef("page_file"))} WHERE page_id = ${this.id}`;
            row.sort = (Number(minSort) || 0) - 1;
            name = "_" + Math.random().toString(36).slice(2, 9);
        }
        row.name = name;
        await this.db.table("page_file").ensure(row);
        this.clearFileCache();
        return dbFile;
    }

    deleteFile(name: string): Promise<boolean> {
        return this.db.transaction(() => this.#deleteFile(name));
    }
    async #deleteFile(name: string) {
        const dbFile = (await this.filesAndPlaceholders()).get(name);
        if (!dbFile) return false;
        await this.db.table("page_file").delete({ page_id: String(this), name });
        if (!await dbFile.used()) await dbFile.remove();
        this.clearFileCache();
        return true;
    }

    async hasFile(name: string): Promise<DbFile | undefined> {
        return (await this.files()).get(name);
    }

    /** Reorder files by name. Unknown names are ignored; unlisted files keep their order at the end. */
    async sortFiles(sort: string[]): Promise<void> {
        const files = await this.filesAndPlaceholders();
        const ordered = [...new Set([...sort.filter((n) => files.has(n)), ...files.keys()])];
        const table = this.db.table("page_file");
        await this.db.transaction(() =>
            Promise.all(ordered.map((name, i) => table.update({ page_id: String(this), name, sort: i + 1 }))),
        );
        this.clearFileCache();
    }

    /* URLs */
    // Cache the promise, not the map, so no caller sees a half-built map.
    urls(): Promise<Map<string, Record<string, string>>> {
        return this.#urls ??= (async () => {
            const urls = new Map<string, Record<string, string>>();
            for (const row of await this.db.query`SELECT lang, url, target, custom FROM ${sql.id(tableRef("page_url"))} WHERE page_id = ${this.id}`) urls.set(row.lang, row);
            return urls;
        })().catch((e) => { this.#urls = null; throw e; });
    }

    async url(lang?: string): Promise<string> {
        const ctx = getCtx();
        lang ??= ctx.lang;
        const address = await this.urlSeo(lang);
        const anchor = address.startsWith("#") ? address : "";
        const target = anchor ? await this.page() : this;
        const path = anchor ? await target.urlSeo(lang) : address;
        // "" is an address too: the home page's
        if ((!path && !(await target.urls()).has(lang)) || await this.edit()) return ctx.req.appUrl + "?cmspid=" + target + "&lang=" + lang + anchor;
        return ctx.req.appUrl + path + anchor;
    }

    /** The stored address, or the anchor a content is by default; empty if it has none yet. */
    async urlSeo(lang: string): Promise<string> {
        return (await this.urls()).get(lang)?.url || (this.vs.type === "c" && !await hasOwnUrl(this) ? "#cmspid" + this : "");
    }

    /** Store what page_url says about this node; no address at all makes a content an anchor again. */
    async urlSet(lang: string, data: Record<string, any>): Promise<void> {
        const row = (await this.urls()).get(lang);
        if ("url" in data && !data.url) {
            if (row) await this.db.table("page_url").deleteWhere({ page_id: this.id, lang });
        } else {
            // Skip unchanged urls: regeneration walks the subtree × all languages and would otherwise
            // write identical urls and create false "URL changed" history entries.
            if (row && Object.keys(data).every((k) => row[k] === data[k])) return;
            await this.db.table("page_url")[row ? "update" : "insert"]({ page_id: this.id, lang, ...data });
        }
        this.#clearUrlCache();
    }

    /** Make the addresses of this node and below anew, after a change of title or place. A set one stays. */
    urlsGen(lang?: string): Promise<void> {
        return this.db.transaction(async () => {
            for (const l of lang ? [lang] : this.app.languages.all) {
                if (!(await this.urls()).get(l)?.custom) await this.urlSet(l, { url: await generate(this, l) });
                for (const child of (await this.children()).values()) await child.urlsGen(l);
            }
        });
    }

    /* Tree manipulation */
    createChild(fields: Record<string, any> = {}): Promise<Node> {
        return this.db.transaction(() => this.#createChild(fields));
    }
    async #createChild(fields: Record<string, any>) {
        fields = {
            basis: this.id,
            online_start: unixTime(),
            access: this.vs.access,
            module: this.vs.module,
            type: "p",
            searchable: this.vs.searchable,
            visible: true,
            ...fields,
        };
        if (fields.settings && typeof fields.settings === "object") fields.settings = JSON.stringify(fields.settings);
        fields.sort ??= Number(await this.db.one`SELECT max(sort) FROM ${sql.id(tableRef("page"))} WHERE basis = ${this.id} AND type = ${fields.type}`) + 1;
        const id = await this.db.table("page").insert(fields);
        const page = await this.cms.node(Number(id ?? 0));
        if (!id) return page;

        for (const table of ["page_access_usr", "page_access_grp"]) {
            const rows = await this.db.query`SELECT * FROM ${sql.id(table)} WHERE page_id = ${this.id}`;
            for (const row of rows) await this.db.table(table).insert({ ...row, page_id: String(page) });
        }

        await page.texts();
        await page.files();

        // Apply this node's "subpage definition" (childXML) to the new page child; tolerate malformed user input
        if (fields.type === "p" && "childXML" in this.settings) {
            await page.fromXml(String(this.settings.childXML() ?? ""))
                .catch(e => console.warn(`childXML of node ${this.id} could not be applied:`, e));
        }
        await page.urlsGen();

        // Re-sort children so the new child gets a proper sort position
        this.#clearTreeCache();
        let i = 0;
        for (const child of (await this.children({ type: fields.type })).values()) await child.set("sort", ++i);

        return page;
    }

    createCont(fields: Record<string, any> = {}): Promise<Node> {
        fields = { type: "c", module: "cms.cont.flexible", visible: "", online_start: null, access: null, ...fields };
        return this.createChild(fields);
    }

    /** childXML attributes accepted as node fields */
    static #xmlAttrs = new Set(["module", "online_end", "online_start", "visible", "public", "name"]);
    /** Build descendant nodes from a "subpage definition" (childXML template). */
    async fromXml(xml: string): Promise<void> {
        const root = parseXml(xml);
        if (root) await this.#fromXmlNode(root);
    }
    /** Whether a module named in a setting may be created: only what any editor may insert. Who triggers it does not
     *  count, it may be a superuser while an editor wrote the setting. */
    async #fromSetting(module: string) {
        if (await this.cms.moduleAccess(module) >= ADMIN) return true;
        console.warn(`${module} is not created from a subpage definition (node ${this.id}): not every editor may insert it`);
        return false;
    }
    async #fromXmlNode(node: XmlNode) {
        const langs = this.app.languages.all;
        for (const [name, value] of Object.entries(node.attrs)) {
            if (langs.includes(name)) { await this.title(name, value); continue; }
            if (!Node.#xmlAttrs.has(name)) continue;
            if (name === "module" && !await this.#fromSetting(value)) continue; // the outermost element: the module stays
            await this.set(name === "public" ? "access" : name, name === "public" ? Number(value) : value);
        }
        for (const child of node.children) {
            if (child.attrs.module && !await this.#fromSetting(child.attrs.module)) continue;
            const created = child.tag === "cont" ? await this.createCont() : child.tag === "page" ? await this.createChild() : null;
            if (created) await created.#fromXmlNode(child);
        }
    }

    copy(deep = false, ifFn?: (p: Node) => Promise<boolean | void> | boolean | void): Promise<Node | undefined> {
        return this.db.transaction(async () => {
            const copy = await this.#copy(deep, ifFn);
            await copy?.urlsGen();
            return copy;
        });
    }
    async #copy(deep: boolean, ifFn?: (p: Node) => Promise<boolean | void> | boolean | void) {
        if (await ifFn?.(this) === false) return;

        const row: Record<string, any> = { ...this.vs };
        delete row.id;
        const newId = Number(await this.db.table("page").insert(row) ?? 0);
        if (!newId) return;
        const page = await this.cms.node(newId);

        const titleCopy = await (await this.title()).copy();
        await page.set({ log_id: await getCtx().logId, title_id: titleCopy.id });
        page.#title = titleCopy;

        const texts = await this.texts();
        for (const [name, text] of texts) {
            const textCopy = await text.copy();
            await this.db.table("page_text").insert({ page_id: newId, text_id: textCopy.id, name });
        }
        page.#texts = null;

        const old2new: [string, string][] = [];
        const files = await this.files();
        for (const [name, file] of files) {
            const newFile = await file.clone();
            old2new.push([`/dbFile/${file.id}/`, `/dbFile/${newFile.id}/`]);
            await this.db.table("page_file").insert({ page_id: newId, file_id: newFile.id, name });
        }
        page.clearFileCache();

        if (old2new.length) {
            const newTexts = await page.texts();
            for (const dbText of newTexts.values()) {
                for (const l of this.app.languages.all) {
                    const tl = dbText.lang(l);
                    const old = await tl.get();
                    if (!old.includes("/dbFile/")) continue;
                    let text = old;
                    for (const [from, to] of old2new) text = text.replaceAll(from, to);
                    if (text !== old) await tl.set(text);
                }
            }
        }

        for (const cont of (await this.children({ type: deep ? "*" : "c" })).values()) {
            const copy = await cont.#copy(deep, ifFn);
            await copy?.set("basis", newId);
        }

        page.#clearTreeCache();

        const parent = await this.parent();
        if (parent) parent.#clearTreeCache();

        return page;
    }

    insertBefore(ref: Node | number, before?: Node | number | null): Promise<boolean> {
        return this.db.transaction(() => this.#insertBefore(ref, before));
    }
    async #insertBefore(ref: Node | number, before?: Node | number | null) {
        const page = await this.cms.node(Number(ref));
        const oldParent = await page.parent();
        const beforePage = before ? await this.cms.node(Number(before)) : null;
        if (await this.in(page)) return false;
        const type = page.vs.type;

        let sort: number | null = null;
        let i = 1;
        for (const child of (await this.children({ type })).values()) {
            if (page.id === child.id) continue;
            if (beforePage?.id === child.id) sort = i++;
            await child.set("sort", i++);
        }
        await page.set({ basis: this.id, sort: sort ?? i });

        this.#clearTreeCache();

        if (oldParent) oldParent.#clearTreeCache();

        await page.urlsGen();
        return true;
    }

    removeChild(child: Node | number): Promise<boolean> {
        return this.db.transaction(() => this.#removeChild(child));
    }
    async #removeChild(child: Node | number) {
        const page = await this.cms.node(Number(child));
        if (!(await this.children()).has(page.id)) return false;
        for (const sub of (await page.children({ type: "*" })).values()) await page.removeChild(sub);
        for (const name of [...(await page.filesAndPlaceholders()).keys()]) await page.deleteFile(name);
        for (const name of [...(await page.texts()).keys()]) await page.textDelete(name);
        await this.db.table("page").delete(String(page));
        this.#clear(() => this.cms.clearCache(page.id));
        this.#clearTreeCache();
        return true;
    }

    /** The child page of that name, created when it is not there yet. */
    async child(name: string, defaults: Record<string, unknown> = {}): Promise<Node> {
        const child = (await this.children({ type: "p" })).values().find((c) => c.vs.name === name);
        return child ?? this.createChild({ ...defaults, name });
    }

    /** The cont of that name, created when it is not there yet. */
    async cont(name: string, defaults: any = {}): Promise<Node> {
        const conts = await this.conts();
        const cont = conts.find((c) => c.vs.name === name);
        if (cont) return cont;
        if (typeof defaults !== "object") defaults = { module: defaults };
        return this.createCont({ ...defaults, name, sort: conts.length + 1 });
    }

    /* Access */
    async changeUser(user: Usr | number, access: number): Promise<this> {
        const vs = { page_id: String(this), usr_id: String(user), access };
        await this.db.table("page_access_usr")[access ? "ensure" : "delete"](vs);
        return this;
    }
    async changeGroup(grp: DbRow | number, access: number): Promise<this> {
        const vs = { page_id: String(this), grp_id: String(grp), access };
        await this.db.table("page_access_grp")[access ? "ensure" : "delete"](vs);
        return this;
    }

    toString(): string { return String(this.id); }

}
