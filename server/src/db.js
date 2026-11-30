import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === "false"
    ? false
    : process.env.NODE_ENV === "production"
      ? { rejectUnauthorized: true }
      : false,
});

export async function initializeDatabase() {
  const schemaUrl = new URL("../db/init.sql", import.meta.url);
  const schema = await readFile(fileURLToPath(schemaUrl), "utf8");
  await pool.query("CREATE EXTENSION IF NOT EXISTS pg_trgm");
  await pool.query(schema);
}
