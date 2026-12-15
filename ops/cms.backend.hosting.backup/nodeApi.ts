import { getCtx, requireStepUp } from "@qino/qino";
import { call } from "@qino/qino/cms.backend.hosting";

import manifest from "./manifest.json" with { type: "json" };

import type { Node } from "@qino/qino/cms";

const LONG = 30 * 60_000;
const STEP_UP = new Set(["dump", "restore", "forget", "configure", "assign", "schedule"]);

/** `backup` (starts in background with live progress) and `check` run directly; `restore`, `forget`, `configure`,
 *  `assign`, `schedule` and `dump` (a download) need a fresh passkey or other step-up. */
export default async function api(node: Node, vars: Record<string, unknown>): Promise<unknown> {
  const t = node.app.t;
  const socket = String(await node.app.settings[manifest.name].socket);
  const { verb, name, id, path, paths } = vars;
  if (verb === "backup") return call(socket, "backup", { ...(name ? { name } : {}), async: true });
  if (verb === "check") return { message: ((await call(socket, "check", {}, LONG)) as { log: string }).log || "OK" };
  if (verb === "authStart") return call(socket, "authStart", { type: vars.type }, 30_000);
  if (verb === "authFinish") return call(socket, "authFinish", { callbackUrl: vars.callbackUrl }, 60_000);
  if (Array.isArray(paths) && !paths.length) throw new Error(await t`Select at least one file or folder first.`);
  if (STEP_UP.has(String(verb))) await requireStepUp(getCtx());
  if (verb === "dump") return call(socket, "dump", { id, name, path, isDir: vars.isDir === true }, LONG);
  if (verb === "restore") {
    const res = await call(socket, "restore", { id, name, paths }, LONG) as { name: string; paths: string[]; safety: string };
    return { message: `${await t`Restored`} ${res.name}. ${await t`Previous state archived at:`}\n${res.safety}` };
  }
  if (verb === "forget") return { message: ((await call(socket, "forget", id ? { id } : {}, LONG)) as { log: string }).log || "OK" };
  if (verb === "assign") return call(socket, "assign", { database: vars.database, name });
  if (verb === "schedule") return call(socket, "schedule", { name, daily: vars.daily });
  if (verb === "configure") {
    const { type, host, port, user, pass, token, driveId, driveType, repo, rcloneConfig, password, keepDaily, keepWeekly, keepMonthly } = vars;
    const res = await call(socket, "configure", {
      type, path, host, port, user, pass, token, driveId, driveType, repo, rcloneConfig, password, keepDaily, keepWeekly, keepMonthly,
    }, 5 * 60_000) as { repo: string; initialized: boolean };
    return { message: `${res.repo}\n${res.initialized ? await t`Repository initialized.` : await t`Connected to existing repository.`}` };
  }
  return false;
}
