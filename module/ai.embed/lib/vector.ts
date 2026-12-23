import { sql } from "@qino/qino";

import type { Db, Row, Sql } from "@qino/qino";
import type { Collection } from "./collection.ts";

// Vectors are stored at length 1, so the default distance of every dialect (euclidean) ranks like
// cosine: cos = 1 - d² / 2. Values travel as JSON text; a stored vector copies over as it is.
const dialects = {
  // sqlite-vec scans exactly; its blob holds any length
  sqlite: {
    in: (value: unknown) => sql`vec_f32(${value})`,
    out: sql`e.embedding`,
    json: sql`vec_to_json(e.embedding)`,
    distance: (value: string) => sql`vec_distance_l2(e.embedding, vec_f32(${value}))`,
  },
  // one column length for all collections: shorter vectors are padded with zeros, which keeps distances
  mysql: {
    in: (value: unknown) => sql`VEC_FromText(${value})`,
    out: sql`VEC_ToText(e.embedding)`,
    json: sql`VEC_ToText(e.embedding)`,
    distance: (value: string) => sql`VEC_DISTANCE_EUCLIDEAN(e.embedding, VEC_FromText(${value}))`,
  },
  // any length per row; each collection gets its own hnsw index over its fixed length
  postgres: {
    in: (value: unknown) => sql`CAST(${value} AS vector)`,
    out: sql`e.embedding::text`,
    json: sql`e.embedding::text`,
    distance: (value: string, dimensions: number) => sql`(e.embedding::vector(${sql.raw(String(dimensions))})) <-> CAST(${value} AS vector)`,
  },
};

/** MariaDB's column length, the length every stored vector has there. */
async function width(db: Db, table: string) {
  const type = (await db.columns(table)).find((c) => c.Field === "embedding")?.Type;
  return Number(/\((\d+)\)/.exec(String(type))?.[1] ?? 0);
}

const indexed = new WeakMap<Db, Map<string, Promise<unknown>>>(); // pg indexes made or in the making, per database

/** Make room for `collection` in `table`: MariaDB widens the column, pg adds the collection's index. */
export async function fit(db: Db, table: string, c: Collection): Promise<void> {
  if (db.dialect === "mysql" && await width(db, table) < c.dimensions) {
    await db.exec`ALTER TABLE ${sql.id(table)} MODIFY embedding VECTOR(${sql.raw(String(c.dimensions))}) NOT NULL`;
  }
  if (db.dialect !== "postgres" || c.dimensions > 2000) return; // hnsw indexes up to 2000
  const name = `${table}_collection_${c.id}`, known = indexed.getOrInsertComputed(db, () => new Map());
  // shared: two at once collide in pg, IF NOT EXISTS or not
  await known.getOrInsertComputed(name, () => db.exec`CREATE INDEX IF NOT EXISTS ${sql.id(name)} ON ${sql.id(table)}
    USING hnsw ((embedding::vector(${sql.raw(String(c.dimensions))})) vector_l2_ops) WHERE collection_id = ${sql.raw(String(c.id))}`.catch((e) => { known.delete(name); throw e; }));
}

/** Drop what `fit` added for collection `id`. */
export async function unfit(db: Db, table: string, id: number): Promise<void> {
  if (db.dialect !== "postgres") return;
  const name = `${table}_collection_${id}`;
  await db.exec`DROP INDEX IF EXISTS ${sql.id(name)}`;
  indexed.get(db)?.delete(name);
}

/** JSON text of `values` at length 1, padded to MariaDB's column length; undefined if that is too
 *  short, i.e. `fit` never ran and nothing of this length is stored. */
export async function encode(db: Db, table: string, values: number[]): Promise<string | undefined> {
  const norm = Math.hypot(...values);
  if (!norm) throw new Error("A zero vector has no direction");
  const out = values.map((v) => v / norm);
  if (db.dialect === "mysql") {
    const length = await width(db, table);
    if (length < out.length) return;
    while (out.length < length) out.push(0);
  }
  return JSON.stringify(out);
}

/** A vector for INSERT, from `encode` or a value selected with `stored`. */
export const vector = (db: Db, value: unknown): Sql => dialects[db.dialect].in(value);

/** The column `e.embedding` in a form `vector()` takes back. */
export const stored = (db: Db): Sql => dialects[db.dialect].out;

/** The column `e.embedding` as JSON text of its numbers. */
export const json = (db: Db): Sql => dialects[db.dialect].json;

/** The collection's rows of `table` (alias `e`) nearest to `value`; `where` applies before the limit. */
export function nearest(db: Db, table: string, keys: string[], c: Collection, value: string, where: Sql | true, limit: number): Promise<Row[]> {
  const cols = sql.join(keys.map((col) => sql`e.${sql.id(col)}`));
  // the id as a literal, so pg matches the collection's partial index (a parameter may not)
  const run = () => db.query`SELECT ${cols}, e.chunk, e.content, ${dialects[db.dialect].distance(value, c.dimensions)} AS distance
    FROM ${sql.id(table)} e WHERE e.collection_id = ${sql.raw(String(c.id))} AND (${where})
    ORDER BY distance LIMIT ${limit}`;
  if (db.dialect !== "postgres") return run(); // MariaDB keeps walking its index until the filter is met
  // pgvector otherwise stops after ef_search candidates, and a filter could leave fewer than `limit`
  return db.transaction(async () => {
    await db.exec`SET LOCAL hnsw.iterative_scan = strict_order`;
    return run();
  });
}
