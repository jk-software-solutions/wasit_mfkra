import { existsSync } from "node:fs";
import { mkdir, readFile, stat } from "node:fs/promises";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import process from "node:process";
import pg from "pg";

const execFileAsync = promisify(execFile);
const { Client } = pg;

async function loadEnvFile(filename) {
  const envPath = join(process.cwd(), filename);
  if (!existsSync(envPath)) return;
  const content = await readFile(envPath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const index = trimmed.indexOf("=");
    const key = trimmed.slice(0, index).trim();
    const value = trimmed.slice(index + 1).trim().replace(/^["']|["']$/g, "");
    process.env[key] ??= value;
  }
}

await loadEnvFile(".env.local");
await loadEnvFile(".env.production");

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL is not configured.");
  process.exit(1);
}

const backupDir = process.env.BACKUP_DIR || join(process.cwd(), ".data", "backups");
await mkdir(backupDir, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const output = join(backupDir, `wasit-${stamp}.dump`);
const provider = process.env.BACKUP_PROVIDER || "server-pg-dump";
const storageRegion = process.env.BACKUP_REGION || process.env.HOST_REGION || "server-local";
const pgDump = process.env.PG_DUMP_BIN || "pg_dump";

const client = new Client({
  connectionString: databaseUrl,
  ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : undefined,
});

await client.connect();
// Keep the backup command usable during a rolling deployment where the app
// release may be newer than the database schema migration state.
await client.query(`
  alter table public.admin_backup_runs
    add column if not exists artifact_path text,
    add column if not exists size_bytes bigint
`);
const started = await client.query(
  `insert into admin_backup_runs (provider, storage_region, status, started_at, artifact_path)
   values ($1, $2, 'running', now(), $3)
   returning id`,
  [provider, storageRegion, output],
);
const id = started.rows[0].id;

try {
  await execFileAsync(pgDump, ["--format=custom", "--no-owner", "--no-privileges", "--file", output, databaseUrl], {
    maxBuffer: 1024 * 1024 * 8,
  });
  const info = await stat(output);
  await client.query(
    `update admin_backup_runs
     set status = 'success', finished_at = now(), artifact_path = $2, size_bytes = $3, details = $4
     where id = $1`,
    [id, output, info.size, JSON.stringify({ format: "pg_dump custom" })],
  );
  console.log(`Backup completed: ${output}`);
} catch (error) {
  await client.query(
    `update admin_backup_runs
     set status = 'failed', finished_at = now(), details = $2
     where id = $1`,
    [id, JSON.stringify({ error: error instanceof Error ? error.message : String(error) })],
  );
  console.error("Backup failed.");
  if (error instanceof Error) console.error(error.message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
