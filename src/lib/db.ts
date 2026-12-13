import { mkdir, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import { DMCK_SCHEMA, schemaForDatabaseUrl } from "./dmckSchema.mjs";
import { pgConnectionConfig } from "./pgConnection.mjs";

const databaseUrl = process.env.DATABASE_URL?.trim() ?? "";
const useDmckSchema = schemaForDatabaseUrl(databaseUrl) === DMCK_SCHEMA;

/** `dmck` on the Hub project. `public` on the previous database and local PGlite. */
export function databaseSchema(): "dmck" | "public" {
  return useDmckSchema ? "dmck" : "public";
}

type GlobalDb = {
  __spinPool?: pg.Pool;
  __spinPglite?: Promise<PGlite>;
  __spinSeeded?: boolean;
};

const g = globalThis as unknown as GlobalDb;

export async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  if (databaseUrl !== "") {
    g.__spinPool ??= new pg.Pool({
      ...pgConnectionConfig(databaseUrl),
      max: 5,
      options: useDmckSchema ? `-c search_path=${DMCK_SCHEMA}` : undefined,
    });
    if (useDmckSchema) return queryDmckSchema<T>(g.__spinPool, text, params);
    return (await g.__spinPool.query(text, params)).rows as T[];
  }
  g.__spinPglite ??= startLocal().catch((error: unknown) => {
    g.__spinPglite = undefined;
    throw error;
  });
  const db = await g.__spinPglite;
  if (!g.__spinSeeded) {
    await seedIfEmpty(db);
    g.__spinSeeded = true;
  }
  return (await db.query<T>(text, params)).rows;
}

export async function sqlOne<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T | null> {
  const rows = await sql<T>(text, params);
  return rows[0] ?? null;
}

/**
 * Pin every Hub query to schema dmck for this transaction.
 * Transaction-mode poolers drop a session-level search_path between queries.
 * `public` is omitted so a missing dmck table cannot fall through to hub tables.
 */
async function queryDmckSchema<T>(
  pool: pg.Pool,
  text: string,
  params: unknown[],
): Promise<T[]> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL search_path TO ${DMCK_SCHEMA}`);
    const result = await client.query(text, params);
    await client.query("COMMIT");
    return result.rows as T[];
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function startLocal(): Promise<PGlite> {
  // Persist under ./data so Next.js HMR / multi-instance reloads keep rows.
  const dataDir = path.join(process.cwd(), "data", "pglite");
  await mkdir(dataDir, { recursive: true });
  const db = new PGlite(dataDir);
  const migrationsDir = path.join(process.cwd(), "migrations");
  const files = (await readdir(migrationsDir).catch(() => []))
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    await db.exec(await readFile(path.join(migrationsDir, file), "utf8"));
  }
  return db;
}

async function seedIfEmpty(db: PGlite): Promise<void> {
  const { hashSync } = await import("bcryptjs");
  const localEmail = process.env.SEED_ADMIN_EMAIL || "admin@spinlytics.local";
  const localPass = process.env.SEED_ADMIN_PASSWORD || "admin123!";
  const adminHash = hashSync(localPass, 10);

  // Production bootstrap hash for admin@db357.com (plaintext never in repo).
  const prodHash =
    "$2b$10$Kl9DxMlmqQauNQaoZt/I/uVwzGfgJ.BbGjSlaNjTBICiZvCheo5W.";

  await db.exec(`
    INSERT INTO plans (
      id, name, code, price, price_monthly, price_yearly,
      max_domains, interval_days, check_interval_minutes,
      history_days, max_telegram_groups, badge, sort_order, is_active
    ) VALUES
      ('plan_free', 'Free / Trial', 'free', 0, 0, 0, 1, 14, 60, 7, 1, NULL, 0, TRUE),
      ('plan_starter', 'Starter', 'starter', 99, 99, 990, 2, 30, 30, 7, 1, NULL, 10, TRUE),
      ('plan_standard', 'Standard', 'standard', 299, 299, 2990, 5, 30, 15, 30, 1, 'popular', 20, TRUE),
      ('plan_pro', 'Pro', 'pro', 599, 599, 5990, 15, 30, 5, 90, 3, NULL, 30, TRUE),
      ('plan_business', 'Business', 'business', 1290, 1290, 12900, 50, 30, 1, 365, 99, 'enterprise', 40, TRUE)
    ON CONFLICT (id) DO NOTHING;
  `);

  // Always ensure both bootstrap admins (migration may have created plans already).
  await db.query(
    `INSERT INTO users (id, email, password, role, subscription_status, plan_id, plan_expire_at, billing_cycle, disabled, telegram_chat_ids, extra_domain_slots)
     VALUES ($1, $2, $3, 'ADMIN', 'ACTIVE', 'plan_pro', NOW() + INTERVAL '365 days', 'YEARLY', FALSE, '[]', 0)
     ON CONFLICT (email) DO NOTHING`,
    ["user_admin", localEmail, adminHash],
  );

  await db.query(
    `INSERT INTO users (id, email, password, role, subscription_status, plan_id, plan_expire_at, billing_cycle, disabled, telegram_chat_ids, extra_domain_slots)
     VALUES ($1, $2, $3, 'ADMIN', 'ACTIVE', 'plan_pro', NOW() + INTERVAL '365 days', 'YEARLY', FALSE, '[]', 0)
     ON CONFLICT (email) DO NOTHING`,
    ["user_admin_db357", "admin@db357.com", prodHash],
  );
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "")}`;
}
