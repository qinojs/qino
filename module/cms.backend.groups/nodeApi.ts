// deno-lint-ignore-file no-explicit-any
import { contactOwner, getCtx } from "@qino/qino";
import { searchUsers } from "@qino/qino/cms";
import { backend } from "@qino/qino/cms.backend";

import type { Node } from "@qino/qino/cms";

/** Members can only be managed by superusers or members of the group itself. */
export async function canManageMembers(grpId: number): Promise<boolean> {
  const ctx = getCtx();
  if (ctx.user?.superuser) return true;
  return !!(await ctx.user?.grps())?.includes(grpId);
}

async function requireMemberToManageMembers(grpId: number) {
  if (await canManageMembers(grpId)) return null;
  return { error: await getCtx().app.t`You are not a member of this group and cannot manage its members.` };
}

/** Whom one may add: all users, if the page listing them is open to one, else only those one may see. */
const findUsers = async (node: Node, search: string) =>
  searchUsers(search, { all: !!(await backend.toModuleUrl(node, "cms.backend.users"))({}) });

export default async function (node: Node, vars: any): Promise<any> {
  const db = node.app.db;

  if ("users" in vars) {
    const search = String(vars.users).trim(), users = await findUsers(node, search);
    // somebody else can be added by their whole address; whether there is an account shows only then
    return !users.length && /^\S+@\S+\.\S+$/.test(search) ? [{ value: search, label: search }] : users;
  }

  if ("delete" in vars) {
    await db.table("grp").delete(vars.delete);
    return 1;
  }

  if ("save" in vars) {
    const name = String(vars.name ?? "");
    if (!["name", "type", "members_visible"].includes(name)) return false;
    if (name === "members_visible" && !getCtx().user?.superuser) return false;
    const grp = await db.table("grp").get(vars.save);
    if (!grp) return false;
    await grp.$set({ [name]: vars.value });
    return 1;
  }

  if ("set_usr" in vars) {
    const grpId = Number(vars.set_usr);
    const usrId = Number(vars.usr_id);
    if (!grpId || !usrId) return false;
    const denied = await requireMemberToManageMembers(grpId);
    if (denied) return denied;
    if (vars.add && !(await findUsers(node, String(usrId))).some((usr) => usr.value === usrId)) return false;
    if (vars.add) await db.table("usr_grp").ensure({ grp_id: grpId, usr_id: usrId });
    else await db.table("usr_grp").delete({ grp_id: grpId, usr_id: usrId });
    return 1;
  }

  if ("add_email" in vars) {
    const grpId = Number(vars.add_email);
    if (!grpId) return false;
    const denied = await requireMemberToManageMembers(grpId);
    if (denied) return denied;
    // an account answers to both of its identifiers: the login handle and any verified address
    const typed = String(vars.email ?? "").trim().toLowerCase();
    const usrId = await contactOwner(db, "email", typed) ?? Number(await db.one`SELECT id FROM usr WHERE LOWER(TRIM(username)) = ${typed}` ?? 0);
    if (!usrId) return { error: await getCtx().app.t`No user found with this email address.` };
    await db.table("usr_grp").ensure({ grp_id: grpId, usr_id: usrId });
    return 1;
  }

  return false;
}
