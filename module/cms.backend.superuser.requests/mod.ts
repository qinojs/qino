import { getCtx, html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { geoip } from "@qino/qino/locale.geoip";
import { suspicion } from "@qino/qino/security";

import type { App, Row } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

/** Reuse the visible pages loaded by renderDashboard. */
export async function dashboardLogUrl(page: Node | undefined): Promise<string> {
  if (!page) return "";
  for (const child of (await page.children()).values()) {
    if (!child.vs.visible || !(await child.access())) continue;
    if ((await child.conts())[0]?.vs.module === "cms.backend.superuser.requests.log") return child.url();
  }
  return "";
}

export function logLinks(url: string) {
  return (field: string, value: unknown, label = value) => {
    if (!url || !value) return label;
    return html`<a href="${backend.toUrl(url, { search: `${field}:${value}` })}" style="color:inherit">${label}</a>`;
  };
}

export const userName = (row: Row) => [row.given_name, row.family_name].filter(Boolean).join(" ") || row.username;

/** Badge when the ip is the viewer's own. */
const myIpBadge = (ip: unknown, label: string) => ip && ip === getCtx().req.clientIp ? html` <small class=u2-badge>${label}</small>` : "";

export async function ipBadges(app: App) {
  const myIp = await app.t`my IP`;
  const withSecurity = !!app.modules.linked("security");
  const suspicious = withSecurity ? await app.t`suspicious` : "";
  const country = app.modules.linked("locale.geoip") ? await geoip.lookup(app) : undefined;
  return (ip: unknown) => {
    const strength = withSecurity && ip ? suspicion(app, String(ip)) : 0;
    // anonymized digits ("X") count as 0: the country is the same for the whole block
    const cc = country && ip ? country(String(ip).replaceAll("X", "0")) : undefined;
    return html`${cc ? html` <small class=u2-badge>${cc}</small>` : ""}${myIpBadge(ip, myIp)}${strength >= 1 ? html` <small class=u2-badge style="--color:var(--red)" title="${suspicious}" aria-label="${suspicious}: ${Math.round(strength)}">☠ ${Math.round(strength)}</small>` : ""}`;
  };
}
