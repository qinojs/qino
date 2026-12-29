import { errMsg, html } from "@qino/qino";
import { WRITE } from "@qino/qino/cms";
import { backend } from "@qino/qino/cms.backend";

import { applyDesign, extractDesignFromJson, fetchDesignFromUrl } from "../cms.layout.wp.1/detect.ts";
import { PRESETS } from "../wp.customizer/plugin.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;
const KEYS = ["primary", "accent", "bg", "fg", "font", "radius", "width"] as const;
const HEX = /^#[0-9a-f]{6}$/i;
const LAYOUT_MOD = "cms.layout.wp.1";
const CONTAINERS = new Set(["normal", "narrow", "full"]);
const SIDEBARS = new Set(["none", "left", "right"]);
const FOOT_COLS = new Set(["", "1", "2", "3", "4"]);

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Customizer", de: "Customizer" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { app } = node;
  const t = app.t.in(name);
  const set = app.settings["wp.customizer"];
  const ident = app.settings.identity;
  const cm = node.cms;
  let notice = "";
  let error = "";

  // Optional layoutPage of cms.layout.wp.1 when installed and writable by the current user
  const wpLayout = app.modules.linked(LAYOUT_MOD) ? await cm.layoutPage(LAYOUT_MOD) : undefined;
  const canEditLayout = wpLayout ? await wpLayout.access(ctx.user) >= WRITE : false;

  const syncBrand = async (p: string, a: string, b: string) => {
    const brand = ident.brand;
    await Promise.all([brand.primaryColor(p), brand.accentColor(a), brand.backgroundColor(b)]).catch(() => {});
  };

  if (typeof vars.apply_preset === "string" && PRESETS[vars.apply_preset]) {
    const chosen = PRESETS[vars.apply_preset];
    await Promise.all([set.preset(vars.apply_preset), ...KEYS.map((k) => set[k]("")), syncBrand(chosen.primary, chosen.accent, chosen.bg)]);
    notice = await t`Theme updated and synced to site identity.`;
  } else if (vars.save_customizer) {
    const presetKey = String(vars.preset ?? "none");
    const chosen = PRESETS[presetKey] ?? PRESETS.none;
    const ops: unknown[] = [
      set.preset(presetKey),
      ...KEYS.map((k) => set[k](String(vars[k] ?? ""))),
      syncBrand(String(vars.primary || chosen.primary), String(vars.accent || chosen.accent), String(vars.bg || chosen.bg)),
    ];
    if (typeof vars.site_name === "string") ops.push(Promise.resolve(ident.name(vars.site_name.trim())).catch(() => {}));
    if (typeof vars.site_tagline === "string") ops.push(Promise.resolve(ident.description(vars.site_tagline.trim())).catch(() => {}));
    if (wpLayout && canEditLayout) {
      const container = String(vars.wp_container ?? "");
      const sidebar = String(vars.wp_sidebar ?? "");
      const footCols = String(vars.wp_foot_cols ?? "");
      if (CONTAINERS.has(container)) ops.push(wpLayout.settings.container(container));
      if (SIDEBARS.has(sidebar)) ops.push(wpLayout.settings.sidebar(sidebar));
      if (FOOT_COLS.has(footCols)) ops.push(wpLayout.settings.footerColumns(footCols));
      ops.push(wpLayout.settings.stickyHeader(!!vars.wp_sticky_header));
      ops.push(wpLayout.settings.showTagline(!!vars.wp_show_tagline));
    }
    await Promise.all(ops);
    notice = await t`Theme updated and synced to site identity.`;
  } else if (vars.reset_customizer) {
    const ops: unknown[] = [set.preset("none"), ...KEYS.map((k) => set[k]("")), syncBrand("", "", "")];
    if (wpLayout && canEditLayout) {
      ops.push(
        wpLayout.settings.container("normal"),
        wpLayout.settings.sidebar("none"),
        wpLayout.settings.stickyHeader(false),
        wpLayout.settings.showTagline(false),
        wpLayout.settings.footerColumns(""),
      );
    }
    await Promise.all(ops);
    notice = await t`Theme updated and synced to site identity.`;
  } else if (vars.import_design) {
    try {
      const json = String(vars.design_json ?? "").trim();
      const siteUrl = String(vars.design_url ?? "").trim();
      if (!json && !siteUrl) throw new Error(await t`Provide a site URL or Customizer JSON.`);
      const detected = json ? extractDesignFromJson(json) : await fetchDesignFromUrl(siteUrl);
      if (!canEditLayout) {
        delete detected.container;
        delete detected.sidebar;
      }
      const applied = await applyDesign(app, detected, { importLogo: !!vars.import_logo && !json });
      notice = applied.length
        ? await t`Imported design settings: ${applied.join(", ")}.`
        : await t`No supported design settings found.`;
    } catch (e) {
      error = errMsg(e);
    }
  }

  const [preset, primary, accent, bg, fg, font, radius, width, siteName, siteTagline] = await Promise.all([
    set.preset, ...KEYS.map((k) => set[k]), ident.name, ident.description,
  ]);
  const activePreset = String(preset || "none");
  const base = PRESETS[activePreset] ?? PRESETS.none;
  const showcase = await cm.nodeByPath(["wp-showcase"]) ?? await cm.nodeByPath(["home"]);
  const previewUrl = showcase ? await showcase.url() : `${ctx.req.appUrl}${ctx.lang}/`;

  const layoutContainer = String(wpLayout?.settings.container() || "normal");
  const layoutSidebar = String(wpLayout?.settings.sidebar() || "none");
  const layoutSticky = !!wpLayout?.settings.stickyHeader();
  const layoutTagline = !!wpLayout?.settings.showTagline();
  const layoutFootCols = String(wpLayout?.settings.footerColumns() || "");

  const presetCards = Object.entries(PRESETS).map(([key, p]) => html`<button name=apply_preset value="${key}" class="u2-unstyle wp-preset-card${activePreset === key ? " -active" : ""}">
    <strong>${p.label}</strong>
    <span class="wp-preset-swatches u2-flex" style="--u2-Gap:.25rem">
      <span style="background:${p.bg || "#ffffff"}"></span>
      <span style="background:${p.fg || "#111827"}"></span>
      <span style="background:${p.primary || "#2271b1"}"></span>
      <span style="background:${p.accent || "#d97706"}"></span>
    </span>
  </button>`);

  const colorField = (label: Promise<string>, field: string, val: unknown, fallback: string, swatch: string) => {
    const cur = String(val || "");
    const picker = HEX.test(cur) ? cur : HEX.test(fallback) ? fallback : swatch;
    return html.async`<div class=wp-field>
      <span>${label}</span>
      <div class="wp-color-row u2-flex" style="--u2-Gap:.4rem; align-items:center">
        <input type=color value="${picker}">
        <input name="${field}" value="${cur}" placeholder="${fallback || "default"}">
      </div>
    </div>`;
  };

  // Familiar WordPress/Astra order: Site Identity -> Header -> Colors -> Typography -> Container -> Sidebar -> Footer
  return html.async`<div class="u2-flex wp-split">
    <div class="u2-card -side">
      <div class=-head>${t`Site Customizer`}</div>
      ${notice ? html`<u2-alert open variant=success>${notice}</u2-alert>` : ""}
      ${error ? html`<u2-alert open variant=error>${error}</u2-alert>` : ""}
      <form method=post class=wp-form>${cm.formFields(node)}
        <input type=hidden name=preset value="${activePreset}">
        <button name=save_customizer value=1 hidden></button>

        <details open>
          <summary>${t`Site Identity`}</summary>
          <label>${t`Site title`} <input name=site_name value="${siteName ?? ""}" maxlength=191></label>
          <label>${t`Tagline`} <input name=site_tagline value="${siteTagline ?? ""}" maxlength=191></label>
        </details>

        ${canEditLayout ? html.async`<details>
          <summary>${t`Header`}</summary>
          <label style="display:flex;gap:.4rem;align-items:center"><input type=checkbox name=wp_sticky_header value=1${layoutSticky ? " checked" : ""}> ${t`Sticky header`}</label>
          <label style="display:flex;gap:.4rem;align-items:center"><input type=checkbox name=wp_show_tagline value=1${layoutTagline ? " checked" : ""}> ${t`Show tagline`}</label>
        </details>` : ""}

        <details open>
          <summary>${t`Colors`}</summary>
          <div class=wp-field>
            <span>${t`Style Presets (1-click)`}</span>
            <div class=u2-grid style="--u2-Items-width:9.5rem; --u2-Gap:.5rem">${presetCards}</div>
          </div>
          ${colorField(t`Primary color`, "primary", primary, base.primary, "#2271b1")}
          ${colorField(t`Accent color`, "accent", accent, base.accent, "#d97706")}
          ${colorField(t`Background`, "bg", bg, base.bg, "#ffffff")}
          ${colorField(t`Text color`, "fg", fg, base.fg, "#111827")}
        </details>

        <details>
          <summary>${t`Typography`}</summary>
          <label>${t`Font family`}
            <input name=font value="${font}" list=wp-local-fonts placeholder="${base.font || "system-ui, sans-serif"}">
          </label>
          <datalist id=wp-local-fonts>
            <option value="system-ui, -apple-system, sans-serif">
            <option value="Georgia, Cambria, serif">
            <option value="ui-serif, Georgia, serif">
            <option value="ui-monospace, SFMono-Regular, monospace">
          </datalist>
        </details>

        <details>
          <summary>${t`Container`}</summary>
          ${canEditLayout ? html.async`<label>${t`Container layout`}
            <select name=wp_container>
              <option value=normal${layoutContainer === "normal" ? " selected" : ""}>${t`Normal`}</option>
              <option value=narrow${layoutContainer === "narrow" ? " selected" : ""}>${t`Narrow`}</option>
              <option value=full${layoutContainer === "full" ? " selected" : ""}>${t`Full width`}</option>
            </select>
          </label>` : ""}
          <label>${t`Max width`} <input name=width value="${width}" placeholder="${base.width || "75rem"}"></label>
          <label>${t`Border radius`} <input name=radius value="${radius}" placeholder="${base.radius || "0.3rem"}"></label>
        </details>

        ${canEditLayout ? html.async`<details>
          <summary>${t`Sidebar`}</summary>
          <label>${t`Default sidebar`}
            <select name=wp_sidebar>
              <option value=none${layoutSidebar === "none" ? " selected" : ""}>${t`No sidebar`}</option>
              <option value=left${layoutSidebar === "left" ? " selected" : ""}>${t`Left sidebar`}</option>
              <option value=right${layoutSidebar === "right" ? " selected" : ""}>${t`Right sidebar`}</option>
            </select>
          </label>
        </details>

        <details>
          <summary>${t`Footer`}</summary>
          <label>${t`Footer columns`}
            <select name=wp_foot_cols>
              <option value=""${layoutFootCols === "" ? " selected" : ""}>${t`Auto`}</option>
              <option value=1${layoutFootCols === "1" ? " selected" : ""}>1</option>
              <option value=2${layoutFootCols === "2" ? " selected" : ""}>2</option>
              <option value=3${layoutFootCols === "3" ? " selected" : ""}>3</option>
              <option value=4${layoutFootCols === "4" ? " selected" : ""}>4</option>
            </select>
          </label>
          <p><small>${t`Footer columns and bottom bar are edited directly on the page in edit mode.`}</small></p>
        </details>` : ""}

        <div class=u2-flex style="--u2-Gap:.5rem; align-items:center">
          <button name=save_customizer value=1>${t`Publish Changes`}</button>
          <button name=reset_customizer value=1>${t`Reset`}</button>
        </div>
      </form>

      <details style="margin-top:1rem">
        <summary>${t`Import from old WordPress site`}</summary>
        <form method=post class=wp-form>${cm.formFields(node)}
          <label>${t`Old site URL`} <input type=url name=design_url placeholder="https://example.org/"></label>
          <label style="display:flex;gap:.4rem;align-items:center"><input type=checkbox name=import_logo value=1> ${t`Also import detected logo`}</label>
          <label>${t`Or Customizer JSON / theme.json`} <input type=file accept=".json,application/json" data-design-file></label>
          <textarea name=design_json rows=3 placeholder='{"customizer-settings": ...}'></textarea>
          <div><button name=import_design value=1>${t`Import Design`}</button></div>
        </form>
      </details>
    </div>

    <div class="u2-card -main">
      <div class=-head style="display:flex">
        <span>${t`Live Preview`}</span>
        <span class=u2-flex style="--u2-Gap:.5rem; align-items:center">
          <button type=button data-preview-width=100%>Desktop</button>
          <button type=button data-preview-width=48rem>Tablet</button>
          <button type=button data-preview-width=24.5rem>Mobile</button>
          <a href="${previewUrl}" target=_blank style="color:inherit;font-size:.85em">Open ↗</a>
        </span>
      </div>
      <iframe id=wp-customizer-frame class=wp-preview-frame title="${t`Live Preview`}" src="${previewUrl}"></iframe>
    </div>
  </div>`;
}

export const cms = { node: { access: 1, render, js: ["pub/main.js"] } };
