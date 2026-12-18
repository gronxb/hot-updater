import { coreSettings, coreTarget } from "@hot-updater/plugin-core";
import type {
  SchemaGenerator,
  ToolingDatabase,
} from "@hot-updater/plugin-core";

import { createD1Database } from "./d1Executor";
import { type D1RestConfig, d1RestRunner } from "./d1Rest";
import { d1SchemaSql } from "./d1Schema";

export { D1ExecutionError } from "./d1Executor";

export type D1DatabaseConfig = D1RestConfig;

/**
 * The resource this database reaches, without credentials, under the key
 * `hot-updater doctor` reads to tell the database `hot-updater init` saved
 * from another. Every provider's database factory sets the same key.
 */
const DATABASE_TARGET = Symbol.for("@hot-updater/database-target");
/**
 * Passively observed database size in bytes (from D1 `meta.size_after`), read
 * by `hot-updater doctor` without issuing extra API requests or needing extra
 * token permissions.
 */
const DATABASE_SIZE_BYTES = Symbol.for("@hot-updater/database-size-bytes");

/** `target` under {@link DATABASE_TARGET}, to spread into the database. */
const marked = (target: string) => ({ [DATABASE_TARGET]: target });

/** Size reader under {@link DATABASE_SIZE_BYTES}, to spread into the database. */
const sizeReader = (read: () => number | undefined) => ({
  [DATABASE_SIZE_BYTES]: read,
});

/**
 * Hot Updater's database on D1 through the Cloudflare REST API, for the CLI
 * and console. `hot-updater db generate` writes a D1 migration of the built-in
 * tables and the server's plugin tables to `migrations`, and
 * `hot-updater db migrate` applies them through the API. The managed
 * database migrates with the Worker's migrations when `hot-updater init` runs
 * again.
 */
export const d1Database = (config: D1DatabaseConfig): ToolingDatabase => {
  const runner = d1RestRunner(config);
  return {
    ...createD1Database(runner),
    ...marked(`d1/${config.databaseId}`),
    ...sizeReader(() => runner.getLastSizeBytes()),
    generateSchema: ((version, _name, target = coreTarget) => {
      if (version !== "latest" && version !== coreSettings["schema.core"]) {
        throw new Error(`Invalid version ${version}`);
      }
      const timestamp = new Date()
        .toISOString()
        .replace(/\D/g, "")
        .slice(0, 14);
      return {
        code: d1SchemaSql(target),
        path: `migrations/${timestamp}_hot-updater.sql`,
      };
    }) satisfies SchemaGenerator,
  };
};
