// 1. Mobile touch toggle for backend #nav drawer.
const nav = document.getElementById("nav");
if (nav) {
  nav.addEventListener("click", (e) => {
    if (e.target === nav) nav.classList.toggle("wp-nav-open");
  });
  document.addEventListener("click", (e) => {
    if (!nav.contains(e.target)) nav.classList.remove("wp-nav-open");
  });
}

const dataEl = document.getElementById("qino-data");
const cfg = dataEl ? JSON.parse(dataEl.textContent || "{}").wpPalette : null;

if (cfg) {
  let dlg = null;
  const openPalette = () => {
    if (dlg) { dlg.showModal(); return; }
    dlg = document.createElement("dialog");
    dlg.className = "wp-palette-dialog";
    dlg.innerHTML = `<input type="search" placeholder="Jump to page or user… (Esc to close)"><ul></ul>`;
    const input = dlg.querySelector("input");
    const list = dlg.querySelector("ul");

    const load = async (q) => {
      const items = await fetch(`${cfg.searchUrl}?q=${encodeURIComponent(q)}`).then((r) => r.json()).catch(() => []);
      list.innerHTML = "";
      for (const item of items) {
        const li = document.createElement("li");
        const a = document.createElement("a");
        a.href = item.url;
        a.textContent = item.title;
        const tag = document.createElement("small");
        tag.textContent = item.kind;
        a.append(tag);
        li.append(a);
        list.append(li);
      }
    };

    input.addEventListener("input", () => load(input.value));
    dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
    document.body.append(dlg);
    dlg.showModal();
    input.focus();
    load("");
  };

  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      openPalette();
    }
  });

  // 2. Inject "Visit Site" & "Quick Jump (Ctrl+K)" into #toolbar.
  const toolbar = document.getElementById("toolbar");
  if (toolbar && !toolbar.querySelector(".wp-header-tools")) {
    const tools = document.createElement("div");
    tools.className = "wp-header-tools";

    const visit = document.createElement("a");
    visit.href = cfg.siteUrl || "/";
    visit.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg><span>Visit Site</span>`;

    const searchBtn = document.createElement("button");
    searchBtn.type = "button";
    searchBtn.className = "u2-unstyle";
    searchBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg><span>Quick Jump</span> <kbd>Ctrl+K</kbd>`;
    searchBtn.addEventListener("click", openPalette);

    tools.append(visit, searchBtn);
    const rightSlot = toolbar.lastElementChild;
    if (rightSlot) toolbar.insertBefore(tools, rightSlot);
    else toolbar.append(tools);
  }

  // 3. On the Backend Dashboard, prepend a WordPress-style "At a Glance" card inside #content.
  if (cfg.glanceUrl) {
    fetch(cfg.glanceUrl).then((r) => r.json()).then((res) => {
      const container = document.querySelector("#content .u2-flex, #content");
      if (!container || !res?.stats?.length) return;
      const card = document.createElement("div");
      card.className = "u2-card";
      card.style.flex = "1 1 100%";

      const head = document.createElement("div");
      head.className = "-head";
      head.textContent = "At a Glance";

      const body = document.createElement("div");
      const grid = document.createElement("div");
      grid.className = "wp-glance-grid";
      for (const s of res.stats) {
        const a = document.createElement("a");
        a.className = "wp-glance-stat";
        a.href = s.url;
        const num = document.createElement("strong");
        num.textContent = String(s.count);
        const lbl = document.createElement("small");
        lbl.textContent = s.note ? `${s.label} (${s.note})` : s.label;
        a.append(num, lbl);
        grid.append(a);
      }

      const actions = document.createElement("div");
      actions.className = "wp-form-actions";
      actions.style.marginTop = "0.85rem";
      for (const sc of res.shortcuts || []) {
        const a = document.createElement("a");
        a.href = sc.url;
        a.className = "wp-pill";
        a.textContent = sc.label;
        actions.append(a);
      }

      body.append(grid, actions);
      card.append(head, body);
      container.prepend(card);
    }).catch(() => {});
  }
}
