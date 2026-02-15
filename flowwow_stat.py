#!/usr/bin/env python3
"""
Парсер счётчика покупок магазина Flowwow и отправка в Telegram.
Запуск из cron: установи TELEGRAM_BOT_TOKEN и TELEGRAM_CHAT_ID.
"""

import os
import re
import sys
from datetime import datetime
from urllib.request import Request, urlopen
from urllib.error import URLError, HTTPError

BASE_URL = "https://flowwow.com/shop/{slug}/?from=product"
# 1) Блок evaluation → span.text.backlight + покупки/purchases (RU/EN)
PURCHASES_RE = re.compile(
    r'<div\s+class="evaluation"[^>]*>[\s\S]*?'
    r'<span\s+class="text\s+backlight"[^>]*>\s*(\d+)\s*</span>[\s\S]*?'
    r'(?:покупки|покупок|покупка|purchases|purchase)',
    re.IGNORECASE,
)
# 2) Запас: число и слово через пробелы (в одной текстовой строке)
PURCHASES_FALLBACK_RE = re.compile(
    r"(\d+)\s+(?:покупки|покупок|покупка|purchases|purchase)\b",
    re.IGNORECASE,
)
# 3) Запас: между числом и словом могут быть теги — ищем слово, затем число перед ним
PURCHASES_LABEL_RE = re.compile(
    r"(?:покупки|покупок|покупка|purchases|purchase)\b",
    re.IGNORECASE,
)
# Любая последовательность цифр (для поиска последнего числа перед меткой)
ANY_NUMBER_RE = re.compile(r"\d+")


def load_shops(path: str = "shops.txt"):
    """Читает список слагов магазинов из файла (один слаг на строку)."""
    with open(path, "r", encoding="utf-8") as f:
        return [
            line.strip() for line in f
            if line.strip() and not line.lstrip().startswith("#")
        ]


def fetch_purchases_count(slug: str) -> int:
    """Загружает страницу магазина и извлекает счётчик покупок."""
    url = BASE_URL.format(slug=slug)
    req = Request(
        url,
        headers={
            "User-Agent": "FlowwowStat/1.0 (cron)",
            "Accept-Language": "ru-RU,ru;q=0.9,en;q=0.8",
        },
    )
    with urlopen(req, timeout=30) as resp:
        html = resp.read().decode("utf-8", errors="replace")
    m = PURCHASES_RE.search(html)
    if not m:
        m = PURCHASES_FALLBACK_RE.search(html)
    if not m:
        # Между числом и словом могут быть теги: ищем "покупки"/"purchases", берём последнее число перед ним
        label_match = PURCHASES_LABEL_RE.search(html)
        if label_match:
            chunk = html[max(0, label_match.start() - 500) : label_match.start()]
            numbers = ANY_NUMBER_RE.findall(chunk)
            if numbers:
                m = type("Match", (), {"group": lambda self, i: numbers[-1]})()

    if not m:
        if os.environ.get("FLOWWOW_DEBUG_HTML"):
            path = os.path.join(os.path.dirname(__file__) or ".", "debug_last.html")
            with open(path, "w", encoding="utf-8") as f:
                f.write(html)
            raise ValueError(f"Счётчик покупок не найден: {url} (HTML сохранён в {path})")
        raise ValueError(f"Счётчик покупок не найден: {url}")
    return int(m.group(1))


def send_telegram(text: str) -> None:
    """Отправляет сообщение в Telegram через Bot API."""
    token = os.environ.get("TELEGRAM_BOT_TOKEN")
    chat_id = os.environ.get("TELEGRAM_CHAT_ID")
    if not token or not chat_id:
        raise ValueError(
            "Задайте переменные окружения TELEGRAM_BOT_TOKEN и TELEGRAM_CHAT_ID"
        )
    url = f"https://api.telegram.org/bot{token}/sendMessage"
    data = f"chat_id={chat_id}&text={text}&parse_mode=HTML&disable_web_page_preview=1"
    req = Request(
        url,
        data=data.encode("utf-8"),
        method="POST",
        headers={
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": "FlowwowStat/1.0",
        },
    )
    with urlopen(req, timeout=15) as resp:
        if resp.status != 200:
            raise RuntimeError(f"Telegram API вернул статус {resp.status}")


def main():
    script_dir = os.path.dirname(os.path.abspath(__file__))
    shops_path = os.path.join(script_dir, "shops.txt")
    try:
        slugs = load_shops(shops_path)
    except FileNotFoundError:
        print(f"Файл не найден: {shops_path}", file=sys.stderr)
        sys.exit(1)
    if not slugs:
        print("Файл shops.txt пуст", file=sys.stderr)
        sys.exit(1)

    results = []
    for slug in slugs:
        try:
            count = fetch_purchases_count(slug)
            results.append((slug, count))
        except (URLError, HTTPError, ValueError) as e:
            print(f"Ошибка парсинга {slug}: {e}", file=sys.stderr)
            results.append((slug, None))

    now = datetime.now()
    date_str = now.strftime("%d.%m.%Y %H:%M")

    lines = ["<b>Flowwow — счётчик покупок</b>", ""]
    for slug, count in results:
        if count is not None:
            lines.append(f"• {slug}: <b>{count}</b> покупок")
        else:
            lines.append(f"• {slug}: ошибка")
    lines.extend(["", f"Проверка: {date_str}"])
    text = "\n".join(lines)

    try:
        send_telegram(text)
    except (URLError, HTTPError, ValueError, RuntimeError) as e:
        print(f"Ошибка отправки в Telegram: {e}", file=sys.stderr)
        sys.exit(2)

    ok = sum(1 for _, c in results if c is not None)
    print(f"OK: {ok}/{len(results)} магазинов, отправлено в Telegram")


if __name__ == "__main__":
    main()
