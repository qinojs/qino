import { MysqlDriver } from "./MysqlDriver.ts";
import { PostgresDriver } from "./PostgresDriver.ts";
import { SqliteDriver } from "./SqliteDriver.ts";

import type { DbDriver } from "./DbDriver.ts";

// Not on DbDriver: the drivers extend it, so that import would be circular.
export const drivers = {
  /** Pick a backend from the connection string scheme. */
  from(conn: string): DbDriver {
    if (conn.startsWith("sqlite:")) return new SqliteDriver(conn.slice("sqlite:".length) || ":memory:");
    if (/^mysql:\/\//i.test(conn)) return new MysqlDriver(conn);
    if (/^postgres(ql)?:\/\//i.test(conn)) return new PostgresDriver(conn);
    throw new Error(`Unsupported database connection string: ${conn || "(empty)"}`);
  },
};
