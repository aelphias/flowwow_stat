/**
 * Хранение истории счётчиков в CSV
 */

import * as fs from "node:fs";
import * as path from "node:path";

export interface Record {
  date: string; // YYYY-MM-DD
  slug: string;
  count: number;
}

const CSV_HEADER = "date,slug,count\n";

function getCsvPath(scriptDir: string): string {
  return path.join(scriptDir, "history.csv");
}

function parseDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function formatDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getYesterdayDate(): Date {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return d;
}

/**
 * Читает все записи из CSV
 */
export function readHistory(scriptDir: string): Record[] {
  const csvPath = getCsvPath(scriptDir);
  if (!fs.existsSync(csvPath)) {
    return [];
  }
  const content = fs.readFileSync(csvPath, "utf-8");
  const lines = content.trim().split("\n");
  if (lines.length <= 1) return [];
  
  const records: Record[] = [];
  for (let i = 1; i < lines.length; i++) {
    const [date, slug, countStr] = lines[i].split(",");
    if (!date || !slug || !countStr) continue;
    const count = parseInt(countStr, 10);
    if (Number.isNaN(count)) continue;
    records.push({ date, slug, count });
  }
  return records;
}

/**
 * Получает последнюю запись для магазина (или вчерашнюю, если указано)
 */
export function getLastRecord(
  scriptDir: string,
  slug: string,
  useYesterday: boolean = false
): Record | null {
  const records = readHistory(scriptDir);
  const filtered = records.filter((r) => r.slug === slug);
  if (filtered.length === 0) return null;
  
  if (useYesterday) {
    const yesterday = formatDate(getYesterdayDate());
    const yesterdayRecord = filtered.find((r) => r.date === yesterday);
    if (yesterdayRecord) return yesterdayRecord;
  }
  
  // Берём последнюю запись (самую свежую дату)
  filtered.sort((a, b) => {
    const dateA = parseDate(a.date);
    const dateB = parseDate(b.date);
    return dateB.getTime() - dateA.getTime();
  });
  return filtered[0];
}

/**
 * Сохраняет новую запись в CSV (добавляет строку)
 */
export function saveRecord(scriptDir: string, record: Record): void {
  const csvPath = getCsvPath(scriptDir);
  const line = `${record.date},${record.slug},${record.count}\n`;
  
  if (!fs.existsSync(csvPath)) {
    fs.writeFileSync(csvPath, CSV_HEADER + line, "utf-8");
  } else {
    // Проверяем, нет ли уже записи на эту дату для этого магазина
    const records = readHistory(scriptDir);
    const exists = records.some(
      (r) => r.date === record.date && r.slug === record.slug
    );
    if (!exists) {
      fs.appendFileSync(csvPath, line, "utf-8");
    } else {
      // Обновляем существующую запись
      const updated = records.map((r) =>
        r.date === record.date && r.slug === record.slug ? record : r
      );
      const content = CSV_HEADER + updated.map((r) => `${r.date},${r.slug},${r.count}\n`).join("");
      fs.writeFileSync(csvPath, content, "utf-8");
    }
  }
}
