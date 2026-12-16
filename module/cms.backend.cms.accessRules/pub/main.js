import { api } from "@qino/pub/api.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

// deny (0) only exists on the standard column (module off); caps/overrides cycle 1..max
const nextCap = (v) => (v === "1" ? "2" : v === "2" ? "3" : "1");                    // grp cap: 1→2→3→1
const nextStd = (v, max) => (v === "" ? "0" : Number(v) + 1 > max ? "" : String(Number(v) + 1)); // standard: ""→0→1..max→""
const nextUpTo = (v, max) => (v === "" ? "1" : Number(v) + 1 > max ? "" : String(Number(v) + 1)); // override: ""→1..max→""

initNode("backend.cms.accessRules", (el) => {
  const nid = Number(cms.el.nid(el));
  const post = (vars) => api.cms.node(nid).html.post({ vars });
  const labels = JSON.parse(el.dataset.labels || "{}");
  const setCell = (cell, v) => {
    const own = cell.dataset.own; // the module's own level, in force without a standard
    cell.setAttribute("v", v);
    cell.textContent = v === "" && own ? `(${labels[own]})` : labels[v] ?? "–";
  };
  const rowMax = (el) => Number(el.closest("tr").dataset.max); // above the module's own level only for superusers
  const grpCap = (grp) => Number(el.querySelector(`td.-cell[data-kind=cap][data-grp="${grp}"]`)?.getAttribute("v")) || 3;

  // override cells show the effective value: raw DB value clamped by the group's CAP
  const reclampColumn = (grp, cap) => {
    el.querySelectorAll(`td.-cell[data-kind=override][data-grp="${grp}"]`).forEach((c) => {
      const raw = c.dataset.raw ?? "";
      setCell(c, raw === "" ? "" : String(Math.min(Number(raw), cap)));
    });
  };

  el.addEventListener("click", async (e) => {
    const cell = e.target.closest(".cmsAccessRules td.-cell");
    if (!cell) return;
    const kind = cell.dataset.kind, cur = cell.getAttribute("v") ?? "";
    const next = kind === "cap" ? nextCap(cur)
      : kind === "override" ? nextUpTo(cur, Math.min(grpCap(cell.dataset.grp), rowMax(cell))) // can't exceed the group's cap
      : nextStd(cur, rowMax(cell));
    const vars = { access: next };
    if (kind === "cap") { vars.set_cap = 1; vars.grp = cell.dataset.grp; }
    else if (kind === "standard") { vars.set_standard = 1; vars.module = cell.dataset.module; }
    else { vars.set_override = 1; vars.module = cell.dataset.module; vars.grp = cell.dataset.grp; }
    await post(vars);
    if (kind === "override") cell.dataset.raw = next;
    setCell(cell, next);
    if (kind === "cap") reclampColumn(cell.dataset.grp, Number(next));
  });

  el.querySelector("[data-search]")?.addEventListener("input", (e) => {
    const q = e.target.value.toLowerCase();
    el.querySelectorAll("tbody tr[data-name]").forEach((tr) =>
      tr.style.display = tr.dataset.name.toLowerCase().includes(q) ? "" : "none");
  });

  el.querySelector("[data-check-all]")?.addEventListener("change", (e) => {
    el.querySelectorAll("tbody tr[data-name]").forEach((tr) => {
      if (tr.style.display !== "none") tr.querySelector("[data-check]").checked = e.target.checked;
    });
  });

  // deny is a standard-only value → disable it when a group column is targeted
  el.querySelector("[data-bulk-col]")?.addEventListener("change", (e) => {
    const bulk = el.querySelector("[data-bulk]");
    const deny = bulk.querySelector("option[value='0']");
    deny.disabled = e.target.value !== "standard";
    if (deny.disabled && bulk.value === "0") bulk.value = "";
  });

  // bulk: set the chosen column (standard ceiling or a group override) for all checked modules
  el.querySelector("[data-bulk-apply]")?.addEventListener("click", async () => {
    const col = el.querySelector("[data-bulk-col]").value;
    let v = el.querySelector("[data-bulk]").value;
    const rows = [...el.querySelectorAll("tbody tr[data-name]")].filter((tr) => tr.querySelector("[data-check]").checked);
    if (!rows.length) return;
    const upTo = (tr) => v === "" ? "" : String(Math.min(Number(v), rowMax(tr))); // as the server does
    const modules = rows.map((tr) => tr.dataset.name).join(",");
    if (col === "standard") {
      await post({ bulk_standard: 1, modules, access: v });
      rows.forEach((tr) => setCell(tr.querySelector("td[data-kind=standard]"), upTo(tr)));
    } else {
      if (v !== "") v = String(Math.min(Number(v), grpCap(col))); // can't exceed the group's cap
      await post({ bulk_override: 1, modules, grp: col, access: v });
      rows.forEach((tr) => {
        const c = tr.querySelector(`td[data-kind=override][data-grp="${col}"]`);
        c.dataset.raw = upTo(tr);
        setCell(c, upTo(tr));
      });
    }
    rows.forEach((tr) => tr.querySelector("[data-check]").checked = false);
    el.querySelector("[data-check-all]").checked = false;
  });

  el.querySelector(".-add-group")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    await post({ add_group: 1, grp: f.grp.value, new_group: f.new_group?.value ?? "", cap: f.cap.value });
    location.reload();
  });
});
