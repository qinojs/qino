# Plan: Row-Schicht — was noch aussteht

> Die Schicht steht: `DbRow` ist das einzige Objektmodell über einer Tabelle, `DbEntry` ist weg.
> Erledigtes wird **gelöscht**, nicht abgehakt. Was hier steht, ist offen.

## 1. Relationen deklarativ

`x-qg-parent` im Schema kennt die Kind-Beziehung bereits
([DbTable.children](../../module/core/lib/db/DbTable.ts#L38)). Heute schreibt trotzdem jede Klasse
ihre Relation von Hand (`order.items()`, `clientUsr.user()`) — dieselbe Query, jedes Mal neu
formuliert. Aus der Deklaration liesse sich `order.items` direkt bedienen.

Offen: eager oder lazy (lazy heisst wieder `await` im Geschäftslogik-Code, genau das, was die
Schicht loswerden wollte), und ob eine Kind-Liste ein eigenes Objekt braucht oder ein Array reicht.

## 2. Migration auf `class DbRow extends Item`

Sobald item.js' io-Regionen stehen (`doc/PLAN-io-regions.md` dort), ist der Wechsel ein
Basisklassen-Tausch plus Regionen-Deklaration; die Modul-Klassen (shp3 & Co.) bleiben unberührt:

| bleibt | wird ersetzt |
|---|---|
| Spalten-Accessoren, alle Modul-Klassen | `$read()` → `reader()` + `readsFull = true` |
| `$get/$set/$values/$keys/$remove` | `$save()` → `writer` + `io`-Regeln |
| Identity-Map pro Tabelle | Dirty-Set → `io`-State |

`effect()` käme gratis dazu. Die Bedingung ist die Regionen-Grenze **pro Row**, nicht pro Zelle:
ein `SELECT *`, danach jeder Feldzugriff synchron. Pro Zelle wäre jeder Lesezugriff eine Promise —
DX-mässig schlechter als vorher.

Zwei Fallen, verifiziert:

- **Thenable-Rekursion.** `await table.row(33)` wäre hübsch, aber ein `then`, das mit `this`
  auflöst, wird von der Promise-Maschinerie endlos re-assimiliert. Rows bleiben nicht thenable.
- **`AsyncDataPoint` ist für Clients gebaut.** `ttl` (Cache über Request-Grenzen →
  Multi-Tenant-Risiko), `getRetry`, `optimistic`, `debounceMs` (`setTimeout` — ein Request kann
  enden, bevor der Write rausgeht). Serverseitig gehört der Write in die Transaktion.
