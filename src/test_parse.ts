#!/usr/bin/env node
/**
 * Тест парсинга счётчика покупок Flowwow
 */

import puppeteer from "puppeteer";

const BASE_URL = "https://flowwow.com/shop/{slug}/?from=product";
const LABELS = /покупки|покупок|покупка|purchases|purchase/i;

async function testParse(slug: string): Promise<void> {
  const url = BASE_URL.replace("{slug}", slug);
  console.log(`Открываю: ${url}`);

  const browser = await puppeteer.launch({
    headless: false, // Показываем браузер для отладки
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });

  const page = await browser.newPage();
  try {
    await page.setExtraHTTPHeaders({
      "Accept-Language": "ru-RU,ru;q=0.9,en;q=0.8",
    });

    console.log("Загружаю страницу...");
    await page.goto(url, {
      waitUntil: "networkidle2",
      timeout: 30000,
    });

    console.log("Жду появления .top-line...");
    await page.waitForSelector(".top-line", { timeout: 10000 }).catch(() => {
      console.log("⚠️ .top-line не найден, продолжаю...");
    });

    // Сохраняем HTML для отладки
    const html = await page.content();
    const htmlSnippet = html.substring(0, 5000);
    console.log("\n=== Первые 5000 символов HTML ===");
    console.log(htmlSnippet);
    console.log("\n=== Конец HTML фрагмента ===\n");

    // Проверяем наличие элементов
    const topLineExists = await page.$(".top-line");
    const evaluations = await page.$$(".top-line .evaluation");
    const backlights = await page.$$(".backlight, .text.backlight, span.backlight");

    console.log(`✓ .top-line найден: ${topLineExists !== null}`);
    console.log(`✓ .evaluation найдено: ${evaluations.length}`);
    console.log(`✓ .backlight найдено: ${backlights.length}`);

    if (evaluations.length > 0) {
      console.log("\n=== Содержимое .evaluation блоков ===");
      for (let i = 0; i < evaluations.length; i++) {
        const text = await page.evaluate((el) => el.textContent, evaluations[i]);
        const html = await page.evaluate((el) => el.innerHTML, evaluations[i]);
        console.log(`\n[${i}] textContent: ${text}`);
        console.log(`[${i}] innerHTML: ${html}`);
      }
    }

    // Пробуем найти число покупок
    console.log("\n=== Поиск счётчика покупок ===");
    const count = await page.evaluate((labelRe) => {
      const re = new RegExp(labelRe, "i");
      const evaluations = document.querySelectorAll(".top-line .evaluation");
      console.log(`Найдено .evaluation: ${evaluations.length}`);
      
      for (let i = 0; i < evaluations.length; i++) {
        const el = evaluations[i];
        const text = el.textContent ?? "";
        console.log(`[${i}] text: "${text}"`);
        if (!re.test(text)) continue;
        
        const back = el.querySelector(".backlight, .text.backlight, span.backlight");
        console.log(`[${i}] .backlight найден: ${back !== null}`);
        if (back) {
          const num = (back.textContent ?? "").trim().replace(/\s/g, "");
          console.log(`[${i}] число из .backlight: "${num}"`);
          const n = parseInt(num, 10);
          if (!Number.isNaN(n)) return n;
        }
        
        // Запас: ищем любое число в этом блоке
        const allNumbers = text.match(/\d+/g);
        console.log(`[${i}] все числа в тексте:`, allNumbers);
        if (allNumbers && allNumbers.length > 0) {
          const n = parseInt(allNumbers[allNumbers.length - 1], 10);
          if (!Number.isNaN(n)) return n;
        }
      }
      return null;
    }, LABELS.source);

    if (count === null) {
      console.error("\n❌ Счётчик покупок не найден!");
      
      // Пробуем найти "покупки" или "purchases" в тексте страницы
      const pageText = await page.evaluate(() => document.body.textContent);
      const purchaseIndex = pageText.toLowerCase().search(/покупки|purchases/);
      if (purchaseIndex !== -1) {
        const snippet = pageText.substring(Math.max(0, purchaseIndex - 100), purchaseIndex + 100);
        console.log("\n=== Найдено 'покупки/purchases' в тексте ===");
        console.log(snippet);
      } else {
        console.log("\n⚠️ 'покупки' или 'purchases' не найдены в тексте страницы");
      }
    } else {
      console.log(`\n✅ Найдено покупок: ${count}`);
    }

    // Ждём 5 секунд, чтобы можно было посмотреть в браузере
    console.log("\n⏳ Жду 5 секунд (браузер открыт для просмотра)...");
    await new Promise((resolve) => setTimeout(resolve, 5000));
  } finally {
    await browser.close();
  }
}

const slug = process.argv[2] || "elesbakery";
testParse(slug).catch((err) => {
  console.error("Ошибка:", err);
  process.exit(1);
});
