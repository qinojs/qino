# Plan: offene Punkte am Modulsystem

> **Denkstand, kein Beschluss** — prüfen, nicht befolgen. Den Ist-Zustand beschreiben
> [stores.md](../../module/core/docs/stores.md), [module.md](../../module/core/docs/module.md) und
> [module_boundaries.test.ts](../../module/core/tests/module_boundaries.test.ts); hier steht nur, was fehlt.

## 1. Erweiterungspunkt für optionale Integrationen

Elf Stellen brauchen: **„wenn Modul X da ist, nutze es“ — ohne Abhängigkeit.** Achtmal
`fileEditor.editorUrl`, zweimal `ai` in der DB-Konsole, einmal die Verdachts-Plakette aus `security`.
Sie stehen als `OPTIONAL` in [module_boundaries.test.ts](../../module/core/tests/module_boundaries.test.ts).
Als `dependencies` eintragen wäre falsch (dann bräuchte jede CMS-Seite den Datei-Editor).

Bisher gilt: Anbieter deklariert, Sammler holt ab, duck-getypt, ohne Import. Hier ist es umgekehrt —
nicht „ich biete an“, sondern „ich nutze, falls da“. `app.modules.get(name)?.plugin` ginge, aber
ohne Typen. Offen, wie das aussehen soll.

## 2. Policy aus `core` in ein `http/`-Modul

[`core/plugin.ts`](../../module/core/plugin.ts#L169-L233) enthält Policy: HTTPS-Redirect und HSTS im
`route`-Hook, CSP im `respond`-Hook, samt Settings `HSTS` und `csp`. Das will man abschalten können;
`core` sollte nur enthalten, was jedes Modul braucht.

Entfernt nur etwas aus `core`, kein Konsument betroffen. **Offen: HTTPS + HSTS + CSP in ein Modul,
oder CSP separat?**

## 3. Paket-Split `@qino/qino` / `@qino/cms`

Regel: **Paket = Namenspräfix.** Möglich ist das schon: der Richtungstest ist grün, core importiert
nichts aus cms, und Backend-UIs liegen auf der cms-Seite (`webauthn` ↔ `cms.backend.webauthn`). Heute
exportiert [deno.json](../../deno.json) beides aus *einem* Paket.

Beim Split kommen CMS-Testhelfer nach `@qino/cms/tests` (wie `@qino/qino/tests`), und die
`cms*`-Imports wechseln zu `@qino/cms`.

Vorher nötig:

- **Punkt 1**, sonst wandert eine versteckte Abhängigkeit mit.
- **Unbenutzte `lib/`-Dateien entfernen**, solange „niemand importiert es“ noch aussagekräftig ist.
  Mit dem ersten externen Nutzer wird jedes Entfernen ein Breaking Change.
- **Default-Export von `@qino/cms`** festlegen — Namespace oder Array, und was gehört in `cms.minimal`?

**Repo-Split** erst später, wenn Breaking Changes in `@qino/qino` selten sind — erst dann muss für
jede Änderung publiziert werden.

## 4. Modul-Host: ein Objekt pro Modul und App

Events hängen an dem Objekt, um das es geht; dessen Klasse deklariert sie (`static events`, Typen via
`EventsOf`). `app` und `app.db` sind solche Objekte, `CMS` auch. Module ohne eigenes Objekt feuern
heute auf `app` und tragen sich per `Object.assign(App.events, …)` ein (z.B.
[shorturl/plugin.ts](../../module/shorturl/plugin.ts)): keine Typen, Seiteneffekt beim Import, eine
Sonderbehandlung.

Idee: `plugin.ts` exportiert `host` (eine Klasse, meist `extends Emitter`), der Loader erzeugt eine
Instanz pro App unter `app.modules.get(name).host`, `mod.ts` exportiert den typisierten Zugriff
(`shorturl(app)`, wie heute `cms(app)`). Dann: Events ohne Präfix (`shorturl(app).on("hit")`),
Katalog = `app`, `app.db` und alle Hosts, `cmsInstances` fällt weg. Der Host ist auch der Ort für die
Modul-API. Berührt Punkt 1: über den Namen (`app.modules.get(name)?.host`) weiterhin ohne Typen.

## 5. Nicht vertrauenswürdige Module in der Sandbox

Die [sandbox](../../module/sandbox/README.md) steht (Worker ohne Rechte, nur übergebene Capabilities).
Offen ist der zweite Nutzer: fremde Module, deren Manifest Rechte verlangt (Tools, Events), die bei der
Installation freigegeben werden (Vorbilder: Browser-Erweiterungen, Deno-Permissions,
Cloudflare-Bindings). Antwort auf die offene Allowlist der Module-Stores: fremder Code läuft nur mit dem,
was freigegeben ist. Ungeeignet für Hooks, die pro Request oft feuern oder synchron antworten müssen.
