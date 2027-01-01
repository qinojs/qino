import { errMsg } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { searchUsers } from "@qino/qino/cms";
import { KINDS, link, OURS, prune, remove, removeSource, save, saveSource, sync, unlink } from "@qino/qino/fin.hosting";

import type { Node } from "@qino/qino/cms";

/** Node access is the permission — whoever may open this page may keep the domains. A refusal of
 *  fin.hosting (no domain, an alias of an alias, held) comes back as the message. */
export default async function api(node: Node, vars: Record<string, unknown>): Promise<unknown> {
  const app = node.app, t = app.t, self = async () => (await node.page()).url();
  // whose a domain may be: "Ours", or a user
  if ("users" in vars) {
    const search = String(vars.users).trim(), label = await t`Ours`;
    const found = await searchUsers(search, { all: true });
    return label.toLowerCase().includes(search.toLowerCase()) ? [{ value: OURS, label }, ...found] : found;
  }
  try {
    if (vars.save) {
      const v = vars.save as Record<string, string>;
      // a new one has its name typed; a changed one carries it in data-save
      const name = await save(app, v.id || v.name, {
        // an alias's form has no customer and no host: it takes its domain's; "0" is ours, "" none yet
        ...("usrId" in v ? { usrId: v.usrId === "" ? null : Number(v.usrId) } : {}),
        ...("host" in v ? { host: v.host || null } : {}),
        aliasOf: v.aliasOf || null,
        registrar: v.registrar ?? null,
      });
      if (v.id) return { ok: true, message: await t`Saved.` };
      return { ok: true, url: backend.toUrl(await self(), { id: name }) };
    }
    if (vars.sync) {
      const report = await sync(app);
      const lines = await Promise.all(report.map(async (r) => r.error
        ? `${r.name}: ${r.error}`
        : `${r.name}: ${r.found} ${await t`found`}, ${r.added} ${await t`new`}, ${r.gone} ${await t`gone`}`
          + (r.failed ? `\n${r.failed.join("\n")}` : "")));
      return { ok: true, message: lines.join("\n") || await t`Nothing to sync` };
    }
    if (vars.source) {
      const v = vars.source as Record<string, string>;
      await saveSource(app, { name: v.name, type: v.type, url: v.url, user: v.user, secret: v.secret });
      return { ok: true, url: await self() };
    }
    if (typeof vars.removeSource === "string") {
      await removeSource(app, vars.removeSource);
      return { ok: true, url: await self() };
    }
    if (vars.prune) {
      const names = await prune(app);
      return { ok: true, message: `${names.length} ${await t`removed`}${names.length ? `: ${names.join(", ")}` : ""}` };
    }
    if (typeof vars.remove === "string") {
      await remove(app, vars.remove);
      return { ok: true, url: await self() };
    }
    if (vars.link) {
      const v = vars.link as Record<string, string>;
      await link(app, v.id, Number(v.subscription), KINDS.find((k) => k === v.kind));
      return { ok: true };
    }
    if (vars.unlink) {
      const v = vars.unlink as Record<string, string>;
      await unlink(app, v.id, Number(v.subscription));
      return { ok: true };
    }
  } catch (e) {
    return { ok: false, message: errMsg(e).replace(/^fin\.hosting: /, "") };
  }
  return null;
}
