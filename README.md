# Flowwow Stat — счётчик покупок в Telegram

Скрипт открывает страницы магазинов Flowwow в **headless Chrome** (Puppeteer), забирает счётчик покупок из DOM и отправляет сводку в Telegram. Список магазинов задаётся в `shops.txt`. Рассчитан на запуск по cron (в т.ч. на RHEL).

## Список магазинов (shops.txt)

В корне проекта должен лежать файл **shops.txt**: одна строка — один слаг магазина (URL: `https://flowwow.com/shop/<слаг>/?from=product`). Строки с `#` и пустые игнорируются.

## Требования

- Node.js 18+
- Chromium (Puppeteer скачивает свой при `npm install`; на RHEL могут понадобиться зависимости: `yum install -y chromium chromium-headless` или использование системного Chrome через `PUPPETEER_EXECUTABLE_PATH`)

## Настройка Telegram

1. Создайте бота через [@BotFather](https://t.me/BotFather), получите **токен**.
2. Узнайте **chat_id** (напишите боту и откройте `https://api.telegram.org/bot<TOKEN>/getUpdates`).
3. Переменные окружения: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`.  
   Можно задать их в терминале (`export TELEGRAM_BOT_TOKEN=...`) или положить в файл **.env** в корне проекта (скрипт подхватит их при запуске):
   ```
   TELEGRAM_BOT_TOKEN=ваш_токен
   TELEGRAM_CHAT_ID=ваш_chat_id
   ```
   Файл `.env` в git не коммитить.

## Установка и запуск

```bash
cd /path/to/flowwow_stat
npm install
npm run build

# либо export в терминале, либо создайте .env (см. выше)
npm start
```

Без сборки (через tsx):

```bash
npm run run
```

## Запуск по cron (RHEL) в 00:00 по Москве (GMT+3)

1. Разместите проект (включая `shops.txt`, `dist/`, `node_modules/`) в каталоге, например `/opt/flowwow_stat/`.
2. Файл с переменными (не коммитьте в git):

   ```bash
   # /opt/flowwow_stat/env.sh
   export TELEGRAM_BOT_TOKEN="ваш_токен"
   export TELEGRAM_CHAT_ID="ваш_chat_id"
   ```

3. Crontab (`crontab -e`):

   **Вариант A** — таймзона сервера Europe/Moscow:

   ```cron
   0 0 * * * . /opt/flowwow_stat/env.sh && /usr/bin/node /opt/flowwow_stat/dist/flowwow_stat.js >> /var/log/flowwow_stat.log 2>&1
   ```

   **Вариант B** — сервер в UTC (21:00 UTC = 00:00 Москва):

   ```cron
   0 21 * * * TZ=Europe/Moscow . /opt/flowwow_stat/env.sh && /usr/bin/node /opt/flowwow_stat/dist/flowwow_stat.js >> /var/log/flowwow_stat.log 2>&1
   ```

Подставьте свои пути и при необходимости укажите полный путь к `node`.

## Коды выхода

- `0` — успех.
- `1` — ошибка чтения `shops.txt` или парсинга страницы.
- `2` — ошибка отправки в Telegram.

В лог пишется stdout/stderr; по коду выхода можно настроить алерты.

## Хранение данных (SQLite)

История счётчиков хранится в **SQLite** (`flowwow_stat.db` в корне проекта). Одна запись — одна дата и один магазин (slug + count). Данные накапливаются месяцами по всем магазинам из `shops.txt`.

- При первом запуске с уже существующим `history.csv` его содержимое один раз импортируется в БД (если таблица пуста).
- Файл `flowwow_stat.db` в git не коммитить.

### API для Telegram-бота и локального сайта с графиками

Модуль `src/db.ts` (после сборки — `dist/db.js`) экспортирует:

- **`initDb(scriptDir)`** — открыть/создать БД (вызвать один раз в начале).
- **`getLastRecord(scriptDir, slug, useYesterday?)`** — последняя запись по магазину или вчерашняя (для прироста).
- **`saveRecord(scriptDir, record)`** — сохранить/обновить запись `{ date, slug, count }`.
- **`getHistoryForSlug(scriptDir, slug, fromDate?, toDate?)`** — история по одному магазину за период (для графика).
- **`getAllSlugs(scriptDir)`** — список всех slug’ов, по которым есть данные.
- **`getStats(scriptDir, { fromDate?, toDate?, slugs? })`** — все записи за период (опционально по списку магазинов) — для сводных графиков и экспорта.

Формат дат: `YYYY-MM-DD`. Пример использования в боте или сайте:

```ts
import { initDb, getHistoryForSlug, getStats } from "./dist/db.js";
const scriptDir = "/path/to/flowwow_stat";
initDb(scriptDir);
const history = getHistoryForSlug(scriptDir, "myshop", "2026-01-01", "2026-02-15");
const all = getStats(scriptDir, { fromDate: "2026-01-01", toDate: "2026-02-15" });
```

### Локальный сайт с графиками

Сервер отдаёт одну страницу с графиками (Chart.js) по данным из SQLite:

```bash
npm run build
npm run charts
```

Открой в браузере: **http://localhost:3780**. Можно задать период (С/По) и выбрать магазины (несколько — мультиселект). Порт меняется через переменную окружения: `PORT=3000 npm run charts`.
