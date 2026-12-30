import { hee } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { link, text } from "@qino/qino/starter.cms";

import type { App } from "@qino/qino";

/** The owner is past the starter's sign-in instructions. Only the name and contact page are known. */
export async function fillHome(app: App, name: string): Promise<void> {
  const cm = cms(app), home = await cm.nodeByName("home"), contact = await cm.nodeByName("contact");
  const first = (await home?.bough({ type: "c" }))?.values().find((c) => c.vs.module === "cms.cont.text");
  if (!contact || !first) return;
  const intro = (label: string) => `<h1>${hee(name)}</h1>\n<p>${link(contact, label).replace("<a", "<a class=btn")}</p>`;
  await text(first, "main", {
    en: intro("Get in touch"), de: intro("Kontakt aufnehmen"), fr: intro("Prendre contact"), it: intro("Contattateci"),
  });
}
