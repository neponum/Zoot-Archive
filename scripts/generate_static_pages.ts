#!/usr/bin/env node
/**
 * Пост-сборка: статические HTML для разделов + версия сборки.
 *
 * Зачем:
 * 1. SPA отдаёт один и тот же `<title>` на все адреса, пока не выполнится JS.
 *    Google это переживёт, но Яндекс, Bing и соцсети — не всегда. Поэтому для
 *    основных разделов печём `dist/operators.html`, `dist/story/map.html` и т.д.
 *    с готовыми title/description/canonical и текстовой оболочкой.
 * 2. `version.json` и `meta[name="app-build"]` позволяют странице заметить,
 *    что на сервере уже новая сборка, и сбросить старый кэш/service worker.
 *
 * Запускается после `vite build` (см. package.json → build).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import {
  PRERENDER_PATHS,
  STATIC_ROUTE_SEO,
  seoDescription,
  seoTitle,
} from '../src/config/seo.ts';
import { STORYMAP_DATA } from '../src/data/storymapData.ts';

const DIST = path.resolve('dist');
const ORIGIN = 'https://rhodes.monster';

function gitShortSha() {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return 'nogit';
  }
}

const BUILD_ID = `${new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)}-${gitShortSha()}`;
const BUILT_AT = new Date().toISOString();

function escapeHtml(value) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function replaceMeta(html, attribute, key, value) {
  const escaped = escapeHtml(value);
  const pattern = new RegExp(
    `<meta\\s+${attribute}="${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\s+content="[^"]*"\\s*\\/?>`,
    'i'
  );
  const tag = `<meta ${attribute}="${key}" content="${escaped}" />`;
  if (pattern.test(html)) return html.replace(pattern, tag);
  return html.replace('</head>', `  ${tag}\n  </head>`);
}

interface PageImage {
  url: string;
  width: number;
  height: number;
  type: string;
  alt: string;
}

interface PageMeta {
  path: string;
  title: string;
  description: string;
  noindex?: boolean;
  image?: PageImage;
}

const DEFAULT_OG: PageImage = {
  url: `${ORIGIN}/og-cover.png`,
  width: 1200,
  height: 630,
  type: 'image/png',
  alt: 'rhodes.monster — главная страница',
};

function buildPage(baseHtml, meta: PageMeta) {
  const title = meta.title;
  const description = meta.description;
  const canonical = `${ORIGIN}${meta.path === '/' ? '/' : meta.path}`;
  const image = meta.image ?? DEFAULT_OG;

  let html = baseHtml;
  html = html.replace(/<title>[^<]*<\/title>/i, `<title>${escapeHtml(title)}</title>`);
  html = replaceMeta(html, 'name', 'title', title);
  html = replaceMeta(html, 'name', 'description', description);
  html = replaceMeta(html, 'name', 'robots', meta.noindex
    ? 'noindex, follow'
    : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1');
  html = replaceMeta(html, 'property', 'og:title', title);
  html = replaceMeta(html, 'property', 'og:description', description);
  html = replaceMeta(html, 'property', 'og:url', canonical);
  html = replaceMeta(html, 'property', 'og:image', image.url);
  html = replaceMeta(html, 'property', 'og:image:width', String(image.width));
  html = replaceMeta(html, 'property', 'og:image:height', String(image.height));
  html = replaceMeta(html, 'property', 'og:image:type', image.type);
  html = replaceMeta(html, 'property', 'og:image:alt', image.alt);
  html = replaceMeta(html, 'name', 'twitter:title', title);
  html = replaceMeta(html, 'name', 'twitter:description', description);
  html = replaceMeta(html, 'name', 'twitter:image', image.url);
  html = replaceMeta(html, 'name', 'twitter:image:alt', image.alt);
  html = html.replace(
    /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i,
    `<link rel="canonical" href="${canonical}" />`
  );

  // Видимая (для поисковиков) текстовая оболочка конкретного раздела.
  const shortTitle = title.replace(/\s+—\s+rhodes\.monster$/, '');
  html = html.replace(
    /<h1 class="seo-shell__title" id="seo-title">[\s\S]*?<\/h1>/i,
    `<h1 class="seo-shell__title" id="seo-title">${escapeHtml(shortTitle)}</h1>`
  );
  html = html.replace(
    /<p class="seo-shell__lead" id="seo-lead">[\s\S]*?<\/p>/i,
    `<p class="seo-shell__lead" id="seo-lead">${escapeHtml(description)}</p>`
  );

  // Внутри разделов до старта React показываем нейтральную заставку, а не
  // главный экран с MONSTER: иначе прямая ссылка выглядит как редирект на
  // главную, который через секунду подменяется нужной страницей.
  if (meta.path !== '/') {
    html = applyRouteShell(html);
  }

  return html;
}

const ROUTE_SHELL = `<main class="stage-loader stage-loader--route">
      <div class="stage-loader__route-mark" aria-hidden="true">
        <img src="/assets/rhodes_island_logo.png" alt="" />
        <span class="stage-loader__route-line"></span>
      </div>
      `;

function applyRouteShell(html: string): string {
  const mainStart = html.indexOf('<main class="stage-loader">');
  const seoStart = html.indexOf('<div class="seo-sr-only">', mainStart);
  if (mainStart < 0 || seoStart < 0) return html;
  return html.slice(0, mainStart) + ROUTE_SHELL + html.slice(seoStart);
}

function buildStaticPage(baseHtml, routePath, seo) {
  return buildPage(baseHtml, {
    path: routePath,
    title: seoTitle(seo, true),
    description: seoDescription(seo, true),
    noindex: seo.noindex,
    image: DEFAULT_OG,
  });
}

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.resolve(relativePath), 'utf8'));
}

function shortText(text, limit = 190) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= limit) return clean;
  return `${clean.slice(0, limit - 1).replace(/\s+\S*$/, '')}…`;
}

/**
 * Под-страницы глав и сцен: у них свой HTML, чтобы соцсети и поисковики
 * видели правильные title/description и баннер страницы эпизода.
 */
