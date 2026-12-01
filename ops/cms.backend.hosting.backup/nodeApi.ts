import { getCtx, requireStepUp } from "@qino/qino";

import { call } from "./lib/helper.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { Node } from "@qino/qino/cms";

const LONG = 30 * 60_000;

/** `backup`, `ls` and `check` run directly; `restore`, `forget` and `configure` need a fresh passkey or other step-up. */
export default async function api(node: Node, vars: Record<string, unknown>): Promise<unknown> {
  const socket = String(await node.app.settings[manifest.name].socket);
  const { verb, name, id, path, paths } = vars;
  if (verb === "backup") return call(socket, "backup", name ? { name } : {}, LONG);
  if (verb === "ls") return call(socket, "ls", { id, name, path });
  if (verb === "check") return call(socket, "check", {}, LONG);
  if (verb === "restore") {
    await requireStepUp(getCtx());
    return call(socket, "restore", { id, name, paths }, LONG);
  }
  if (verb === "forget") {
    await requireStepUp(getCtx());
    return call(socket, "forget", id ? { id } : {}, LONG);
  }
  if (verb === "configure") {
    await requireStepUp(getCtx());
    const { type, host, port, user, pass, token, driveId, driveType, repo, rcloneConfig, password, keepDaily, keepWeekly, keepMonthly } = vars;
    return call(socket, "configure", {
      type, path, host, port, user, pass, token, driveId, driveType, repo, rcloneConfig, password, keepDaily, keepWeekly, keepMonthly,
    }, 5 * 60_000);
  }
  return false;
}
