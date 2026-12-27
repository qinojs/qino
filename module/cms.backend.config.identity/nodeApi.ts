import { $item, ApiError } from "@qino/qino";
import * as identity from "@qino/qino/identity";

import type { Node } from "@qino/qino/cms";

const FIELDS = new Set([
  "name", "alternateName", "description", "url",
  "organization.name", "organization.legalName", "organization.taxID", "organization.vatID",
  "organization.address.streetAddress", "organization.address.extendedAddress",
  "organization.address.postalCode", "organization.address.addressLocality",
  "organization.address.addressRegion", "organization.address.addressCountry",
  "contact.name", "contact.email", "contact.telephone",
  "brand.fontFamily", "brand.primaryColor", "brand.accentColor", "brand.backgroundColor",
]);
const ASSETS = new Set(["logo", "icon", "font"]);
const FONT_EXTENSIONS = new Set(["woff2", "woff", "ttf", "otf"]);

function assetName(value: unknown) {
  const name = String(value ?? "");
  if (!ASSETS.has(name)) throw new ApiError(422, "Unknown identity file");
  return name;
}

export default async function api(node: Node, vars: Record<string, unknown>): Promise<unknown> {
  if (vars.save && typeof vars.save === "object") {
    const set = node.app.settings[$item].sub(["identity"]);
    for (const [path, value] of Object.entries(vars.save as Record<string, unknown>)) {
      if (!FIELDS.has(path)) continue;
      const text = String(value ?? "").trim();
      const normalized = path === "organization.address.addressCountry" ? text.toUpperCase() : text;
      const item = set.sub(path.split("."));
      const maxLength = Number(item.schema?.maxLength ?? Infinity);
      if (normalized.length > maxLength) throw new ApiError(422, `${path} must not exceed ${maxLength} characters`);
      await item.set(normalized);
    }
    return { done: true };
  }
  if (vars.asset && typeof vars.asset === "object") {
    const asset = vars.asset as Record<string, unknown>;
    const name = assetName(asset.name);
    const source = String(asset.dataUrl ?? "");
    if (!source.startsWith("data:")) throw new ApiError(422, "Missing identity file");
    const old = await identity.file(node.app, name);
    const fresh = await node.app.dbFiles.add(source);
    try {
      const valid = name === "font" ? FONT_EXTENSIONS.has(fresh.extension) : fresh.mime.startsWith("image/");
      if (!valid) throw new ApiError(422, name === "font" ? "Choose a web font" : "Choose an image");
      await fresh.access(true);
      await node.app.db.table("identity_file").ensure({ name, file_id: fresh.id });
    } catch (e) {
      await fresh.remove();
      throw e;
    }
    if (old && old.id !== fresh.id && !await old.used()) await old.remove();
    return { done: true };
  }
  if (vars.removeAsset) {
    const name = assetName(vars.removeAsset);
    const old = await identity.file(node.app, name);
    await node.app.db.table("identity_file").delete(name);
    if (old && !await old.used()) await old.remove();
    return { done: true };
  }
  return false;
}
