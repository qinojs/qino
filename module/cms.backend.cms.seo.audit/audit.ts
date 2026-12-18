import { cms } from "@qino/qino/cms";
import { text } from "@qino/qino/cms.seo";
import { rankingOpportunities, verifyLive } from "@qino/qino/seo";

import type { App } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { RankingOpportunity } from "@qino/qino/seo";

export type Check = { id: string; ok: boolean; severity: "error" | "warn" | "info"; detail: string };

export type PageIssue = {
  id: number;
  url: string;
  title: string;
  issues: { code: string; severity: "error" | "warn" }[];
};

export type AuditReport = {
  score: number;
  pagesChecked: number;
  noindexPages: number;
  checks: Check[];
  pageIssues: PageIssue[];
  opportunities: RankingOpportunity[];
};

/** Runs technical, on-page and ranking quick-win checks across all public searchable CMS pages. */
export async function runSiteAudit(app: App, base: string, lang: string): Promise<AuditReport> {
  const [live, opportunities, titlePrefix, titleSuffix, structuredData, identityName] = await Promise.all([
    verifyLive(app, base),
    rankingOpportunities(app).catch(() => [] as RankingOpportunity[]),
    app.settings.seo.titlePrefix,
    app.settings.seo.titleSuffix,
    app.settings.seo.structuredData,
    app.settings.identity?.name,
  ]);

  const affixLen = String(titlePrefix ?? "").length + String(titleSuffix ?? "").length;
  const blocked = live.blockIndexing || live.robotsBlocked;
  const idOk = structuredData === false || !!String(identityName ?? "").trim();
  const checks: Check[] = [
    { id: "blockIndexing", ok: !blocked, severity: "error", detail: live.blockIndexing ? "Staging mode blocks search engines" : live.robotsBlocked ? "robots.txt blocks all crawlers" : "Indexing allowed" },
    { id: "robots", ok: live.robots.ok, severity: "error", detail: `HTTP ${live.robots.status}` },
    { id: "sitemap", ok: live.sitemap.ok && live.sitemap.urls > 0, severity: "error", detail: `${live.sitemap.urls} URLs` },
    { id: "coreUrl", ok: !!live.coreUrl, severity: "warn", detail: live.coreUrl || "Not set" },
    { id: "verification", ok: live.metaCount > 0 || live.files.length > 0, severity: "warn", detail: `${live.metaCount} meta, ${live.files.length} files` },
    { id: "identity", ok: idOk, severity: "warn", detail: structuredData === false ? "Disabled" : String(identityName ?? "").trim() || "Not set" },
    { id: "indexnow", ok: !!live.indexnow?.ok, severity: "info", detail: live.indexnow ? "Active" : "Not configured" },
    { id: "llms", ok: live.llms.ok, severity: "info", detail: live.llms.ok ? "Active" : "Not configured" },
  ];

  // Collect all public, online, searchable pages (and count public non-searchable pages)
  const pages: { node: Node; url: string; title: string; descr: string; hasShare: boolean }[] = [];
  let noindexPages = 0;
  const walk = async (parent: Node) => {
    for (const page of (await parent.children({ type: "p" })).values()) {
      if (!await page.isPublic() || !await page.isOnline()) continue;
      if (page.vs.searchable) {
        const [rawTitle, fallbackTitle, descr, shareImg, url] = await Promise.all([
          text(page, "_title"),
          page.title(lang),
          text(page, "_description"),
          page.cms.image(page, { use: "share" }),
          page.url(),
        ]);
        pages.push({ node: page, url, title: (rawTitle || fallbackTitle).trim(), descr: descr.trim(), hasShare: !!shareImg });
      } else {
        noindexPages++;
      }
      await walk(page);
    }
  };
  await walk(await cms(app).node(1));

  // Count duplicate titles & descriptions (case-insensitive)
  const titleCounts = new Map<string, number>();
  const descrCounts = new Map<string, number>();
  for (const p of pages) {
    if (p.title) titleCounts.set(p.title.toLowerCase(), (titleCounts.get(p.title.toLowerCase()) ?? 0) + 1);
    if (p.descr) descrCounts.set(p.descr.toLowerCase(), (descrCounts.get(p.descr.toLowerCase()) ?? 0) + 1);
  }

  const pageIssues: PageIssue[] = [];
  for (const p of pages) {
    const issues: PageIssue["issues"] = [];
    if (!p.title) issues.push({ code: "missing_title", severity: "error" });
    else if (p.title.length + affixLen < 10) issues.push({ code: "short_title", severity: "warn" });
    else if (p.title.length + affixLen > 60) issues.push({ code: "long_title", severity: "warn" });

    if (p.title && (titleCounts.get(p.title.toLowerCase()) ?? 0) > 1) {
      issues.push({ code: "duplicate_title", severity: "error" });
    }

    if (!p.descr) issues.push({ code: "missing_description", severity: "warn" });
    else if (p.descr.length < 50) issues.push({ code: "short_description", severity: "warn" });
    else if (p.descr.length > 160) issues.push({ code: "long_description", severity: "warn" });

    if (p.descr && (descrCounts.get(p.descr.toLowerCase()) ?? 0) > 1) {
      issues.push({ code: "duplicate_description", severity: "warn" });
    }

    if (!p.hasShare) issues.push({ code: "missing_share_image", severity: "warn" });

    if (issues.length) {
      pageIssues.push({ id: p.node.id, url: p.url, title: p.title || `#${p.node.id}`, issues });
    }
  }

  // Sort pages with errors first, then by number of findings
  pageIssues.sort((a, b) => {
    const aErr = a.issues.filter((i) => i.severity === "error").length;
    const bErr = b.issues.filter((i) => i.severity === "error").length;
    return bErr - aErr || b.issues.length - a.issues.length;
  });

  // Score calculation: start at 100, deduct for failed technical checks & on-page error/warning ratio
  let score = 100;
  for (const c of checks) {
    if (c.ok) continue;
    if (c.severity === "error") score -= 20;
    else if (c.severity === "warn") score -= 8;
  }
  if (pages.length) {
    const errorPages = pageIssues.filter((p) => p.issues.some((i) => i.severity === "error")).length;
    const warnPages = pageIssues.length - errorPages;
    score -= Math.round((errorPages / pages.length) * 30 + (warnPages / pages.length) * 15);
  }
  score = Math.max(0, Math.min(100, score));

  return { score, pagesChecked: pages.length, noindexPages, checks, pageIssues, opportunities };
}
