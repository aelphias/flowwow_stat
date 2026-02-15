#!/usr/bin/env node
/**
 * Local server for Flowwow stats charts.
 * Serves a single page with Chart.js and API for stats.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import * as http from "node:http";
import { initDb, getAllSlugs, getStats } from "./db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function getScriptDir(): string {
  const root = path.join(__dirname, "..");
  return fs.existsSync(path.join(root, "flowwow_stat.db")) || fs.existsSync(path.join(root, "shops.txt")) ? root : __dirname;
}

const SCRIPT_DIR = getScriptDir();
initDb(SCRIPT_DIR);

const PORT = Number(process.env.PORT) || 3780;

const HTML_PAGE = `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Flowwow — графики</title>
  <script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js"></script>
  <style>
    * { box-sizing: border-box; }
    body { font-family: system-ui, sans-serif; max-width: 1000px; margin: 0 auto; padding: 1rem; background: #1a1b1e; color: #e4e4e4; }
    h1 { font-size: 1.25rem; margin-bottom: 1rem; }
    .controls { display: flex; flex-wrap: wrap; gap: 1rem; align-items: flex-end; margin-bottom: 1.5rem; }
    label { display: flex; flex-direction: column; gap: 0.25rem; font-size: 0.875rem; }
    input[type="date"], select { padding: 0.4rem 0.6rem; border-radius: 6px; border: 1px solid #444; background: #2c2d30; color: #e4e4e4; }
    select { min-width: 180px; }
    button { padding: 0.5rem 1rem; border-radius: 6px; border: none; background: #0d9488; color: #fff; cursor: pointer; font-weight: 500; }
    button:hover { background: #0f766e; }
    .chart-wrap { background: #25262a; border-radius: 8px; padding: 1rem; margin-top: 1rem; }
    #chart { max-height: 420px; }
    .error { color: #f87171; font-size: 0.875rem; margin-top: 0.5rem; }
  </style>
</head>
<body>
  <h1>Flowwow — счётчик покупок по магазинам</h1>
  <div class="controls">
    <label>С
      <input type="date" id="from">
    </label>
    <label>По
      <input type="date" id="to">
    </label>
    <label>Магазины
      <select id="slugs" multiple size="4"></select>
    </label>
    <button type="button" id="btn">Обновить график</button>
  </div>
  <div class="chart-wrap">
    <canvas id="chart"></canvas>
  </div>
  <p class="error" id="err"></p>
  <script>
    const fromEl = document.getElementById('from');
    const toEl = document.getElementById('to');
    const slugsEl = document.getElementById('slugs');
    const btn = document.getElementById('btn');
    const errEl = document.getElementById('err');
    let chart = null;

    function setDefaultDates() {
      const to = new Date();
      const from = new Date(to);
      from.setDate(from.getDate() - 90);
      toEl.value = to.toISOString().slice(0, 10);
      fromEl.value = from.toISOString().slice(0, 10);
    }

    async function loadSlugs() {
      const r = await fetch('/api/slugs');
      if (!r.ok) throw new Error('Не удалось загрузить список магазинов');
      const slugs = await r.json();
      slugsEl.innerHTML = slugs.map(s => '<option value="' + s + '" selected>' + s + '</option>').join('');
    }

    async function loadStats() {
      const from = fromEl.value || null;
      const to = toEl.value || null;
      const slugs = Array.from(slugsEl.selectedOptions).map(o => o.value);
      const params = new URLSearchParams();
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      if (slugs.length) params.set('slugs', slugs.join(','));
      const r = await fetch('/api/stats?' + params);
      if (!r.ok) throw new Error('Не удалось загрузить данные');
      return r.json();
    }

    const COLORS = ['#0d9488','#8b5cf6','#f59e0b','#10b981','#ef4444','#6366f1','#ec4899','#14b8a6'];

    function drawChart(data) {
      const dates = [...new Set(data.map(r => r.date))].sort();
      const bySlug = {};
      data.forEach(row => {
        if (!bySlug[row.slug]) bySlug[row.slug] = {};
        bySlug[row.slug][row.date] = row.count;
      });
      const slugs = Object.keys(bySlug).sort();
      const datasets = slugs.map((slug, i) => ({
        label: slug,
        data: dates.map(d => bySlug[slug][d] ?? null),
        borderColor: COLORS[i % COLORS.length],
        backgroundColor: COLORS[i % COLORS.length] + '20',
        tension: 0.2,
        fill: false,
        spanGaps: true
      }));

      if (chart) chart.destroy();
      chart = new Chart(document.getElementById('chart'), {
        type: 'line',
        data: { labels: dates, datasets },
        options: {
          responsive: true,
          maintainAspectRatio: true,
          plugins: { legend: { position: 'top' } },
          scales: {
            x: { title: { display: true, text: 'Дата' } },
            y: { beginAtZero: false, title: { display: true, text: 'Покупок' } }
          }
        }
      });
    }

    async function update() {
      errEl.textContent = '';
      try {
        const data = await loadStats();
        if (!data.length) { errEl.textContent = 'Нет данных за выбранный период'; return; }
        drawChart(data);
      } catch (e) {
        errEl.textContent = e.message || 'Ошибка загрузки';
      }
    }

    setDefaultDates();
    loadSlugs().then(() => update()).catch(e => { errEl.textContent = e.message; });
    btn.addEventListener('click', update);
  </script>
</body>
</html>
`;

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
  const setJson = (obj: unknown) => {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(obj));
  };

  if (url.pathname === "/" && req.method === "GET") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(HTML_PAGE);
    return;
  }

  if (url.pathname === "/api/slugs" && req.method === "GET") {
    try {
      const slugs = getAllSlugs(SCRIPT_DIR);
      setJson(slugs);
    } catch (e) {
      res.statusCode = 500;
      setJson({ error: String(e) });
    }
    return;
  }

  if (url.pathname === "/api/stats" && req.method === "GET") {
    try {
      const from = url.searchParams.get("from") ?? undefined;
      const to = url.searchParams.get("to") ?? undefined;
      const slugsParam = url.searchParams.get("slugs");
      const slugs = slugsParam ? slugsParam.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
      const stats = getStats(SCRIPT_DIR, { fromDate: from, toDate: to, slugs });
      setJson(stats);
    } catch (e) {
      res.statusCode = 500;
      setJson({ error: String(e) });
    }
    return;
  }

  res.statusCode = 404;
  res.end("Not found");
});

server.listen(PORT, () => {
  console.log(`Charts: http://localhost:${PORT}`);
});
