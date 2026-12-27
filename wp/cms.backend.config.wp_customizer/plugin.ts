import { html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";

import { PRESETS } from "../wp.customizer/plugin.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;
const KEYS = ["primary", "accent", "bg", "fg", "font", "radius", "width"] as const;
const HEX = /^#[0-9a-f]{6}$/i;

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
  let saved = false;

  const syncBrand = async (p: string, a: string, b: string) => {
    const brand = app.settings.identity.brand;
    await Promise.all([brand.primaryColor(p), brand.accentColor(a), brand.backgroundColor(b)]).catch(() => {});
  };

  if (typeof vars.apply_preset === "string" && PRESETS[vars.apply_preset]) {
    const chosen = PRESETS[vars.apply_preset];
    await Promise.all([set.preset(vars.apply_preset), ...KEYS.map((k) => set[k]("")), syncBrand(chosen.primary, chosen.accent, chosen.bg)]);
    saved = true;
  } else if (vars.save_customizer) {
    const presetKey = String(vars.preset ?? "none");
    const chosen = PRESETS[presetKey] ?? PRESETS.none;
    await Promise.all([
      set.preset(presetKey),
      ...KEYS.map((k) => set[k](String(vars[k] ?? ""))),
      syncBrand(String(vars.primary || chosen.primary), String(vars.accent || chosen.accent), String(vars.bg || chosen.bg)),
    ]);
    saved = true;
  } else if (vars.reset_customizer) {
    await Promise.all([set.preset("none"), ...KEYS.map((k) => set[k]("")), syncBrand("", "", "")]);
    saved = true;
  }

  const [preset, primary, accent, bg, fg, font, radius, width] = await Promise.all([set.preset, ...KEYS.map((k) => set[k])]);
  const activePreset = String(preset || "none");
  const base = PRESETS[activePreset] ?? PRESETS.none;
  const cm = node.cms;
  const showcase = await cm.nodeByPath(["wp-showcase"]) ?? await cm.nodeByPath(["home"]);
  const previewUrl = showcase ? await showcase.url() : `${ctx.req.appUrl}${ctx.lang}/`;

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

  // Enter in a field presses the first button of the form: the hidden one, not a preset
  return html.async`<div class="u2-flex wp-split">
    <div class="u2-card -side">
      <div class=-head>${t`Site Customizer`}</div>
      ${saved ? html.async`<u2-alert open variant=success>${t`Theme updated and synced to site identity.`}</u2-alert>` : ""}
      <form method=post class=wp-form>${cm.formFields(node)}
        <input type=hidden name=preset value="${activePreset}">
        <button name=save_customizer value=1 hidden></button>
        <div class=wp-field>
          <span>${t`Style Presets (1-click)`}</span>
          <div class=u2-grid style="--u2-Items-width:9.5rem; --u2-Gap:.5rem">${presetCards}</div>
        </div>
        ${colorField(t`Primary color`, "primary", primary, base.primary, "#2271b1")}
        ${colorField(t`Accent color`, "accent", accent, base.accent, "#d97706")}
        ${colorField(t`Background`, "bg", bg, base.bg, "#ffffff")}
        ${colorField(t`Text color`, "fg", fg, base.fg, "#111827")}
        <label>${t`Font family`} <input name=font value="${font}" placeholder="${base.font || "system-ui, sans-serif"}"></label>
        <label>${t`Border radius`} <input name=radius value="${radius}" placeholder="${base.radius || "0.5rem"}"></label>
        <label>${t`Max width`} <input name=width value="${width}" placeholder="${base.width || "72rem"}"></label>
        <div class=u2-flex style="--u2-Gap:.5rem; align-items:center">
          <button name=save_customizer value=1>${t`Publish Changes`}</button>
          <button name=reset_customizer value=1>${t`Reset`}</button>
        </div>
      </form>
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
