# Plan: Automation mit ai

> **Möglicher Plan, Diskussionsgrundlage — kein Beschluss.** Richtung hinterfragen, nicht abarbeiten.

**Ziel:** Man sagt in einem Satz, was passieren soll, und qino richtet das Nötige selbst ein. Meist
schreibt die KI den Ablauf, Menschen prüfen und schalten scharf.

Gebaut: [sandbox](../../module/sandbox/README.md), [sandbox.flow](../../module/sandbox.flow/README.md)
(Ablauf = Code + Auslöser + Positivliste, läuft als Besitzer, Testlauf, Zustand in der Tabelle `flow`),
[ai.discover](../../module/ai.discover) (Katalog für Tabellen, Events und Tools) und das Backend
[cms.backend.superuser.flow](../../module/cms.backend.superuser.flow).

## Was fehlt

1. **Fortsetzen und Warten:** offene Läufe nach Neustart weiterführen; `debounce` als gespeicherter
   Fälligkeitszeitpunkt pro Schlüssel (als Eigenschaft des Triggers: `{ ms, by }`).
2. **Planer:** ein `ai.agent` mit Tools zum Katalog lesen (`ai.discover`). Fehlt ein Tool, meldet er
   es und baut keinen Umweg; vor dem Scharfschalten prüft er den Ablauf im Testmodus.
3. **Trace & Testmodus:** pro Lauf die Aufrufe (Tools, Unterabläufe) mit Eingabe, Ergebnis und Fehler
   verschachtelt festhalten; im Testmodus wirken nur `*_get`-Tools, der Rest wird protokolliert.

## Übernehmbare Ideen (aus dem verworfenen Funktionen-Entwurf)

Falls `sandbox.flow` Richtung wiederverwendbare Bausteine wächst:

- **Ablauf und Trigger trennen:** Ein Ablauf ist wiederverwendbarer Code mit Beschreibung (eingebettet
  in `ai.discover`, damit Agenten erst suchen statt neu zu schreiben); ein Trigger bindet
  „bei Event X, Ablauf Y, für User Z“ (`cron`-Events über [cron](../../module/cron/README.md)).
- **Zusammensetzen (`call`):** Ein Ablauf darf andere Abläufe im selben Run (für denselben User)
  aufrufen — mit Tiefenlimit (z. B. 20) und Schleifenschutz über Event-Ketten.
- **Nur Geprüftes speichern & Nutzung messen:** Selbst erzeugte Bausteine erst nach erfolgreichem
  Testlauf übernehmen; Nutzung über [score](../../module/score) erfassen.
- **Statische Tool-Prüfung gegen bösartige Bausteine:** Beschreibung + statisch gelesene Tool-Namen
  (auch transitiv über `call`) prüfen — zur Laufzeit darf der Ablauf nur diese Positivliste aufrufen.
- **Optional später (nur bei Austausch zwischen Installationen):** Unveränderliche Versionen per
  Inhalts-Hash (`uid` + `parent`) für idempotenten Export/Import.

## Probleme, die das Konzept lösen muss

1. **Warten gehört nicht in `fn`:** Freigabe oder „warte auf X" dauert Stunden — ein eigener,
   deklarativer Schritt, den die Laufzeit speichert und fortsetzt (wie `debounce`).
2. **Wiederholen:** bricht ein Schritt mittendrin ab, wiederholt er schon Getanes. Idempotente Tools
   oder kleinere Schritte; der Planer muss es wissen.
3. **Rechte:** KI-geschriebener Code mit Besitzer-Rechten → Positivliste pro Ablauf, vom Planer
   vorgeschlagen, vom Menschen bestätigt. Was, wenn der Besitzer Rechte verliert oder gelöscht wird?
4. **Prompt Injection:** `decide` und Agenten sehen fremden Text — noch ein Grund für Punkt 3.
5. **Beschreibung und Code laufen auseinander:** der Planer schreibt bei jeder Code-Änderung die
   Beschreibung neu; die Oberfläche zeigt beides.
6. **Events umgehen die Rechte:** Die api liefert nur, was der Besitzer darf; Events schieben alles.
   Ein Ablauf auf `table:insert-after` sieht jede Zeile (fremde Nachrichten, `usr.pw`) und kann sie per
   Tool weitertragen. Vorerst bedienen nur Admins Abläufe. Lösung: (1) ein Ablauf sieht nur Events,
   die sein Besitzer ausgelöst hat; (2) fremde Events nur, wo die Event-Deklaration sagt, wer mithören
   darf (wie `access`/`guard` einer api-Route; `node:*` → wer den Knoten lesen darf) — neues Vokabular
   in `EventDecls`, braucht ein OK. Für `table:*` passt die geplante Deklaration von Lese- und
   Schreibrechten im `dbschema.json` (grosses, eigenes Projekt): dann sieht ein Ablauf die Zeilen, die
   sein Besitzer lesen darf.

## Offene Fragen

1. **Hosts finden:** `app`, `app.db` sind Pfade, `cms(app)` nicht. Der Modul-Host
   ([modules.md](modules.md) Punkt 4) würde das vereinheitlichen.
2. **Daten-Sicht:** Was sieht ein Ablauf von `Ctx`, `DbTable`, `Node`? `DbTable` → Name + Beschreibung
   aus dem Schema; eine Beschreibung *pro Tabelle* fehlt heute.
3. **Hooks:** Events mit Antwort (`prevent`, `access`, `returnValue`) müssten warten — vorerst nur
   Events ohne Antwort?
4. **Lücken im Katalog:** Rohe `INSERT`s am Table-Helper vorbei feuern kein `table:insert-after`.
5. **Kosten:** Listener nur für Events, auf die ein Ablauf zeigt; Budget (`ai.budget`,
   [ai.md](ai.md)).
6. **Warteschlange im Core?** Für den Anfang im Modul; [ai.md](ai.md) sieht Hintergrund-Läufe
   als Core-Vokabular.
