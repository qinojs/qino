// deno-lint-ignore-file no-explicit-any
import { addContact, errMsg, getCtx, login, pwHash, removeContact, requireStepUp, setMainContact } from "@qino/qino";

import { adoptUsername } from "./plugin.ts";

import type { Usr } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const ALLOWED = new Set(["active", "username", "given_name", "family_name", "organization", "superuser", "pw"]);

// What opens a way into an account asks for a fresh proof: an address (a username may be one) can reset the password.
const GRAVE = new Set(["superuser", "pw", "username"]);

export default async function (node: Node, vars:any): Promise<any> {
  const ctx = getCtx(); // access to the page is the right to use it (node.api runs under nodeRead)

  const db = node.app.db;
  const isSuperuser = !!ctx.user?.superuser;
  // The target has to exist, and only a superuser may touch another superuser.
  const target = async (id: any) => {
    const usr = await db.table("usr").get<Usr>(id);
    return usr && (!usr.superuser || isSuperuser) ? usr : undefined;
  };

  if ("login_as" in vars) {
    if (!node.settings.allow_login_as() && !isSuperuser) return false;
    const usr = await target(vars.login_as);
    if (!usr) return false;
    if (!usr.active) return { ok: false, message: await node.app.t`This user is inactive.` };
    await requireStepUp(ctx);
    return await login(ctx, vars.login_as, "login_as") ? 1 : false;
  }

  if ("delete" in vars) {
    if (!await target(vars.delete)) return false;
    await db.table("usr").delete(vars.delete);
    return 1;
  }

  // contacts of one user: kind plus address is the identity, there is no row id in between
  if ("contact_add" in vars) {
    const usr = await target(vars.contact_add);
    if (!usr) return false;
    await requireStepUp(ctx);
    try {
      await addContact(db, Number(usr.$id), String(vars.type ?? ""), String(vars.address ?? ""));
      return { ok: true };
    } catch (e) {
      return { ok: false, message: errMsg(e) };
    }
  }

  if ("contact_delete" in vars) {
    const usr = await target(vars.contact_delete);
    if (!usr) return false;
    await removeContact(db, Number(usr.$id), String(vars.type ?? ""), String(vars.address ?? ""));
    return { ok: true };
  }

  if ("contact_main" in vars) {
    const usr = await target(vars.contact_main);
    if (!usr) return false;
    await setMainContact(db, Number(usr.$id), String(vars.type ?? ""), String(vars.address ?? ""));
    return { ok: true };
  }

  if ("save" in vars) {
    const targetUsr = await target(vars.save);
    if (!targetUsr) return false;
    const name = String(vars.name ?? "");
    if (!ALLOWED.has(name) || (name === "superuser" && !isSuperuser)) return false;
    if (name === "pw" && !String(vars.value ?? "")) return false;
    if (GRAVE.has(name)) await requireStepUp(ctx);
    const value = name === "pw" ? await pwHash(String(vars.value)) : name === "username" ? String(vars.value ?? "").trim() : vars.value;
    await targetUsr.$set({ [name]: value });
    // revoked, so a reactivation doesn't bring old sessions back
    if (name === "active" && !targetUsr.$get("active")) await node.app.sessions.revoke(Number(targetUsr.$id));
    if (name === "username") await adoptUsername(node.app, Number(targetUsr.$id), value);
    return 1;
  }

  if ("set_grp" in vars) {
    const grpId = Number(vars.grp_id), usrId = Number(vars.set_grp);
    if (!grpId || !usrId || !await target(usrId)) return false;
    const rel = { grp_id: grpId, usr_id: usrId };
    await (vars.add ? db.table("usr_grp").ensure(rel) : db.table("usr_grp").delete(rel));
    return 1;
  }

  return false;
}
