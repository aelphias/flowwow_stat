/**
 * SQLite store for Flowwow stats: multiple stores, months of history.
 * ACID: WAL mode, explicit transactions for writes, constraints.
 */

import Database from "better-sqlite3";
import * as fs from "node:fs";
import * as path from "node:path";

export interface StatRow {
  slug: string;
  date: string; // YYYY-MM-DD
  count: number;
  created_at?: string;
}

export interface StatRecord {
  date: string;
  slug: string;
  count: number;
}

let db: InstanceType<typeof Database> | null = null;

function getDbPath(scriptDir: string): string {
  return path.join(scriptDir, "flowwow_stat.db");
}

/** Date format YYYY-MM-DD for CHECK constraint */
const DATE_PATTERN = "[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]";

/**
 * ACID-oriented schema:
 * - WAL mode: durable writes, concurrent reads
 * - PRIMARY KEY (slug, date): uniqueness + index
 * - CHECK: date format and count >= 0
 * - All multi-step writes in transactions
 */
const SCHEMA = `
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS stats (
    slug TEXT NOT NULL CHECK(length(slug) > 0 AND length(slug) <= 256),
    date TEXT NOT NULL CHECK(date GLOB '${DATE_PATTERN}'),
    count INTEGER NOT NULL CHECK(count >= 0),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (slug, date)
  );

  CREATE INDEX IF NOT EXISTS idx_stats_date ON stats(date);
  CREATE INDEX IF NOT EXISTS idx_stats_slug ON stats(slug);
`;

/**
 * Open or create DB and ensure schema. Call once at startup (scriptDir = project root).
 */
export function initDb(scriptDir: string): void {
  if (db) return;
  const dbPath = getDbPath(scriptDir);
  db = new Database(dbPath);

  db.exec(SCHEMA);

  const csvPath = path.join(scriptDir, "history.csv");
  if (fs.existsSync(csvPath)) {
    const count = db.prepare("SELECT COUNT(*) as c FROM stats").get() as { c: number };
    if (count.c === 0) {
      const insert = db.prepare(
        "INSERT OR REPLACE INTO stats (slug, date, count) VALUES (?, ?, ?)"
      );
      const importMany = db.transaction((lines: unknown) => {
        const arr = lines as string[];
        for (let i = 1; i < arr.length; i++) {
            const [date, slug, countStr] = arr[i].split(",");
          if (!date?.trim() || !slug?.trim() || !countStr?.trim()) continue;
          const n = parseInt(countStr.trim(), 10);
          if (Number.isNaN(n) || n < 0) continue;
          const d = date.trim();
          const s = slug.trim();
          if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
          insert.run(s, d, n);
        }
      });
      const content = fs.readFileSync(csvPath, "utf-8");
      importMany(content.trim().split("\n"));
    }
  }
}

function getDb(): InstanceType<typeof Database> {
  if (!db) throw new Error("DB not initialized: call initDb(scriptDir) first");
  return db;
}

/**
 * Save or replace stat for (slug, date). Single-statement upsert is atomic.
 */
export function saveRecord(scriptDir: string, record: StatRecord): void {
  initDb(scriptDir);
  const database = getDb();
  database
    .prepare(
      `INSERT INTO stats (slug, date, count) VALUES (?, ?, ?)
       ON CONFLICT(slug, date) DO UPDATE SET count = excluded.count, created_at = datetime('now')`
    )
    .run(record.slug, record.date, record.count);
}

/**
 * Get record for a slug on a specific date, or latest before that date.
 * If useYesterday=true, returns record for yesterday's date if present.
 */
export function getLastRecord(
  scriptDir: string,
  slug: string,
  useYesterday: boolean = false
): StatRecord | null {
  initDb(scriptDir);
  const database = getDb();

  if (useYesterday) {
    const yesterday = formatDateYMD(yesterdayDate());
    const row = database
      .prepare("SELECT slug, date, count FROM stats WHERE slug = ? AND date = ?")
      .get(slug, yesterday) as StatRow | undefined;
    if (row) return { date: row.date, slug: row.slug, count: row.count };
  }

  const row = database
    .prepare(
      "SELECT slug, date, count FROM stats WHERE slug = ? ORDER BY date DESC LIMIT 1"
    )
    .get(slug) as StatRow | undefined;
  if (!row) return null;
  return { date: row.date, slug: row.slug, count: row.count };
}

/**
 * History for one store: all (date, count) in range, ordered by date.
 */
export function getHistoryForSlug(
  scriptDir: string,
  slug: string,
  fromDate?: string, // YYYY-MM-DD
  toDate?: string
): StatRecord[] {
  initDb(scriptDir);
  const database = getDb();
  let sql = "SELECT slug, date, count FROM stats WHERE slug = ?";
  const args: (string | number)[] = [slug];
  if (fromDate) {
    sql += " AND date >= ?";
    args.push(fromDate);
  }
  if (toDate) {
    sql += " AND date <= ?";
    args.push(toDate);
  }
  sql += " ORDER BY date ASC";
  const rows = database.prepare(sql).all(...args) as StatRow[];
  return rows.map((r) => ({ date: r.date, slug: r.slug, count: r.count }));
}

/**
 * All stores: list of slugs that have at least one stat.
 */
export function getAllSlugs(scriptDir: string): string[] {
  initDb(scriptDir);
  const database = getDb();
  const rows = database
    .prepare("SELECT DISTINCT slug FROM stats ORDER BY slug")
    .all() as { slug: string }[];
  return rows.map((r) => r.slug);
}

/**
 * All stats in date range (for charts / export). Optional slug filter.
 */
export function getStats(
  scriptDir: string,
  options: {
    fromDate?: string;
    toDate?: string;
    slugs?: string[];
  } = {}
): StatRecord[] {
  initDb(scriptDir);
  const database = getDb();
  let sql = "SELECT slug, date, count FROM stats WHERE 1=1";
  const args: (string | number)[] = [];
  if (options.fromDate) {
    sql += " AND date >= ?";
    args.push(options.fromDate);
  }
  if (options.toDate) {
    sql += " AND date <= ?";
    args.push(options.toDate);
  }
  if (options.slugs?.length) {
    sql += ` AND slug IN (${options.slugs.map(() => "?").join(",")})`;
    args.push(...options.slugs);
  }
  sql += " ORDER BY slug, date ASC";
  const rows = database.prepare(sql).all(...args) as StatRow[];
  return rows.map((r) => ({ date: r.date, slug: r.slug, count: r.count }));
}

/**
 * Close DB (e.g. before process exit). Optional.
 */
export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}

function formatDateYMD(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function yesterdayDate(): Date {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return d;
}