function buildStoryPages(baseHtml) {
  const storyIndex = readJson('public/data/archive/story/index.json');
  const collab = readJson('public/data/story/collab-chapters.json');
  const operations = readJson('public/data/archive/story/operations.json');
  const descriptionsRu = readJson('src/data/storyDescriptionsRu.json');
  const episodeTitlesRu = readJson('src/data/storyTitlesRu.json').episodes ?? {};
  const readingOrder = readJson('src/data/readingOrder.json');
  const orderTitles = {};

  for (const entry of readingOrder.entries ?? []) {
    if (entry?.type === 'story' && entry.id && entry.title) {
      orderTitles[entry.id] = entry.title;
    }
  }

  const chapters = [];
  const seen = new Set();
  for (const category of storyIndex.categories ?? []) {
    for (const chapter of category?.chapters ?? []) {
      if (!chapter?.id || seen.has(chapter.id)) continue;
      seen.add(chapter.id);
      chapters.push(chapter);
    }
  }
  for (const chapter of collab.chapters ?? []) {
    if (!chapter?.id || seen.has(chapter.id)) continue;
    seen.add(chapter.id);
    chapters.push(chapter);
  }

  const setByGroup = new Map();
  for (const set of Object.values(STORYMAP_DATA.sets)) {
    if (set.group && !setByGroup.has(set.group)) setByGroup.set(set.group, set);
  }

  const chapterImage = (chapter) => {
    const id = chapter.id;
    const alt = orderTitles[id] || chapter.subtitle || chapter.titleMain || id;
    const localOg = `/assets/story-order/og_${id}.jpg`;
    if (fs.existsSync(path.resolve('public', localOg.replace(/^\//, '')))) {
      return {
        url: `${ORIGIN}${localOg}`,
        width: 1200,
        height: 630,
        type: 'image/jpeg',
        alt,
      };
    }
    let bgid = setByGroup.get(id)?.bgid ?? '';
    if (!bgid && chapter.imageSrc) {
      const match = /\/mixstory\/kv\/kv_([^/]+)\.png/i.exec(chapter.imageSrc);
      if (match) bgid = `storybg_${match[1]}`;
    }
    if (bgid) {
      return {
        url: `https://torappu.prts.wiki/assets/mixstory/retrobkg/${bgid}.png`,
        width: 1660,
        height: 936,
        type: 'image/png',
        alt,
      };
    }
    if (chapter.imageSrc) {
      const src = /^https?:\/\//i.test(chapter.imageSrc)
        ? chapter.imageSrc
        : `${ORIGIN}${chapter.imageSrc.startsWith('/') ? '' : '/'}${chapter.imageSrc}`;
      return {
        url: src,
        width: 1200,
        height: 630,
        type: /\.jpe?g$/i.test(src) ? 'image/jpeg' : 'image/png',
        alt,
      };
    }
    return { ...DEFAULT_OG, alt };
  };

  const opsByChapter = new Map();
  for (const [key, scenes] of Object.entries(operations.chapterOperations ?? {})) {
    const sep = key.indexOf('|');
    if (sep < 0) continue;
    const chapterId = key.slice(0, sep);
    const code = key.slice(sep + 1);
    if (!opsByChapter.has(chapterId)) opsByChapter.set(chapterId, new Map());
    opsByChapter.get(chapterId).set(code, scenes ?? {});
  }

  let chapterPages = 0;
  let scenePages = 0;

  for (const chapter of chapters) {
    const id = chapter.id;
    const titleRu = orderTitles[id] || chapter.subtitle || chapter.titleMain || id;
    const image = chapterImage(chapter);
    const descriptionRu = shortText(descriptionsRu[id]);
    const description = descriptionRu
      || `Сюжет «${titleRu}» в Arknights: главы, сцены, доступные переводы и чтение онлайн в читалке rhodes.monster.`;

    const chapterLabel = /[«»"]/.test(titleRu) ? titleRu : `«${titleRu}»`;
    const chapterMeta: PageMeta = {
      path: `/story/${encodeURIComponent(id)}`,
      title: `${chapterLabel} — сюжет Arknights — rhodes.monster`,
      description,
      image,
    };

    // Одна и та же страница главы доступна по трём адресам.
    for (const routePath of [
      `/story/${id}`,
      `/story/event/${id}`,
      `/chapters/${id}`,
    ]) {
      writeFile(
        `${routePath.replace(/^\//, '')}/index.html`,
        buildPage(baseHtml, { ...chapterMeta, path: routePath })
      );
      chapterPages += 1;
    }

    const opMap = new Map(opsByChapter.get(id) ?? []);
    for (const ep of chapter.episodes ?? []) {
      if (!ep?.code) continue;
      if (!opMap.has(ep.code)) opMap.set(ep.code, {});
    }

    for (const [code, scenes] of opMap) {
      const epRu = episodeTitlesRu[`${id}|${code}`];
      const epLabel = epRu
        ? (/[«»"]/.test(epRu) ? epRu : `«${epRu}»`)
        : '';
      const title = epLabel
        ? `${epLabel} (${code}) — сцена Arknights — rhodes.monster`
        : `Сцена ${code} — ${chapterLabel} — rhodes.monster`;
      const metaBase = {
        title,
        description: `Сцена ${epLabel ? `${epLabel} (${code})` : code} из истории ${chapterLabel} в читалке rhodes.monster: диалоги, фон, эффекты и доступные переводы.`,
        noindex: true,
        image,
      };
      const scenePath = `/story/event/${id}/${code}`;
      writeFile(
        `${scenePath.replace(/^\//, '')}/index.html`,
        buildPage(baseHtml, { ...metaBase, path: scenePath })
      );
      scenePages += 1;

      if (scenes?.end) {
        const endPath = `${scenePath}/end`;
        writeFile(
          `${endPath.replace(/^\//, '')}/index.html`,
          buildPage(baseHtml, { ...metaBase, path: endPath })
        );
        scenePages += 1;
      }
    }
  }

  console.log(`[seo] страниц глав: ${chapterPages}, сцен: ${scenePages}`);
}

function writeFile(relativePath, contents) {
  const target = path.join(DIST, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
}

function buildSitemap() {
  const today = new Date().toISOString().slice(0, 10);
  const rows = Object.entries(STATIC_ROUTE_SEO)
    .filter(([, seo]) => !seo.noindex)
    .map(([routePath, seo]) => {
      const loc = `${ORIGIN}${routePath === '/' ? '/' : routePath}`;
      const alternates =
        routePath === '/'
          ? `\n    <xhtml:link rel="alternate" hreflang="ru" href="${ORIGIN}/"/>
    <xhtml:link rel="alternate" hreflang="en" href="${ORIGIN}/"/>
    <xhtml:link rel="alternate" hreflang="x-default" href="${ORIGIN}/"/>`
          : '';
      return `  <url>
    <loc>${loc}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${seo.changefreq ?? 'weekly'}</changefreq>
    <priority>${(seo.priority ?? 0.5).toFixed(2)}</priority>${alternates}
  </url>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml">
${rows}
</urlset>
`;
}

function main() {
  const indexPath = path.join(DIST, 'index.html');
  if (!fs.existsSync(indexPath)) {
    console.warn('[seo] dist/index.html не найден — пропускаю генерацию статических страниц.');
    return;
  }

  let baseHtml = fs.readFileSync(indexPath, 'utf8').replaceAll('__BUILD_ID__', BUILD_ID);

  // Коды подтверждения поисковых систем можно передать переменными окружения
  // (Vercel → Settings → Environment Variables), чтобы не править index.html.
  const verifications: Array<[string, string | undefined]> = [
    ['google-site-verification', process.env.GOOGLE_SITE_VERIFICATION],
    ['yandex-verification', process.env.YANDEX_VERIFICATION],
    ['msvalidate.01', process.env.BING_SITE_VERIFICATION],
  ];
  for (const [name, value] of verifications) {
    if (!value) continue;
    baseHtml = baseHtml.replace(
      '</head>',
      `  <meta name="${name}" content="${escapeHtml(value)}" />\n  </head>`
    );
  }

  const escapedIndex = buildStaticPage(baseHtml, '/', STATIC_ROUTE_SEO['/']);
  fs.writeFileSync(indexPath, escapedIndex);

  for (const routePath of PRERENDER_PATHS) {
    const seo = STATIC_ROUTE_SEO[routePath];
    if (!seo) continue;
    // Именно `<раздел>/index.html`, а не `<раздел>.html`: Vercel отдаёт
    // директорию по адресу без слэша сам, и при этом не нужен cleanUrls,
    // который ломал прямую ссылку на файл подтверждения Яндекса.
    writeFile(`${routePath.replace(/^\//, '')}/index.html`, buildStaticPage(baseHtml, routePath, seo));
  }

  buildStoryPages(baseHtml);

  writeFile(
    'version.json',
    `${JSON.stringify({ build: BUILD_ID, builtAt: BUILT_AT }, null, 2)}\n`
  );
  writeFile('sitemap.xml', buildSitemap());

  console.log(
    `[seo] страниц: ${PRERENDER_PATHS.length + 1}, sitemap: ${Object.keys(STATIC_ROUTE_SEO).length}, build: ${BUILD_ID}`
  );
}

main();
