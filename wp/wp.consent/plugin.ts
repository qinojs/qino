import { Access, ApiError, hee, s, unixTime } from "@qino/qino";
import { cmsCtx } from "@qino/qino/cms";

import type { ApiTree, App } from "@qino/qino";

export { default as dbSchema } from "./dbschema.json" with { type: "json" };

export const settingsSchema = {
  properties: {
    enabled: { type: "boolean", default: true, description: "Show the cookie consent banner (<u2-cookiebanner>) on public pages that hold content waiting for consent." },
    version: { type: "string", default: "1", description: "Consent version; bumping re-prompts visitors." },
    message: { type: "string", default: "We use cookies and external embeds only with your consent.", description: "Short explanation shown in the banner." },
    privacyUrl: { type: "string", default: "", description: "Optional link to the privacy policy page." },
    logConsent: { type: "boolean", default: false, description: "Store anonymous consent choices in wp_consent_log." },
  },
};

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  app.on("html-ready", async ({ ctx }) => {
    const c = cmsCtx(ctx);
    if (ctx.res.status >= 400 || c.editmode || c.mainNode?.vs.module === "cms.layout.backend") return;
    // only where something waits for consent (<script type="text/plain" data-wp-consent>): a page without asks nothing
    if (!/\sdata-wp-consent[\s=>]/.test(ctx.res.html.head + ctx.res.html.content)) return;
    const set = app.settings["wp.consent"];
    if (!await set.enabled) return;

    const [version, message, privacyUrl, logConsent] = await Promise.all([
      set.version,
      set.message,
      set.privacyUrl,
      set.logConsent,
    ]);

    // Reuse u2's native <u2-cookiebanner> web component for clean bottom-bar UX.
    const privacyLink = /^(https?:|\/|[^:]+$)/i.test(String(privacyUrl ?? "")) ? ` <a href="${hee(privacyUrl)}">Privacy policy</a>` : "";
    ctx.res.html.content += `\n<u2-cookiebanner>${hee(message)}${privacyLink}</u2-cookiebanner>\n`;

    ctx.res.html.jsData.wpConsent = {
      version: String(version || "1"),
      logUrl: logConsent ? `${ctx.req.appUrl}api/wp.consent/record` : "",
    };
    ctx.res.html.scripts.add(ctx.req.moduleUrl + "wp.consent/pub/consent.js");
  }, { signal });
}

export const api: ApiTree = {
  record: {
    post: {
      description: "Record anonymous cookie consent choices",
      access: Access.PUBLIC,
      input: s.object({
        version: s.string(),
        choices: s.record(s.boolean()),
      }),
      execute: async ({ version, choices }: { version: string; choices: Record<string, boolean> }, ctx) => {
        if (!await ctx.app.settings["wp.consent"].logConsent) return { ok: true };
        const json = JSON.stringify(choices);
        if (json.length > 300) throw new ApiError(422, "Too large");
        await ctx.app.db.table("wp_consent_log").insert({
          version: version.slice(0, 32) || "1",
          choices: json,
          created: unixTime(),
        });
        return { ok: true };
      },
    },
  },
};
