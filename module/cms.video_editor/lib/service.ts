// deno-lint-ignore-file no-explicit-any
import { cms, thumbUrl } from "@qino/qino/cms";
import { getCmsVers, tableEntriesCopyTo } from "@qino/qino/cms.versions";

import type { Ctx } from "@qino/qino";

const MAX_PROJECT_BYTES = 2 * 1024 * 1024; // 2 MiB JSON cap for timeline projects

/** True if the file is referenced by a page the current user may edit. */
export async function isWritable(ctx: Ctx, fileId: number): Promise<boolean> {
  return !!await writablePage(ctx, fileId);
}

/** First page referencing the file that the user may edit (access > 1), or null. */
export async function writablePage(ctx: Ctx, fileId: number): Promise<any> {
  for (const row of await ctx.app.db.query`SELECT page_id FROM page_file WHERE file_id = ${fileId}`) {
    const p = await cms(ctx.app).node(Number(row.page_id));
    if (await p.access() > 1) return p;
  }
  return null;
}

/** Read editable video metadata + saved non-destructive timeline project JSON. */
export async function getProject(ctx: Ctx, fileId: number) {
  const dbFile = await ctx.app.dbFiles.file(fileId);
  let project = null;
  if (typeof dbFile.vs?.video_project === "string" && dbFile.vs.video_project) {
    try { project = JSON.parse(dbFile.vs.video_project); } catch { /* ignore corrupt json */ }
  }
  return {
    id: fileId,
    name: dbFile.vs?.name ?? "",
    mime: dbFile.mime ?? "",
    url: await dbFile.url(),
    project,
  };
}

/** Save non-destructive timeline project JSON (versioned via the `file` table). */
export async function setProject(ctx: Ctx, fileId: number, data: { name?: string; project?: unknown }) {
  const vs: Record<string, any> = {};
  if (data.name !== undefined) vs.name = String(data.name).trim();
  if (data.project !== undefined) {
    const json = data.project === null ? "" : JSON.stringify(data.project);
    if (json.length > MAX_PROJECT_BYTES) throw new Error("Project JSON exceeds size limit");
    vs.video_project = json;
  }
  if (!Object.keys(vs).length) return;
  await (await ctx.app.dbFiles.file(fileId)).setVs(vs);
}

/** Media files attached to the same CMS page(s) so they can be dragged into the timeline. */
export async function getPageMedia(ctx: Ctx, fileId: number) {
  const page = await writablePage(ctx, fileId);
  if (!page) return [];
  const items = [];
  const files = await page.files();
  for (const file of files.values()) {
    const mime = file.mime || "";
    const kind = mime.startsWith("video/") ? "video" : mime.startsWith("audio/") ? "audio" : mime.startsWith("image/") ? "image" : "";
    if (!kind) continue;
    items.push({
      fileId: file.id,
      name: file.name,
      mime,
      kind,
      url: await file.url(),
      thumb: kind === "audio" ? "" : await thumbUrl(file, { size: "small" }).catch(() => ""),
    });
  }
  return items;
}

/** Version history of a video file (for restoring previous exports / projects). */
export async function getHistory(ctx: Ctx, fileId: number) {
  const space = getCmsVers(ctx).space;
  const rows = await ctx.app.db.query`
    SELECT file._vers_log AS log, file.name, file.mime, file.md5,
           log.time AS log_time, usr.given_name AS given_name, usr.family_name AS family_name
    FROM _vers_file file
      LEFT JOIN log  ON file._vers_log = log.id
      LEFT JOIN sess ON log.sess_id = sess.id
      LEFT JOIN usr  ON sess.usr_id = usr.id
    WHERE file._vers_log > 0 AND file.id = ${fileId} AND file._vers_space = ${space}
    ORDER BY file._vers_log DESC
    LIMIT 40`;

  return rows.map((r: any) => ({
    log: Number(r.log),
    name: r.name ?? "",
    time: Number(r.log_time ?? 0),
    user: [r.given_name, r.family_name].filter(Boolean).join(" "),
  }));
}

/** Restore a previous versioned file state (video + project JSON) in the current cms space. */
export async function restore(ctx: Ctx, fileId: number, log: number) {
  const space = getCmsVers(ctx).space;
  await tableEntriesCopyTo(ctx.app.db, "file", { id: fileId }, space, log, space);
  await (await ctx.app.dbFiles.file(fileId)).reload();
}
