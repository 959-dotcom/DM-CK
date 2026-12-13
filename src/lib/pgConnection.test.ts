import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import pg from "pg";
import { pgConnectionConfig } from "./pgConnection.mjs";

const SINGAPORE_POOLER =
  "postgresql://postgres.ugtwqpfqnvbdcgvkftht:p%40ss%2Fword@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=require";
const SINGAPORE_DIRECT =
  "postgresql://postgres:secret@db.ugtwqpfqnvbdcgvkftht.supabase.co:5432/postgres?sslmode=require&application_name=dmck";

function negotiatedSsl(config: pg.ClientConfig) {
  const client = new pg.Client(config);
  return client.connectionParameters.ssl;
}

describe("pg connection ssl", () => {
  it("strips sslmode and disables certificate verification for the Supabase pooler", () => {
    const config = pgConnectionConfig(SINGAPORE_POOLER);
    assert.equal(
      config.connectionString,
      "postgresql://postgres.ugtwqpfqnvbdcgvkftht:p%40ss%2Fword@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres",
    );
    assert.deepEqual(config.ssl, { rejectUnauthorized: false });
    assert.equal(negotiatedSsl(config) && (negotiatedSsl(config) as { rejectUnauthorized?: boolean }).rejectUnauthorized, false);
  });

  it("keeps other query params on a direct Supabase URL", () => {
    const config = pgConnectionConfig(`  ${SINGAPORE_DIRECT}  `);
    assert.equal(
      config.connectionString,
      "postgresql://postgres:secret@db.ugtwqpfqnvbdcgvkftht.supabase.co:5432/postgres?application_name=dmck",
    );
    assert.deepEqual(config.ssl, { rejectUnauthorized: false });
  });

  it("relaxes sslmode=require on any host, and leaves verify-full and local URLs alone", () => {
    const required = pgConnectionConfig(
      "postgresql://spin:secret@db.example.com:5432/app?foo=1&sslmode=require&bar=2",
    );
    assert.equal(required.connectionString, "postgresql://spin:secret@db.example.com:5432/app?foo=1&bar=2");
    assert.deepEqual(required.ssl, { rejectUnauthorized: false });

    const verified = "postgresql://spin:secret@db.example.com:5432/app?sslmode=verify-full";
    assert.deepEqual(pgConnectionConfig(verified), { connectionString: verified });

    const local = "postgresql://spin:secret@localhost:5432/spinlytics";
    assert.deepEqual(pgConnectionConfig(local), { connectionString: local });

    const disabled =
      "postgresql://postgres.ugtwqpfqnvbdcgvkftht:secret@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=disable";
    assert.deepEqual(pgConnectionConfig(disabled), { connectionString: disabled });
  });

  it("still encrypts a Supabase URL that has no sslmode", () => {
    const url =
      "postgresql://postgres.ugtwqpfqnvbdcgvkftht:secret@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres";
    const config = pgConnectionConfig(url);
    assert.equal(config.connectionString, url);
    assert.deepEqual(config.ssl, { rejectUnauthorized: false });
  });

  it("proves an explicit ssl option is ignored while sslmode=require stays on the URL", () => {
    const overwritten = negotiatedSsl({
      connectionString: SINGAPORE_POOLER,
      ssl: { rejectUnauthorized: false },
    });
    assert.notEqual(
      overwritten && typeof overwritten === "object" ? overwritten.rejectUnauthorized : overwritten,
      false,
    );
    const pool = new pg.Pool({ ...pgConnectionConfig(SINGAPORE_POOLER), max: 1 });
    try {
      const fromPool = negotiatedSsl(pool.options);
      assert.equal(fromPool && typeof fromPool === "object" ? fromPool.rejectUnauthorized : undefined, false);
      assert.equal(String(pool.options.connectionString).includes("sslmode"), false);
    } finally {
      void pool.end();
    }
  });
});

describe("pg clients use the shared ssl config", () => {
  it("routes db, migrate, and seed through pgConnectionConfig", async () => {
    const files = ["src/lib/db.ts", "scripts/migrate.mjs", "scripts/seed.mjs"];
    for (const file of files) {
      const source = await readFile(new URL(`../../${file}`, import.meta.url), "utf8");
      assert.match(source, /pgConnectionConfig\(/);
      assert.doesNotMatch(source, /connectionString:/);
    }
  });
});
