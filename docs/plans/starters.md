# Plan: Starter fertigstellen und Umfeld nachziehen

> **Denkstand, kein Beschluss** — prüfen, nicht befolgen. Den Ist-Zustand beschreiben
> [starter.cms/README.md](../../module/starter.cms/README.md) und die Tests der fünf Starter
> (`starter.cms`, `.account`, `.ai`, `.shop`, `.fin`); hier steht nur, was danach kommt.

Reihenfolge nach Wirkung: 1 entscheidet, ob Neulinge ankommen, 2–5 den ersten Eindruck, der Rest
ist Pflege.

## 1. Core: eigene Store-Adresse exportieren

Heute nennt `server.ts` die Version einmal und importiert dynamisch, damit Code und Module aus
demselben Release kommen. Mit einem Export in [core/mod.ts](../../module/core/mod.ts), etwa
`export const store` (= `module/store.json` desselben Release), ginge es statisch:

```ts
import { App, store } from "jsr:@qino/qino@^0.8";
const app = new App();
app.stores.add(store).add("starter.cms");
```

Neue Core-API → braucht OK. Name offen.

## 6. Backend-Modulseite: Starter gruppieren

`cms.backend.superuser.module` zeigt `starter.*` zwischen allen anderen Modulen. Eigene Gruppe
„Starter", damit man sie im Store findet.

## 7. Skill server-s4 (`qino-demo.md`)

`qino/README.md` verweist inzwischen auf die Ein-Datei-Installation; beim Skill `server-s4` (`qino-demo.md`)
noch prüfen, ob dort ebenfalls auf die Ein-Datei-Installation verwiesen wird.

## 10. KI-Einrichtung

Ein Agent, der die neue Site im Gespräch einrichtet: alte Website lesen (`ai.web`), identity
vorschlagen und nach OK setzen. `starter.ai` bringt ihn mit. Nicht in `cms.backend.ai.*` (das ist
KI-Verwaltung, nicht Website). Offen: Ort des Agenten, Schlüssel-Schritt vor dem Chat, Bilder im
Chat (`ask` nur Text), Logo aus URL setzen (nur `dataUrl`), Farben einer Website (Markdown ohne CSS).
