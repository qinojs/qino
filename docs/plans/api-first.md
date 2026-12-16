# Plan: Änderungen gehen von api-Events aus

Stand 2026-09-24.

> Erledigtes wird **gelöscht**, nicht abgehakt — alles hier ist offen.

**Ziel:** Jede Änderung läuft über eine api-Route, und die Ansicht reagiert nur auf das Event dieser
Route — nie auf den Rückgabewert des eigenen Aufrufs. Dann ist egal, wer die Änderung auslöst: Klick,
zweiter Tab, WebMCP-Bot, `mcp`-Server, Cron.

**Warum:** Der Bot nutzt schon denselben Client — `webmcp.mjs` ruft den `api`-Proxy auf
([webmcp.mjs](../../module/cms.webmcp/pub/webmcp.mjs#L23)), und `#request` feuert danach die
`on()`-Handler ([ApiClient.js](../../module/core/pub/js/ApiClient.js#L92)). Was ein Handler erledigt,
wirkt für Bot und Mensch; was der Aufrufer selbst macht, nur für ihn.

**Prüffrage pro Stelle:** Bewirkt ein fremder Aufruf derselben Route dieselbe Aktualisierung?

---

## 1. Schreiben und Rendern trennen

`POST cms/node/:id/html` rendert *und* schreibt, weil Backend-Module ihre Aktionen als `vars`
mitschicken (Modul an/aus, `newFile`, shorturl-create, dbfiles-Aktionen).

Darum geht `cms.reloadNode` nicht als einfacher Einzeiler ([cms.js](../../module/cms/pub/js/cms.js#L80)):

```js
cms.reloadNode = (nid, vars) => api.cms.node(nid).html.post({ vars }); // + Listener macht den DOM-Tausch
```

14 Stellen rufen die Route mit `vars` auf und verarbeiten die Antwort selbst. Ein globaler Listener
würde stören: [uncdn](../../module/cms.backend.system.uncdn/pub/main.js#L13),
[error_report](../../module/cms.backend.superuser.error_report/pub/main.js#L15) und
[form](../../module/cms.cont.form/pub/main.js#L21) setzen `outerHTML` danach selbst nochmals — dann
auf einem schon entfernten Element.

Offen: eigene Schreibroute (siehe 2.), sodass `html` nur noch rendert — oder der Aufrufer sagt, ob er
den DOM-Tausch will. Ersteres ist sauberer, heisst aber alle `vars`-Aufrufe umbauen.

## 2. Node-Aktion adressierbar machen

`POST cms/node/:id/api` ist eine Route für alle Modul-Aktionen; die Aktion steht im Body
([api.ts](../../module/cms/api.ts#L628)), das Modul verzweigt per `if (vars.save)`
([nodeApi.ts](../../module/cms.backend.config.identity/nodeApi.ts#L25)). Ein `api.on` auf „Modul
installiert“ ist so nicht möglich.

**Vorschlag:** Aktion in den Pfad: `POST cms/node/:id/api/:action`. Die Route bleibt generisch (kein
apt-Tree fürs Backend), das Modul bekommt weiterhin eine einfache Funktion. Nebeneffekt: Agenten
sehen die Aktionen.

Kosten: ~22 Client-Dateien mit 42 Call-Stellen plus die `nodeApi`-Dispatcher.

## 3. Hybride Stellen

Hier aktualisiert der Aufrufer selbst — es wirkt also nur beim eigenen Klick:

- `editNode` schreibt den Titel und rendert im `.then` ([tree.js](../../module/cms.frontend/pub/panel/tree.js#L164)).
  Ein Handler auf `PUT cms/txt/:id` müsste die Knoten über `data.title_id` finden und die Sprache
  beachten (die heute ignoriert wird).
- `addPage` hängt den Knoten selbst ein ([tree.js](../../module/cms.frontend/pub/panel/tree.js#L188));
  für `POST cms/node/:id/children` gibt es keinen Handler.
- `cms.cont.add` / `copy` → `loadCallback` ([inline.js](../../module/cms.frontend/pub/inline/inline.js#L110)).
- Widgets mit `.then(() => el.reload())`:
  [media](../../module/cms.frontend/pub/panel/widgets/media.js#L104),
  [extended](../../module/cms.frontend/pub/panel/widgets/extended.js#L63),
  [superuser](../../module/cms.frontend/pub/panel/widgets/superuser.js#L47).
  Gehören in die Routen-Liste in [panel.js](../../module/cms.frontend/pub/panel/panel.js#L184);
  prüfen, ob `el.reload()` und `loadWidget(name)` dasselbe tun.

## 4. Upload läuft an der api vorbei

`cms.cont.upload` postet multipart auf `location.pathname?cmspid=…&replace=…`
([inline.js](../../module/cms.frontend/pub/inline/inline.js#L93)), ebenso der
[Image-Editor](../../module/cms.image_editor/pub/dbFileImageEditor.js#L190). Kein Event, keine Route.

`POST cms/node/:id/files` ersetzt das nicht: es nimmt nur einen String (URL, `data:`-URI oder File-ID,
[api.ts](../../module/cms/api.ts#L453)) — also Base64 im JSON, ohne Streaming und Fortschritt.

Offen: Binär-Body pro Route in der api erlauben (dann ist der Upload eine normale Route mit Event),
oder multipart behalten und nur ein Event nachschieben.

## 5. Fremde Änderungen erreichen offene Clients nicht

`api.on` sieht nur Aufrufe aus dem eigenen Dokument. Der [mcp](../../module/mcp/mod.ts)-Server, ein
zweiter Tab, ein anderer Benutzer oder ein Cron erzeugen kein Event — der offene Editor bleibt veraltet.

**Richtung:** ausgeführte Verben serverseitig broadcasten (SSE, wie in [ai.api/api.ts](../../module/ai.api/api.ts#L30)),
plus `BroadcastChannel` für Tabs im selben Browser, beides in dieselbe Handler-Liste des `ApiClient`.

Offen: wer welche Events sehen darf (die Access-Regel der Route gilt auch für den Empfänger), und ob
das Event den Rückgabewert mitbringt oder die Clients nachladen.

