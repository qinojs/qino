import { cmsCtx } from "@qino/qino/cms";

import type { App } from "@qino/qino";

export const PRESETS: Record<string, { label: string; primary: string; accent: string; bg: string; fg: string; font: string; radius: string; width: string }> = {
  none: { label: "Layout Default", primary: "", accent: "", bg: "", fg: "", font: "", radius: "", width: "" },
  editorial: { label: "Classic Editorial", primary: "#1e3a5f", accent: "#c05621", bg: "#faf9f6", fg: "#1f2933", font: "Georgia, serif", radius: "0.25rem", width: "68rem" },
  modern: { label: "Modern Minimal", primary: "#111827", accent: "#2563eb", bg: "#ffffff", fg: "#111827", font: "system-ui, -apple-system, sans-serif", radius: "0.5rem", width: "74rem" },
  dark: { label: "Dark Studio", primary: "#60a5fa", accent: "#f59e0b", bg: "#0f172a", fg: "#f1f5f9", font: "system-ui, sans-serif", radius: "0.5rem", width: "72rem" },
  warm: { label: "Warm Magazine", primary: "#7c2d12", accent: "#d97706", bg: "#fffbeb", fg: "#292524", font: "ui-serif, Georgia, serif", radius: "0.75rem", width: "66rem" },
};

export const settingsSchema = {
  properties: {
    preset: { type: "string", enum: Object.keys(PRESETS), default: "none", description: "1-click visual style preset applied across all layouts." },
    primary: { type: "string", default: "", description: "Primary brand color (CSS color, overrides preset)." },
    accent: { type: "string", default: "", description: "Accent color (CSS color, overrides preset)." },
    bg: { type: "string", default: "", description: "Page background color." },
    fg: { type: "string", default: "", description: "Default text color." },
    font: { type: "string", default: "", description: "Base font-family stack." },
    radius: { type: "string", default: "", description: "Border radius (e.g. 0.5rem)." },
    width: { type: "string", default: "", description: "Content max width (e.g. 72rem)." },
  },
};

const safeCss = (v: unknown) => String(v ?? "").replace(/[;{}<>]/g, "").trim();

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  app.on("html-ready", async ({ ctx }) => {
    const { mainNode, editmode } = cmsCtx(ctx);
    if (!mainNode || mainNode.vs.module === "cms.layout.backend") return; // cms pages only, not e.g. /authorize
    const set = app.settings["wp.customizer"];
    const [preset, primary, accent, bg, fg, font, radius, width] = await Promise.all([
      set.preset, set.primary, set.accent, set.bg, set.fg, set.font, set.radius, set.width,
    ]);
    const presetKey = String(preset || "none");
    const base = PRESETS[presetKey] ?? PRESETS.none;

    const t = {
      primary: safeCss(primary) || base.primary,
      accent: safeCss(accent) || base.accent,
      bg: safeCss(bg) || base.bg,
      fg: safeCss(fg) || base.fg,
      font: safeCss(font) || base.font,
      radius: safeCss(radius) || base.radius,
      width: safeCss(width) || base.width,
    };

    const vars: string[] = [];
    if (t.primary) vars.push(`--wp-primary:${t.primary}`, `--color:${t.primary}`);
    if (t.accent) vars.push(`--wp-accent:${t.accent}`, `--accent:${t.accent}`);
    if (t.bg) vars.push(`--wp-bg:${t.bg}`, `--color-bg:${t.bg}`);
    if (t.fg) vars.push(`--wp-fg:${t.fg}`, `--color-text:${t.fg}`);
    if (t.font) vars.push(`--wp-font:${t.font}`, `--font-1:${t.font}`);
    if (t.radius) vars.push(`--wp-radius:${t.radius}`, `--radius:${t.radius}`);
    if (t.width) vars.push(`--wp-width:${t.width}`, `--width:${t.width}`, `--u2-width:${t.width}`);
    if (!vars.length) return;

    const scheme = presetKey === "dark" ? "color-scheme:dark;" : "";
    const rules = [`html,:root{${scheme}${vars.join(";")}}`];
    if (t.bg || t.fg || t.font) {
      rules.push(`body{${t.bg ? `background:${t.bg};` : ""}${t.fg ? `color:${t.fg};` : ""}${t.font ? `font-family:${t.font};` : ""}}`);
    }
    if (t.primary && !editmode) rules.push(`a{color:${t.primary}}`);
    ctx.res.html.inlineStyles.add(rules.join("\n"));
  }, { signal });
}
