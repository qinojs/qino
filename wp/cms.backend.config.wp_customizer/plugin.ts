import { html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { cms as cmsOf } from "@qino/qino/cms";

import { PRESETS } from "../wp.customizer/plugin.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Customizer", de: "Customizer" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { t } = node.app;
  const set = node.app.settings["wp.customizer"];
  let saved = false;

  const syncIdentityBrand = async (p: string, a: string, b: string) => {
    const brand = node.app.settings.identity?.brand;
    if (!brand) return;
    await Promise.all([
      brand.primaryColor(p),
      brand.accentColor(a),
      brand.backgroundColor(b),
    ]).catch(() => {});
  };

  if (vars.apply_preset && typeof vars.apply_preset === "string" && PRESETS[vars.apply_preset]) {
    await set.preset(vars.apply_preset);
    for (const k of ["primary", "accent", "bg", "fg", "font", "radius", "width"]) await set[k]("");
    const chosen = PRESETS[vars.apply_preset];
    await syncIdentityBrand(chosen.primary, chosen.accent, chosen.bg);
    saved = true;
  }
  if (vars.save_customizer) {
    const presetKey = String(vars.preset ?? "none");
    const chosen = PRESETS[presetKey] ?? PRESETS.none;
    const pVal = String(vars.primary ?? "");
    const aVal = String(vars.accent ?? "");
    const bVal = String(vars.bg ?? "");
    await set.preset(presetKey);
    await set.primary(pVal);
    await set.accent(aVal);
    await set.bg(bVal);
    await set.fg(String(vars.fg ?? ""));
    await set.font(String(vars.font ?? ""));
    await set.radius(String(vars.radius ?? ""));
    await set.width(String(vars.width ?? ""));
    await syncIdentityBrand(pVal || chosen.primary, aVal || chosen.accent, bVal || chosen.bg);
    saved = true;
  }
  if (vars.reset_customizer) {
    await set.preset("none");
    for (const k of ["primary", "accent", "bg", "fg", "font", "radius", "width"]) await set[k]("");
    await syncIdentityBrand("", "", "");
    saved = true;
  }

  const [preset, primary, accent, bg, fg, font, radius, width] = await Promise.all([
    set.preset,
    set.primary,
    set.accent,
    set.bg,
    set.fg,
    set.font,
    set.radius,
    set.width,
  ]);

  const activePreset = String(preset || "none");
  const base = PRESETS[activePreset] ?? PRESETS.none;
  const cm = cmsOf(node.app);
  const showcase = await cm.nodeByPath(["wp-showcase"]) ?? await cm.nodeByPath(["home"]);
  const previewUrl = showcase ? await showcase.url() : `${ctx.req.appUrl}${ctx.lang}/`;

  const presetCards = Object.entries(PRESETS).map(([key, p]) => html`<button name=apply_preset value="${key}" class="u2-unstyle wp-preset-card${activePreset === key ? " -active" : ""}">
    <strong>${p.label}</strong>
    <span class=wp-preset-swatches>
      <span style="background:${p.bg || "#ffffff"}"></span>
      <span style="background:${p.fg || "#111827"}"></span>
      <span style="background:${p.primary || "#2271b1"}"></span>
      <span style="background:${p.accent || "#d97706"}"></span>
    </span>
  </button>`);

  const colorField = (label: string, field: string, val: unknown, fallback: string) => {
    const cur = String(val || "");
    const pickerVal = /^#[0-9a-f]{6}$/i.test(cur) ? cur : (/^#[0-9a-f]{6}$/i.test(fallback) ? fallback : "#2271b1");
    return html`<div class=wp-field>
      <span>${label}</span>
      <div class=wp-color-row>
        <input type=color value="${pickerVal}" oninput="this.nextElementSibling.value=this.value">
        <input name="${field}" value="${cur}" placeholder="${fallback || "default"}">
      </div>
    </div>`;
  };

  return html.async`<div class=wp-split>
    <div class="u2-card -side">
      <div class=-head>${t`Site Customizer`}</div>
      ${saved ? html.async`<u2-alert open variant=success>${t`Theme updated and synced to site identity.`}</u2-alert>` : ""}
      <form method=post class=wp-form>${node.cms.formFields(node)}
        <input type=hidden name=preset value="${activePreset}">
        <div class=wp-field>
          <span>${t`Style Presets (1-click)`}</span>
          <div class=wp-preset-grid>${presetCards}</div>
        </div>
        ${colorField("Primary color", "primary", primary, base.primary)}
        ${colorField("Accent color", "accent", accent, base.accent)}
        ${colorField("Background", "bg", bg, base.bg)}
        ${colorField("Text color", "fg", fg, base.fg)}
        <label>${t`Font family`} <input name=font value="${font ?? ""}" placeholder="${base.font || "system-ui, sans-serif"}"></label>
        <label>${t`Border radius`} <input name=radius value="${radius ?? ""}" placeholder="${base.radius || "0.5rem"}"></label>
        <label>${t`Max width`} <input name=width value="${width ?? ""}" placeholder="${base.width || "72rem"}"></label>
        <div class=wp-form-actions>
          <button name=save_customizer value=1>${t`Publish Changes`}</button>
          <button name=reset_customizer value=1>${t`Reset`}</button>
        </div>
      </form>
    </div>

    <div class="u2-card -main">
      <div class=-head style="display:flex;justify-content:space-between;align-items:center">
        <span>${t`Live Preview`}</span>
        <span class=wp-form-actions>
          <button type=button onclick="document.getElementById('wp-customizer-frame').style.width='100%'">Desktop</button>
          <button type=button onclick="document.getElementById('wp-customizer-frame').style.width='768px'">Tablet</button>
          <button type=button onclick="document.getElementById('wp-customizer-frame').style.width='390px'">Mobile</button>
          <a href="${previewUrl}" target=_blank style="color:inherit;font-size:.85em">Open ↗</a>
        </span>
      </div>
      <iframe id=wp-customizer-frame class=wp-preview-frame src="${previewUrl}"></iframe>
    </div>
  </div>`;
}

export const cms = { node: { render } };
