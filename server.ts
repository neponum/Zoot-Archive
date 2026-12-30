import express from "express";
import path from "path";
import rateLimit from "express-rate-limit";
import fs from "fs";
import dns from "dns";
import { config } from "./server/config.js";
import proxyRoutes from "./server/routes/proxy.js";
import bugRoutes from "./server/routes/bug.js";
import submitRoutes from "./server/routes/submit.js";

dns.setDefaultResultOrder("ipv4first");

// Предупреждение о незакрытых уязвимостях Node.js (релиз безопасности 21.10.2026).
// Подробности и список исправленных версий — docs/SECURITY.md, раздел 7.
const PATCHED_NODE: Record<number, string> = { 22: '22.23.4', 24: '24.22.1', 26: '26.12.1' };
const nodeVersion = process.versions.node;
{
  const [maj, min, pat] = nodeVersion.split('.').map(Number);
  const required = PATCHED_NODE[maj];
  const outdated = required
    ? (() => {
        const [rMaj, rMin, rPat] = required.split('.').map(Number);
        return maj < rMaj || (maj === rMaj && (min < rMin || (min === rMin && pat < rPat)));
      })()
    : false;
  if (outdated) {
    console.warn(
      `[SECURITY] Node.js ${nodeVersion} содержит неисправленные уязвимости ` +
      `(CVE-2026-105483, CVE-2026-106069, CVE-2026-111497 и др.). Требуется ${required} или новее.`
    );
  }
}

process.on('uncaughtException', (err: any) => {
  // Suppress undici / stream termination disconnect errors
  if (err?.message?.includes('terminated') || err?.name === 'TypeError') {
    console.warn('Caught network stream termination:', err.message);
  } else {
    console.error('Uncaught Exception:', err);
  }
});

process.on('unhandledRejection', (reason: any) => {
  console.warn('Unhandled Promise Rejection:', reason?.message || reason);
});

async function startServer() {
  const app = express();
  // Порт задаётся переменной окружения: локально порт 3000 может быть занят
  // (например, контейнером Docker), и раньше сервер просто падал с EADDRINUSE.
  const PORT = Number(process.env.PORT) || 3000;

  // Trust proxy to get correct client IP behind reverse proxy
  app.set('trust proxy', 1);

  // Custom Security Headers middleware
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-XSS-Protection", "1; mode=block");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-Download-Options", "noopen");
    res.setHeader("X-DNS-Prefetch-Control", "off");
    next();
  });

  // Глобальный лимитер — страховка от флуда в проде и только для API:
  // статика (в dev это вообще каждый ассет) не должна съедать квоту,
  // иначе обычное тестирование упирается в «Too many requests».
  const distPath = path.join(process.cwd(), 'dist');
  const hasBuiltApp = fs.existsSync(path.join(distPath, 'index.html'));
  const isDev = process.env.NODE_ENV === 'development' || !hasBuiltApp;

  if (!isDev) {
    const globalLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 3000,
      standardHeaders: true,
      legacyHeaders: false,
      skip: (req) => !req.path.startsWith('/api'),
      message: { error: 'Too many requests from this IP, please try again later' }
    });
    app.use(globalLimiter);
  }

  app.use(express.json({ limit: '2mb' }));
  // Ошибку разбора/размера тела API должен возвращать JSON-ом, а не
  // HTML-страницей Express: иначе клиент показывает «JSON.parse ...».
  app.use((err: any, _req: any, res: any, next: any) => {
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Слишком большой отчёт — попробуйте короче.' });
    }
    if (err instanceof SyntaxError && 'body' in err) {
      return res.status(400).json({ error: 'Некорректный JSON в запросе.' });
    }
    return next(err);
  });

  // Аварийный сброс старого service worker и Cache Storage у застрявших
  // клиентов. Путь под /api/ обходит NavigationRoute старого SW (он в denylist),
  // поэтому страница открывается даже если старая оболочка закэширована.
  // localStorage/IndexedDB не трогаем — прогресс чтения сохраняется.
  app.get("/api/clear-cache", (req, res) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    const rawNext = typeof req.query.next === 'string' ? req.query.next : '/';
    const safeNext =
      rawNext.startsWith('/') && !rawNext.startsWith('//') && !rawNext.startsWith('/api/')
        ? rawNext
        : '/';
    const nextLiteral = JSON.stringify(safeNext).replace(/</g, '\\u003c');
    res.type("html").send(`<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Обновление rhodes.monster</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#060608;color:#e8e8e8;font:14px/1.5 system-ui,sans-serif;text-align:center;padding:24px}small{display:block;margin-top:8px;color:#8a8a8a}</style>
</head><body><div>Сбрасываем кэш и загружаем свежую версию…<small>Прогресс чтения и настройки сохраняются.</small></div>
<script>
(async function () {
  try {
    if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
      var regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map(function (r) { return r.unregister(); }));
    }
  } catch (e) {}
  try {
    if (window.caches && window.caches.keys) {
      var keys = await window.caches.keys();
      await Promise.all(keys.map(function (k) { return window.caches.delete(k); }));
    }
  } catch (e) {}
  var next = ${nextLiteral};
  var sep = next.indexOf('?') >= 0 ? '&' : '?';
  location.replace(next + sep + '_v=reset-' + Date.now());
})();
</script></body></html>`);
  });

  // API Routes FIRST
  app.use("/api/proxy", proxyRoutes);
  app.use("/api/bug-report", bugRoutes);
  app.use("/api/submit", submitRoutes);

  // Vite middleware for development (or static serving for production)
  if (isDev) {
    console.log("Running in development mode. Starting Vite dev server middleware...");
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    console.log("Production build detected. Serving static assets from dist...");
    app.use(express.static(distPath, {
      // `extensions` нужен, чтобы локальный сервер, как и Vercel, отдавал
      // статические разделы из `dist/operators.html`, а не общий index.html.
      extensions: ['html'],
      redirect: false,
      setHeaders(res, filePath) {
        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        } else if (filePath.endsWith(`${path.sep}sw.js`) || filePath.endsWith(`${path.sep}version.json`)) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    }));
    app.get('*', (req, res) => {
      // SPA-фолбэк: глубокие ссылки отдают оболочку приложения. Если для
      // маршрута собрана отдельная HTML-страница (глава, событие, сцена) —
      // отдаём её, чтобы соцсети и поисковики получили свои title/OG-баннер.
      // Кэшировать надолго нельзя, иначе после деплоя пользователь застрянет
      // на старой версии.
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      let requestPath = req.path;
      try {
        requestPath = decodeURIComponent(requestPath);
      } catch {
        /* оставляем как есть */
      }
      if (requestPath && requestPath !== '/') {
        const candidate = path.resolve(distPath, `.${requestPath}`, 'index.html');
        const insideDist = candidate === path.join(distPath, 'index.html')
          || candidate.startsWith(distPath + path.sep);
        if (insideDist && fs.existsSync(candidate)) {
          res.sendFile(candidate);
          return;
        }
      }
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });

  return app;
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
});
