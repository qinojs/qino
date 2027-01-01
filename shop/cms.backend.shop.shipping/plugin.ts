import { backend } from "@qino/qino/cms.backend";
import { rowsPage } from "@qino/qino/cms.backend.shop";
import { countries, currencyFor, mainCurrency, shopT } from "@qino/qino/cms.shop";

import manifest from "./manifest.json" with { type: "json" };

import type { App } from "@qino/qino";
import type { Rows } from "@qino/qino/cms.backend.shop";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Shipping", de: "Versand" });
}
export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

async function tables(app: App): Promise<Rows[]> {
  const t = shopT(app);
  const main = (await mainCurrency(app))?.$id ?? "";
  // free from an amount in the currency that country pays in, also for a row just being added
  const used = await app.db.col<string>`SELECT DISTINCT country FROM shop_shipping_free`;
  const paid = new Map<string, string>();
  for (const id of [...used, ...await countries(app)]) paid.set(id, (await currencyFor(app, id))?.$id ?? main); // in turn: from the row cache
  return [{
    table: "shop_shipping_rate",
    title: `${await t`Rates`} (${main})`,
    order: ["country", "method", "weight"],
    columns: [
      { name: "country", label: t`Country` },
      { name: "method", label: t`Tariff` },
      { name: "weight", label: t`Up to grams`, type: "number" },
      { name: "price", label: t`Price`, type: "money", currency: () => main },
    ],
  }, {
    table: "shop_shipping_free",
    title: t`Free from`,
    order: ["country", "method"],
    columns: [
      { name: "country", label: t`Country` },
      { name: "method", label: t`Tariff` },
      { name: "amount", label: t`Goods worth`, type: "money", currency: (row) => paid.get(String(row.country)) ?? main },
    ],
  }];
}

export const cms = { node: { ...rowsPage(tables), access: 1 } };
