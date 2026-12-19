import { createHmac } from "node:crypto";
import { sha256hex } from "@qino/qino";

const NAME = /^[\w-]{1,64}$/;

/** Names stand in keys between dots. */
export const isName = (name: string): boolean => NAME.test(name);

export const sign = (keyHash: string, user: string): string => createHmac("sha256", keyHash).update(user).digest("base64url");

/** The key of a client's user, made from the client's own. It calls only, and only on the user's budget:
 *  a user who gets hold of it learns nothing about the client's or another user's. */
export async function userKey(key: string, user: string): Promise<string> {
  const [client, secret] = key.split(".");
  if (!secret || !isName(user)) throw new Error("No client key or user name");
  return `${client}.${user}.${sign(await sha256hex(secret), user)}`;
}
