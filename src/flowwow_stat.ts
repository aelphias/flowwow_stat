#!/usr/bin/env node
/**
 * Парсер счётчика покупок Flowwow в headless Chrome, отправка в Telegram.
 * Запуск из cron: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer, { type Browser } from "puppeteer";
import { initDb, getLastRecord, saveRecord } from "./db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = "https://flowwow.com/shop/{slug}/?from=product";
const LABELS = /покупки|покупок|покупка|purchases|purchase/i;

function getScriptDir(): string {
  const root = path.join(__dirname, "..");
  return fs.existsSync(path.join(root, "shops.txt")) ? root : __dirname;
}

/** Загружает .env из каталога проекта (если переменные ещё не заданы в process.env) */
function loadEnvIfNeeded(scriptDir: string): void {
  if (process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) return;
  const envPath = path.join(scriptDir, ".env");
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, "utf-8");
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (key === "TELEGRAM_BOT_TOKEN" && !process.env.TELEGRAM_BOT_TOKEN) {
      process.env.TELEGRAM_BOT_TOKEN = value;
    }
    if (key === "TELEGRAM_CHAT_ID" && !process.env.TELEGRAM_CHAT_ID) {
      process.env.TELEGRAM_CHAT_ID = value;
    }
  }
}

function loadShops(scriptDir: string): string[] {
  const p = path.join(scriptDir, "shops.txt");
  const content = fs.readFileSync(p, "utf-8");
  return content
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
}

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

async function fetchPurchasesCount(
  browser: Browser,
  slug: string
): Promise<number> {
  const url = BASE_URL.replace("{slug}", slug);
  const page = await browser.newPage();

  await page.setUserAgent(USER_AGENT);
  await page.setViewport({ width: 1280, height: 800 });
  await page.setExtraHTTPHeaders({
    "Accept-Language": "ru-RU,ru;q=0.9,en;q=0.8",
  });

  try {
    await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });
    await page.waitForSelector(".top-line .evaluation", { timeout: 15000 });
    await new Promise((r) => setTimeout(r, 400));

    const count = await page.evaluate((labelRe) => {
      const re = new RegExp(labelRe, "i");
      const evaluations = document.querySelectorAll(".top-line .evaluation");
      for (const el of evaluations) {
        const text = el.textContent ?? "";
        if (!re.test(text)) continue;
        const back = el.querySelector(".backlight, .text.backlight, span.backlight");
        if (!back) continue;
        const num = (back.textContent ?? "").trim().replace(/\s/g, "");
        const n = parseInt(num, 10);
        if (!Number.isNaN(n)) return n;
      }
      return null;
    }, LABELS.source);

    if (count === null) {
      throw new Error(`Счётчик покупок не найден: ${url}`);
    }
    return count;
  } finally {
    await page.close().catch(() => {});
  }
}

async function sendTelegram(text: string): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    throw new Error(
      "Задайте переменные окружения TELEGRAM_BOT_TOKEN и TELEGRAM_CHAT_ID"
    );
  }
  const url = `https://api.telegram.org/bot${token}/sendMessage`;
  const body = new URLSearchParams({
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: "1",
  }).toString();
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) {
    throw new Error(`Telegram API: ${res.status}`);
  }
}

function formatDate(): string {
  const now = new Date();
  const d = now.getDate().toString().padStart(2, "0");
  const m = (now.getMonth() + 1).toString().padStart(2, "0");
  const y = now.getFullYear();
  const h = now.getHours().toString().padStart(2, "0");
  const min = now.getMinutes().toString().padStart(2, "0");
  return `${d}.${m}.${y} ${h}:${min}`;
}

function formatDateForCsv(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

async function main(): Promise<void> {
  const scriptDir = getScriptDir();
  loadEnvIfNeeded(scriptDir);
  initDb(scriptDir);
  let slugs: string[];
  try {
    slugs = loadShops(scriptDir);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("Файл shops.txt не найден или не читается:", msg);
    process.exit(1);
  }
  if (slugs.length === 0) {
    console.error("Файл shops.txt пуст");
    process.exit(1);
  }

  const results: Array<{
    slug: string;
    count: number | null;
    diff: number | null;
  }> = [];
  const browser = await puppeteer.launch({
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
      "--no-first-run",
      "--disable-blink-features=AutomationControlled",
    ],
    ignoreDefaultArgs: ["--enable-automation"],
  });

  const today = formatDateForCsv(new Date());

  try {
    for (const slug of slugs) {
      try {
        const count = await fetchPurchasesCount(browser, slug);
        
        // Получаем вчерашнюю запись
        const yesterdayRecord = getLastRecord(scriptDir, slug, true);
        let diff: number | null = null;
        
        if (yesterdayRecord) {
          diff = count - yesterdayRecord.count;
        }
        
        // Сохраняем сегодняшнюю запись
        saveRecord(scriptDir, {
          date: today,
          slug,
          count,
        });
        
        results.push({ slug, count, diff });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`Ошибка парсинга ${slug}:`, msg);
        results.push({ slug, count: null, diff: null });
      }
    }
  } finally {
    await browser.close();
  }

  const dateStr = formatDate();
  const lines = ["<b>Flowwow — счётчик покупок</b>", ""];
  for (const { slug, count, diff } of results) {
    if (count !== null) {
      let line = `• ${slug}: <b>${count}</b> покупок`;
      if (diff !== null) {
        const sign = diff >= 0 ? "+" : "";
        line += ` (${sign}${diff} за день)`;
      }
      lines.push(line);
    } else {
      lines.push(`• ${slug}: ошибка`);
    }
  }
  lines.push("", `Проверка: ${dateStr}`);
  const text = lines.join("\n");

  try {
    await sendTelegram(text);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("Ошибка отправки в Telegram:", msg);
    process.exit(2);
  }

  const ok = results.filter((r) => r.count !== null).length;
  console.log(`OK: ${ok}/${results.length} магазинов, отправлено в Telegram`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
