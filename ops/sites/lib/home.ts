import { hee } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { link, section, text, title } from "@qino/qino/starter.cms";

import type { App } from "@qino/qino";

/** A picture that says it is none yet. */
const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900"><defs><linearGradient id="a" x2="0" y2="1"><stop stop-color="#dfe3e6"/><stop offset="1" stop-color="#f3f1ec"/></linearGradient></defs><path fill="url(#a)" d="M0 0h1200v900H0z"/><circle cx="860" cy="270" r="95" fill="#fff"/><path fill="#c3cace" d="M0 640 330 330l250 240 170-150 450 330v150H0z"/><path fill="#a3adb2" d="M0 760 210 600l270 190 330-240 390 260v90H0z"/></svg>`;

/** The starter's welcome explains how to sign in and start editing. The owner is past that: little sample content,
 *  that shows what a page can be and says what belongs where. */
export async function fillHome(app: App, name: string): Promise<void> {
  const cm = cms(app), home = await cm.nodeByName("home"), contact = await cm.nodeByName("contact");
  const first = (await home?.bough({ type: "c" }))?.values().find((c) => c.vs.module === "cms.cont.text");
  if (!home || !contact || !first) return;
  const h1 = `<h1>${hee(name)}</h1>\n`, button = (label: string) => `\n<p>${link(contact, label).replace("<a", "<a class=btn")}</p>`;
  await text(first, "main", {
    en: `${h1}<p>What you do and for whom, in one or two sentences. Click this text and write your own.</p>${button("Get in touch")}`,
    de: `${h1}<p>Was Sie tun und für wen, in ein, zwei Sätzen. Klicken Sie in diesen Text und schreiben Sie Ihren eigenen.</p>${button("Kontakt aufnehmen")}`,
    fr: `${h1}<p>Ce que vous faites et pour qui, en une ou deux phrases. Cliquez dans ce texte et écrivez le vôtre.</p>${button("Prendre contact")}`,
    it: `${h1}<p>Che cosa fate e per chi, in una o due frasi. Cliccate su questo testo e scrivete il vostro.</p>${button("Contattateci")}`,
  });

  const offers = await section(home, "cms.cont.items");
  await title((await offers.parent())!, {
    en: "What we offer", de: "Unser Angebot", fr: "Notre offre", it: "La nostra offerta",
  });
  for (const texts of [
    { en: ["First offer", "Say briefly what customers get."], de: ["Erstes Angebot", "Sagen Sie kurz, was Ihre Kundschaft bekommt."], fr: ["Première offre", "Dites en bref ce que reçoit votre clientèle."], it: ["Prima offerta", "Dite in breve che cosa riceve la clientela."] },
    { en: ["Second offer", "What makes it special? One sentence is enough."], de: ["Zweites Angebot", "Was macht es besonders? Ein Satz genügt."], fr: ["Deuxième offre", "Qu'est-ce qui la rend spéciale ? Une phrase suffit."], it: ["Seconda offerta", "Che cosa la rende speciale? Basta una frase."] },
    { en: ["Third offer", "Prices or opening hours fit here too."], de: ["Drittes Angebot", "Auch Preise oder Öffnungszeiten passen hierher."], fr: ["Troisième offre", "Les prix ou les horaires ont aussi leur place ici."], it: ["Terza offerta", "Qui stanno bene anche prezzi o orari."] },
  ]) await text(await offers.createCont({ module: "cms.cont.text" }), "main", Object.fromEntries(Object.entries(texts).map(([lang, [head, body]]) => [lang, `<h3>${head}</h3>\n<p>${body}</p>`])));

  const about = await section(home, "cms.cont.items");
  await text(await about.createCont({ module: "cms.cont.text" }), "main", {
    en: "<h2>About us</h2>\n<p>Who is behind it, and since when? People like to know who they are dealing with.</p>",
    de: "<h2>Über uns</h2>\n<p>Wer steckt dahinter, und seit wann? Man möchte wissen, mit wem man es zu tun hat.</p>",
    fr: "<h2>À propos</h2>\n<p>Qui est derrière tout cela, et depuis quand ? On aime savoir à qui on a affaire.</p>",
    it: "<h2>Chi siamo</h2>\n<p>Chi c'è dietro, e da quando? Fa piacere sapere con chi si ha a che fare.</p>",
  });
  await (await about.createCont({ module: "cms.cont.image" })).addFile("data:image/svg+xml;base64," + btoa(PICTURE), "image");
}
