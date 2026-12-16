# Plan: ai

Was in [ai](../../module/ai) und den darauf aufbauenden Schichten noch offen ist. Der Ist-Stand
steht in den jeweiligen Modul-READMEs.

## ai

- **Adapter:** Anthropic und Gemini nativ (Thinking-Blöcke und Prompt-Caching gehen im
  OpenAI-Format verloren), Video.
- **Fähigkeiten pro Anbieter:** heute hängen sie am Modell; ein Anbieter, der es ohne Tools oder
  Vision ausliefert, kann das noch nicht angeben.
- **`decide`-Wahrscheinlichkeiten** auch von LLMs (`logprobs`, wo der Anbieter sie liefert); Jev hat sie.
- **`Retry-After` bei 429:** heute ruht das Modell nur kurz und das nächste übernimmt; bei einem
  einzelnen Modell schlägt der Aufruf fehl.
- **Wort-Zeitstempel bei Transkription** (`timestamp_granularities`); nicht jeder Anbieter unterstützt sie.
- **Bilder als `Blob`** in Nachrichten-Teilen; heute baut der Aufrufer die Data-URL selbst.
- **Embedding-Cache** in `embed()`: denselben Text mit demselben Modell nie zweimal berechnen
  (`ai.embed` überspringt unveränderte Inhalte bereits über ihren Hash).
- **Browser-API** (`ai.api`): `transcribe` (Datei-Upload) fehlt.
- **JSON-Schema-Validierung:** `structured` validiert ein Standard-Schema, ein reines JSON-Schema
  (Browser) formt nur die Antwort.
- **`decide` über `s.enum`:** `s.enum` existiert im Core ([StandardSchema.ts](../../module/core/lib/StandardSchema.ts#L70)),
  aber `decide` in [capabilities.ts](../../module/ai/lib/capabilities.ts#L78) nutzt noch `s.string()` + manuelle Prüfung.
- **Budgets** — wartet, bis jemand danach fragt. Ein eigenes Modul (z. B. `ai.budget`): Limits für
  jeden KI-Aufruf, nicht nur für die Browser-API — pro Benutzer, Gruppe oder App, in Einheiten oder
  Geld. Zentral in `request()` geprüft für Aufrufe mit Benutzer im Kontext, gezählt über `ai:call`.
  Ein Tageslimit nur auf `ai.api` wurde entfernt: serverseitige Aufrufe des Benutzers (Agent-Chat,
  OCR, …) liefen ungeprüft daran vorbei.

## Auswertung — in `cms.backend.ai`

- **Eigene Testsets** pro Fähigkeit, bewertet durch Jev oder einen LLM-Judge.
- **LMArena** als weitere Quelle (keine offizielle API).
- **Verschwundene Modelle** aus der Liste eines Anbieters bleiben stehen: markieren oder entfernen?

## Agent

- **Läufe unabhängig vom Request:** heute läuft `ask()` im Request, die Züge einer Sitzung warten
  im Speicher. Nötig: im Hintergrund, Events gespeichert, Clients verbinden sich neu und setzen fort.
  Braucht einen Job-/Queue-Mechanismus — Core-Vokabular, vorher fragen.
- **Schleife:** Subagenten als Tool.
- **Modell pro Sitzung:** `ask()` wählt das Modell bei jedem Zug neu über `prefer`; eine wachsende
  Historie kann auf ein anderes Modell wechseln (`candidates()` lässt zu kleine Kontexte weg) und
  den Prompt-Cache verlieren. Von Zug zu Zug pinnen, wie es `run()` von Schritt zu Schritt tut?
- **Wie ein Gehirn** (siehe README von `ai.agent`): Sleep und Recall stehen als Module auf seinen
  Hooks; als Nächstes Skills (Markdown, vom Agenten geschrieben), Salienz, Intuition (ein schnelles
  `decide()` vor dem grossen Modell).
- **Tool-Quellen** neben dem API-Baum: MCP-Client (`ai.mcp`, reserviert), Skills.
- **Kanäle:** `messaging.*` ein- und ausgehend (Benutzer über `usr_contact`); `cron` für geplante Läufe.
- Offen: wessen Agent (pro Benutzer, pro Site, Besucher)? Private Agenten?

## Ideen für `ai.agent` (nicht entschieden)

Gedanken aus der Entwicklung, zum Aufgreifen, wenn es passt; nichts davon ist ein Plan.

- **Ein eigener Benutzer pro Agent (nicht dringend):** heute handelt der Agent mit den Rechten des
  Benutzers, mit dem er spricht; seine Tool-Liste begrenzt, was er aufruft, nicht mit wessen Rechten.
  Ein Gedanke:
  - Der Agent könnte als eigens angelegter Benutzer handeln, mit Rechten wie jeder andere (Gruppen, pro Seite).
  - Nur was beide dürfen — sein Benutzer und der Gesprächspartner: `access` und `guard` sehen vor
    der Ausführung nur Pfadparameter und `ctx`, liessen sich also auch für den anderen prüfen, ohne
    zweiten Lauf (wie der Dry-Run von `invoke`). Prüfungen in `execute` wären nicht abgedeckt.
  - Bei Ablehnung könnte der Agent die Person fragen und nach Bestätigung mit deren Rechten ausführen;
    wenn niemand da ist (Cron, Automation), bleibt es abgelehnt.
  - Bräuchte einen zweiten `ctx` in `invoke` (Core-Änderung).
- **Der Agent schreibt seine eigene Rolle**, wie Core-Blocks bei Letta.
- **Agenten im Browser:** mit einer API für `ai.agent` und der Schleife von `ai.tools` für beide
  Seiten (der angemeldete Benutzer handelt dort selbst, kein `runAs`).
