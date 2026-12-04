const dataEl = document.getElementById("qino-data");
const data = dataEl ? JSON.parse(dataEl.textContent || "{}") : {};
const cfg = data.wpAdminBar;
const csrf = data.qino?.csrfToken || "";

const ICONS = {
  dashboard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14"/></svg>',
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6 9 17l-5-5"/></svg>',
  link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M8 16H3v5"/></svg>',
  sliders: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/><circle cx="9" cy="6" r="2" fill="currentColor"/><circle cx="15" cy="12" r="2" fill="currentColor"/><circle cx="11" cy="18" r="2" fill="currentColor"/></svg>',
  comment: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
  user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="8" r="4"/><path d="M4 20a8 8 0 0 1 16 0"/></svg>',
};

if (cfg && !document.getElementById("wp-adminbar")) {
  document.body.classList.add("wp-has-adminbar");
  const bar = document.createElement("nav");
  bar.id = "wp-adminbar";
  if (cfg.editmode) bar.classList.add("-editmode");
  bar.setAttribute("aria-label", "Admin bar");

  const left = document.createElement("div");
  left.className = "-group";

  const makeLink = (icon, text, href) => {
    const a = document.createElement("a");
    a.href = href;
    a.innerHTML = icon;
    a.append(document.createTextNode(text));
    return a;
  };
  const makeBtn = (icon, text, onClick) => {
    const b = document.createElement("button");
    b.type = "button";
    b.innerHTML = icon;
    const span = document.createElement("span");
    span.textContent = text;
    b.append(span);
    b.addEventListener("click", () => onClick(b, span));
    return b;
  };

  const L = cfg.labels || {};
  left.append(makeLink(ICONS.dashboard, cfg.siteName, cfg.backendUrl));

  // "+ New" WordPress dropdown (uses dynamically resolved backend URLs)
  const newWrap = document.createElement("div");
  newWrap.className = "-menu";
  const newTrigger = makeLink(ICONS.plus, L.new || "New", cfg.postsUrl || cfg.backendUrl);
  const drop = document.createElement("div");
  drop.className = "-drop";
  if (cfg.postsUrl) drop.append(makeLink("", L.postPage || "Post / Page", cfg.postsUrl));
  if (cfg.taxUrl) drop.append(makeLink("", L.tax || "Category / Tag", cfg.taxUrl));
  if (cfg.acfUrl) drop.append(makeLink("", L.acf || "Custom Fields", cfg.acfUrl));
  if (cfg.mediaUrl) drop.append(makeLink("", L.media || "Media Library", cfg.mediaUrl));
  newWrap.append(newTrigger, drop);
  left.append(newWrap);

  const editUrl = new URL(location.href);
  editUrl.searchParams.set("cms_editmode", cfg.editmode ? "0" : "1");
  left.append(makeLink(cfg.editmode ? ICONS.check : ICONS.edit, cfg.editmode ? (L.exitEdit || "Exit Edit") : (L.editPage || "Edit Page"), editUrl.href));
  if (cfg.customizerUrl) left.append(makeLink(ICONS.sliders, L.customize || "Customize", cfg.customizerUrl));
  if (cfg.commentsUrl && cfg.pendingComments > 0) {
    const cLink = makeLink(ICONS.comment, "", `${cfg.commentsUrl}?status=pending`);
    const countPill = document.createElement("span");
    countPill.className = "-count";
    countPill.textContent = String(cfg.pendingComments);
    cLink.append(countPill);
    cLink.title = `${cfg.pendingComments} ${L.pending || "pending comment(s)"}`;
    left.append(cLink);
  }
  if (cfg.seoUrl) drop.append(makeLink("", L.seo || "SEO Audit", cfg.seoUrl));

  const badge = document.createElement("span");
  badge.className = "-badge";
  badge.dataset.status = cfg.status;
  badge.textContent = L.status || cfg.status;
  left.append(badge);

  if (cfg.hasWorkflow) {
    const previewLabel = L.preview || "Preview Link";
    left.append(makeBtn(ICONS.link, previewLabel, async (_b, label) => {
      const res = await fetch(`${cfg.appUrl}api/wp.workflow/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
        body: JSON.stringify({ pageId: cfg.pageId, ttlHours: 72 }),
      }).then((r) => r.json()).catch(() => null);
      if (res?.url) {
        const full = new URL(res.url, location.origin).href;
        await navigator.clipboard.writeText(full).catch(() => {});
        label.textContent = L.copied || "Copied";
        setTimeout(() => { label.textContent = previewLabel; }, 1800);
      }
    }));
  }

  if (cfg.hasCache) {
    const purgeLabel = L.purge || "Purge Cache";
    left.append(makeBtn(ICONS.refresh, purgeLabel, async (_b, label) => {
      await fetch(`${cfg.appUrl}api/wp.cache/purge`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
      }).catch(() => {});
      label.textContent = L.purged || "Purged";
      setTimeout(() => { label.textContent = purgeLabel; }, 1500);
    }));
  }

  const right = document.createElement("div");
  right.className = "-group";
  right.append(makeLink(ICONS.user, `${L.howdy || "Howdy"}, ${cfg.username}`, cfg.backendUrl));

  bar.append(left, right);
  document.body.prepend(bar);
}
