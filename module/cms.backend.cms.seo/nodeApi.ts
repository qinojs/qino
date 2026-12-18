import { ApiError, getCtx } from "@qino/qino";
import {
  applyQuickPaste,
  BING_KEY_HOST,
  bingSubmitSitemap,
  gscProperties,
  invalidateCache,
  isValidIndexNowKey,
  notifyIndexNow,
  readSeoMap,
  saveFile,
  saveMeta,
  saveService,
  syncBingWebmaster,
  syncSearchConsole,
  verifyLive,
} from "@qino/qino/seo";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const SCALAR_FIELDS = new Set([
  "robots",
  "llms",
  "links",
  "indexnow",
  "titlePrefix",
  "titleSuffix",
  "excludeLoggedIn",
  "blockIndexing",
  "structuredData",
]);

const bool = (v: unknown) => v === true || v === 1 || v === "1" || v === "true" || v === "on";

async function collectSitemapUrls(node: Node, ctx: Ctx): Promise<string[]> {
  const base = ctx.req.url.origin + ctx.req.appUrl;
  const { urls } = await node.app.fire("seo:sitemap", { ctx, base, urls: [] as unknown[] });
  const list: string[] = [];
  for (const entry of urls) {
    const target = typeof entry === "string" ? entry : (entry as { url?: string | Record<string, string> })?.url;
    if (typeof target === "string") list.push(target);
    else if (target && typeof target === "object") list.push(...Object.values(target).map(String));
  }
  return list;
}

export default async function api(node: Node, vars: Record<string, unknown>, ctxArg?: Ctx): Promise<unknown> {
  const ctx = ctxArg ?? getCtx();
  const app = node.app;
  const set = app.settings.seo;

  if (typeof vars.quickPaste === "string") {
    return { done: true, detected: await applyQuickPaste(app, vars.quickPaste) };
  }

  if (vars.save && typeof vars.save === "object") {
    for (const [field, raw] of Object.entries(vars.save as Record<string, unknown>)) {
      if (!SCALAR_FIELDS.has(field)) continue;
      if (field === "excludeLoggedIn" || field === "blockIndexing" || field === "structuredData") {
        await set[field](bool(raw));
        if (field === "blockIndexing") invalidateCache(app);
        continue;
      }
      const val = String(raw ?? "").trim();
      if (field === "indexnow" && val && !isValidIndexNowKey(val)) {
        throw new Error("IndexNow key must be 8–128 alphanumeric or hyphen characters.");
      }
      await set[field](field === "titlePrefix" || field === "titleSuffix" ? String(raw ?? "") : val);
      if (field === "robots" || field === "llms") invalidateCache(app);
    }
    return { done: true };
  }

  if (vars.meta && typeof vars.meta === "object") {
    for (const [key, val] of Object.entries(vars.meta as Record<string, unknown>)) {
      await saveMeta(app, key, String(val ?? ""));
    }
    return { done: true, meta: await readSeoMap(app, "meta") };
  }

  if (vars.service && typeof vars.service === "object") {
    const saved: Record<string, string> = {};
    for (const [id, val] of Object.entries(vars.service as Record<string, unknown>)) {
      const res = await saveService(app, id, String(val ?? ""));
      saved[id] = res.value;
    }
    return { done: true, services: saved };
  }

  if (vars.file && typeof vars.file === "object") {
    const { path, content } = vars.file as { path?: string; content?: string };
    const body = String(content ?? "");
    if (!body.trim()) throw new Error("File content must not be empty.");
    return { done: true, ...await saveFile(app, String(path ?? ""), body) };
  }

  if (typeof vars.deleteFile === "string") {
    await saveFile(app, vars.deleteFile, "");
    return { done: true };
  }

  if (typeof vars.deleteMeta === "string") {
    await saveMeta(app, vars.deleteMeta, "");
    return { done: true };
  }

  if (vars.generateIndexNow) {
    const key = crypto.randomUUID().replaceAll("-", "");
    await set.indexnow(key);
    return { done: true, key };
  }

  if (vars.generateLlms) {
    const siteName = String(await app.settings.identity?.name ?? "").trim() || ctx.req.url.host;
    const siteDesc = String(await app.settings.identity?.description ?? "").trim();
    const urls = [...new Set(await collectSitemapUrls(node, ctx))].slice(0, 25);
    const lines = [`# ${siteName}`];
    if (siteDesc) lines.push("", `> ${siteDesc}`);
    if (urls.length) lines.push("", "## Pages", ...urls.map((u) => `- ${u}`));
    const content = lines.join("\n");
    await set.llms(content);
    invalidateCache(app);
    return { done: true, llms: content };
  }

  if (vars.pingIndexNow) return await notifyIndexNow(app, await collectSitemapUrls(node, ctx));
  if (vars.verifyLive) return await verifyLive(app, ctx.req.url.origin + ctx.req.appUrl);

  if (vars.gscSave && typeof vars.gscSave === "object") {
    const g = vars.gscSave as { account?: string; property?: string; days?: number };
    const gsc = set.gsc;
    if (ctx.userId) await gsc.usrId(ctx.userId);
    if (g.account !== undefined) await gsc.account(String(g.account).trim());
    if (g.property !== undefined) {
      let prop = String(g.property).trim();
      if (prop && !prop.startsWith("sc-domain:") && !/^https?:\/\//i.test(prop)) {
        prop = `sc-domain:${prop.replace(/^www\./i, "").replace(/\/.*$/, "")}`;
      }
      await gsc.property(prop);
    }
    if (g.days !== undefined) await gsc.days(Math.max(1, Math.min(365, Number(g.days) || 28)));
    return { done: true };
  }

  if (vars.gscProperties) {
    const account = typeof vars.gscProperties === "string" && vars.gscProperties ? vars.gscProperties : undefined;
    try { return { done: true, properties: await gscProperties(app, { usrId: ctx.userId, account }) }; }
    catch (e) { throw new ApiError(422, (e as Error).message); }
  }

  if (vars.gscSync) {
    try { return await syncSearchConsole(app); }
    catch (e) { throw new ApiError(422, (e as Error).message); }
  }

  if (vars.bingSave && typeof vars.bingSave === "object") {
    const b = vars.bingSave as { apiKey?: string; siteUrl?: string };
    if (b.apiKey !== undefined) {
      const k = String(b.apiKey).trim();
      if (k) await app.settings.core.keys[BING_KEY_HOST](k);
    }
    if (b.siteUrl !== undefined) await set.bing.siteUrl(String(b.siteUrl).trim());
    return { done: true };
  }

  if (vars.bingSync) {
    try { return await syncBingWebmaster(app); }
    catch (e) { throw new ApiError(422, (e as Error).message); }
  }

  if (vars.bingSubmitSitemap) {
    try { return await bingSubmitSitemap(app, ctx.req.url.origin + ctx.req.appUrl + "sitemap.xml"); }
    catch (e) { throw new ApiError(422, (e as Error).message); }
  }

  return false;
}
