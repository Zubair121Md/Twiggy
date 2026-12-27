import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";

const databaseUrl = process.env.DATABASE_URL?.trim() ?? "";

/**
 * DATABASE_CA_CERT holds the provider's CA certificate in PEM form. With it the server
 * certificate is verified; pg lets sslmode in the URL override `ssl`, so it is removed.
 */
function poolConfig(): pg.PoolConfig {
  const ca = process.env.DATABASE_CA_CERT?.trim().replaceAll("\\n", "\n");
  if (!ca) return { connectionString: databaseUrl, max: 5 };
  const url = new URL(databaseUrl);
  url.searchParams.delete("sslmode");
  return { connectionString: url.toString(), max: 5, ssl: { ca, rejectUnauthorized: true } };
}

const cache = globalThis as unknown as {
  dbPool?: pg.Pool;
  dbLocal?: Promise<PGlite>;
  dbReady?: Promise<void>;
};

async function query<T>(text: string, params: unknown[]): Promise<T[]> {
  if (databaseUrl !== "") {
    cache.dbPool ??= new pg.Pool(poolConfig());
    return (await cache.dbPool.query(text, params)).rows as T[];
  }
  const building =
    process.env.npm_lifecycle_event === "build" ||
    process.env.NEXT_PHASE === "phase-production-build";
  if (process.env.NODE_ENV === "production" && !building) {
    throw new Error("DATABASE_URL is required in production");
  }
  cache.dbLocal ??= startLocal().catch((error: unknown) => {
    cache.dbLocal = undefined;
    throw error;
  });
  return (await (await cache.dbLocal).query<T>(text, params)).rows;
}

export async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  await ready();
  return query<T>(text, params);
}

export type Run = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>;

/** Everything inside commits together or not at all. */
export async function transaction<T>(work: (run: Run) => Promise<T>): Promise<T> {
  await ready();
  if (databaseUrl === "") {
    const db = await cache.dbLocal!;
    return db.transaction((tx) => work(async (text, params = []) => (await tx.query(text, params)).rows as never));
  }
  const client = await cache.dbPool!.connect();
  try {
    await client.query("begin");
    const result = await work(async (text, params = []) => (await client.query(text, params)).rows as never);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Used only while the database is booting, so seed cannot wait on itself. */
export async function sqlDuringBoot<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  return query<T>(text, params);
}

async function ready() {
  cache.dbReady ??= boot().catch((error: unknown) => {
    cache.dbReady = undefined;
    throw error;
  });
  await cache.dbReady;
}

async function boot() {
  if (databaseUrl !== "") {
    cache.dbPool ??= new pg.Pool(poolConfig());
    await migratePg(cache.dbPool);
  } else {
    cache.dbLocal ??= startLocal();
    await cache.dbLocal;
  }
  const { seedIfEmpty } = await import("./seed");
  await seedIfEmpty();
}

async function migratePg(pool: pg.Pool) {
  await pool.query(
    "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
  );
  const done = new Set(
    (await pool.query<{ name: string }>("select name from schema_migrations")).rows.map((r) => r.name),
  );
  const files = await migrationFiles();
  for (const file of files.filter((f) => !done.has(f))) {
    const client = await pool.connect();
    try {
      await client.query("begin");
      // Serverless instances can boot together. The lock makes the second one wait, then skip.
      await client.query("select pg_advisory_xact_lock(724001)");
      const applied = await client.query("select 1 from schema_migrations where name = $1", [file]);
      if (applied.rowCount) {
        await client.query("commit");
        continue;
      }
      await client.query(await readFile(path.join(process.cwd(), "migrations", file), "utf8"));
      await client.query("insert into schema_migrations (name) values ($1)", [file]);
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  }
}

async function startLocal(): Promise<PGlite> {
  const dir = process.env.NODE_ENV === "production" ? undefined : ".pglite";
  const db = new PGlite(dir);
  await db.exec("create table if not exists schema_migrations (name text primary key)");
  const done = new Set(
    (await db.query<{ name: string }>("select name from schema_migrations")).rows.map((r) => r.name),
  );
  const files = await migrationFiles();
  for (const file of files.filter((f) => !done.has(f))) {
    await db.transaction(async (tx) => {
      await tx.exec(await readFile(path.join(process.cwd(), "migrations", file), "utf8"));
      await tx.query("insert into schema_migrations (name) values ($1)", [file]);
    });
  }
  return db;
}

async function migrationFiles() {
  return (await readdir(path.join(process.cwd(), "migrations")).catch(() => []))
    .filter((f) => f.endsWith(".sql"))
    .sort();
}
