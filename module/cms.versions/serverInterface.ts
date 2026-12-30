// deno-lint-ignore-file no-explicit-any
import { sql, hee, NotFoundError } from "@qino/qino";
import { cms, describeChange } from "@qino/qino/cms";

import { versedTables, ensureView } from "./lib/Vers.ts";
import { getCmsVers, copyNode } from "./lib/CmsVers.ts";

import type { Sql } from "@qino/qino";

/** Within the space of the request. Draft mode will need `fromSpace` and `toSpace` (publish: 1 → 0,
 *  reset the draft: 0 → 1; copyNode() takes them): allow only spaces in `vers_space`, and 0. An
 *  unknown one is empty, copying from it would delete the node, and each leaves views behind. */
export async function publishNode(ctx: any, pid: any, { fromLog = 0, subPages = false }: any = {}): Promise<any> {
    const id = Number(pid);
    const page = await cms(ctx.app).node(id);
    if (await page.access() < 2) return false;
    const { space } = getCmsVers(ctx);
    // a version the node is not in would delete it
    const there = Number.isSafeInteger(fromLog) && await ctx.app.db.row`SELECT _vers_deleted FROM _vers_page
        WHERE id = ${id} AND _vers_space = ${space} AND _vers_log BETWEEN 1 AND ${fromLog - 1} ORDER BY _vers_log DESC LIMIT 1`;
    if (!there || Number(there._vers_deleted)) throw new NotFoundError("The node is not in this version");
    // await copyNode(ctx.app.db, id, fromSpace, fromLog, toSpace, subPages); // parked with draft/space mode
    await copyNode(ctx.app.db, id, space, fromLog, space, subPages);
}

export async function getForNode(ctx: any, pid: any): Promise<any[]> {
    const page = await cms(ctx.app).node(pid);
    if (await page.access() < 2) return [];
    const data = await versProtocolForNodeTree(ctx, Number(pid));
    const map: Record<number, any> = {};
    for (const row of data) map[row.vers] = row;
    return Object.values(map).sort((a, b) => a.vers - b.vers);
}

export async function logDetails(ctx: any, id: any): Promise<any> {
    id = Number(id);
    const row = await ctx.app.db.row`
        SELECT log.time, log_ip.ip, log_user_agent.user_agent, usr.username
        FROM log
          LEFT JOIN log_ip           ON log.ip_id         = log_ip.id
          LEFT JOIN log_user_agent   ON log.user_agent_id = log_user_agent.id
          LEFT JOIN sess             ON log.sess_id       = sess.id
          LEFT JOIN usr              ON sess.usr_id       = usr.id
        WHERE log.id = ${id}`;
    if (!row) return null;

    // One message per node_changed row on a page the caller may edit (>= 2). Edit access on any
    // affected page shows the metadata (who/when/ip); other rows are skipped. Logs without an
    // editable page stay closed.
    const t = ctx.app.t;
    const contOrPage = async (page: any) => {
        const title = (await page.showTitle()).plain();
        return `${page.vs.type === "p" ? await t`page` : await t`Content`} ${title ? `"${hee(title)}" ` : ""}(${page.id})`;
    };

    const changed = await ctx.app.db.query`SELECT node_id, page_id, data FROM node_changed WHERE log_id = ${id} ORDER BY id`;
    const access: Record<number, number> = {};
    const messages = [];
    for (const c of changed) {
        const pageId = Number(c.page_id);
        access[pageId] ??= await (await cms(ctx.app).node(pageId)).access();
        if (access[pageId] < 2) continue;
        const p = await cms(ctx.app).node(c.node_id);
        // the whole message is the hover target for highlighting the node in the preview
        messages.push(`<div mark="[qcms-id='${p.id}']">${await contOrPage(p)} ${await describeChange(c.data, t)}</div>`);
    }
    if (!messages.length) return null;

    return {
        messages,
        usr:     row.username ?? "guest",
        ip:      row.ip ?? "",
        browser: row.user_agent ?? "",
        time:    Number(row.time ?? 0),
    };
}

// ─── Protocol helpers ────────────────────────────────────────────────────────

async function versProtocolForNodeTree(ctx: any, pid: number): Promise<any[]> {
    const page = await cms(ctx.app).node(pid);
    const conts = await page.conts();
    const [data, ...subs] = await Promise.all([
        versProtocolForNode(ctx, pid),
        ...conts.map((cont: any) => versProtocolForNodeTree(ctx, cont.id)),
    ]);
    return [...data, ...subs.flat()];
}

async function versProtocolForNode(ctx: any, pid: number): Promise<any[]> {
    const space = getCmsVers(ctx).space;
    const spaceView = (t: string) => ensureView(ctx.app.db, t, space, 0);

    const results = await Promise.all([
        versProtocol(ctx, "page",      sql`t.id = ${pid}`),
        versProtocol(ctx, "page_text", sql`t.page_id = ${pid}`),
        spaceView("page").then(v => versProtocol(ctx, "text_lang", sql`t.text_id = (SELECT title_id FROM ${sql.id(v)} WHERE id = ${pid})`)),
        spaceView("page_text").then(v => versProtocol(ctx, "text_lang", sql`t.text_id IN(SELECT text_id FROM ${sql.id(v)} WHERE page_id = ${pid})`)),
        spaceView("page_file").then(v => versProtocol(ctx, "file", sql`t.id IN(SELECT file_id FROM ${sql.id(v)} WHERE page_id = ${pid})`)),
    ]);
    return results.flat();
}

async function versProtocol(ctx: any, table: string, where: Sql): Promise<any[]> {
    const db = ctx.app.db;
    if (!versedTables(db)[table]) return [];
    const rows = await db.query`
        SELECT t._vers_log, l.time, usr.id as usr_id, usr.username
        FROM ${sql.id("_vers_" + table)} t
        LEFT JOIN log l ON t._vers_log = l.id
        LEFT JOIN sess  ON l.sess_id = sess.id
        LEFT JOIN usr   ON sess.usr_id = usr.id
        WHERE t._vers_space = ${getCmsVers(ctx).space} AND t._vers_log > 0 AND ${where}`;
    return rows.map((r: any) => ({
        vers: r._vers_log,
        time: Number(r.time ?? 0),
        usr:  r.usr_id ? r.username : "guest",
    }));
}
