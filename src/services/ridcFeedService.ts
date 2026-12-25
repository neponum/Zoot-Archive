/**
 * Автообновление публикаций «Канал связи „Родоса“» (罗德岛动态频道).
 *
 * Браузер напрямую запрашивает публичный MediaWiki API Arknights BWIKI
 * (`action=parse&prop=text`, CORS `Access-Control-Allow-Origin: *`), поэтому
 * запросы не идут через наш сервер/Vercel и ничего не стоят в лимитах Hobby.
 *
 * Из HTML одной страницы достаём все посты: коды, авторов, аватары, картинки и
 * галереи (в оригинальном разрешении, без thumb-префиксов), текст, метаданные
 * `Text.`-обложек и внешнюю ссылку mp3 для `Music.`. Поверх накладываем наши
 * переводы и канонические имена из `src/data/ridcFeed.json`:
 *  - посты, уже переведённые у нас, узнаются по нормализованному тексту ZH (и по ID);
 *  - новые посты сразу появляются в ленте автоматически — с нашим переводом, если
 *    он уже есть в снимке, либо с китайским оригиналом до внесения перевода;
 *  - неизвестные авторы показываются с исходным именем, их аватар берётся с BWIKI.
 *
 * Ответ кэшируется в `localStorage` на 5 минут, чтобы переходы по сайту не дёргали
 * BWIKI при каждом открытии вкладки. При любой ошибке (сеть, WAF, изменение вёрстки)
 * страница продолжает работать на кэше или встроенном снимке `ridcFeed.json`.
 */

import {
  RIDC_AUTHORS,
  RIDC_DATA,
  RIDC_POSTS,
  RIDC_UI,
  type RidcAuthor,
  type RidcImage,
  type RidcPost,
  type RidcUiAssets,
} from '../data/ridcFeed';

export interface RidcFeedData {
  posts: RidcPost[];
  authors: Record<string, RidcAuthor>;
  ui: RidcUiAssets;
}

export interface RidcLiveResult extends RidcFeedData {
  fetchedAt: number;
}

const BWIKI_API = 'https://wiki.biligame.com/arknights/api.php';
const PAGE_TITLE = '罗德岛动态频道';

export const RIDC_LIVE_CACHE_KEY = 'ridc:live-feed:v1';
export const RIDC_LIVE_CACHE_TTL_MS = 5 * 60 * 1000;

const ASSET_KEY_MAP: Record<string, keyof RidcUiAssets> = {
  'like-off': 'likeOff',
  'like-on': 'likeOn',
  filter: 'filter',
  all: 'all',
  favorites: 'favorites',
  doctor: 'doctor',
};

/** URL миниатюры MediaWiki → URL оригинала файла. */
function thumbToOriginal(rawUrl: string): string {
  if (!rawUrl) return '';
  let url = rawUrl.trim();
  if (url.startsWith('//')) url = `https:${url}`;
  if (url.startsWith('http://')) url = `https://${url.slice('http://'.length)}`;
  if (url.includes('/thumb/')) {
    const flat = url.replace('/thumb/', '/');
    const cut = flat.lastIndexOf('/');
    if (cut > 0) url = flat.slice(0, cut);
  }
  return url;
}

/** Ключ картинки в URL (для сопоставления thumb и оригинала эмодзи). */
function assetFileKey(url: string): string {
  const clean = thumbToOriginal(url).split('?')[0];
  return (clean.split('/').pop() || '').toLowerCase();
}

const EMOJI_BY_FILE = new Map<string, string>();
for (const [char, src] of Object.entries(RIDC_DATA.emojis)) {
  EMOJI_BY_FILE.set(assetFileKey(src), char);
}

function hashString(value: string): string {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/** Отпечаток китайского текста: нечувствителен к пробелам и записи многоточия. */
function zhFingerprint(text: string): string {
  return text
    .replace(/[.…]{2,}/g, '...')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Текст `.ridc-body`: `<br>` → перенос строки, `<img>` эмодзи → символ эмодзи. */
function bodyText(node: Node): string {
  if (node.nodeType === 3) return node.nodeValue || '';
  if (node.nodeType !== 1) return '';
  const el = node as Element;
  const tag = el.tagName.toUpperCase();
  if (tag === 'BR') return '\n';
  if (tag === 'SCRIPT' || tag === 'STYLE') return '';
  if (tag === 'IMG') {
    const src = el.getAttribute('src') || '';
    const char = EMOJI_BY_FILE.get(assetFileKey(src));
    if (char) return char;
    return el.getAttribute('alt') || '';
  }
  return Array.from(el.childNodes).map(bodyText).join('');
}

function cleanBodyText(text: string): string {
  return text
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/^\n+|\n+$/g, '');
}

function intAttr(el: Element | null, name: string): number {
  if (!el) return 0;
  const n = Number.parseInt(el.getAttribute(name) || '', 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function imageFromEl(img: Element | null | undefined): RidcImage | null {
  if (!img) return null;
  const src = thumbToOriginal(img.getAttribute('src') || '');
  if (!src || !/^https:\/\//i.test(src)) return null;
  const w = intAttr(img, 'data-file-width') || intAttr(img, 'width') || 800;
  const h = intAttr(img, 'data-file-height') || intAttr(img, 'height') || 800;
  return { src, w, h };
}

function styleVar(el: Element | null, name: string): string {
  if (!el) return '';
  const style = el.getAttribute('style') || '';
  const match = style.match(new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`));
  return match ? match[1].trim() : '';
}

function coverTextFromEl(el: Element | null): string | undefined {
  if (!el) return undefined;
  const text = bodyText(el).replace(/\s*\n\s*/g, '\n').trim();
  return text || undefined;
}



/** Парсит HTML из `action=parse&prop=text` в список постов с переводами. */
export function parseRidcHtml(html: string): RidcFeedData {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const postEls = Array.from(doc.querySelectorAll('.ridc-post[data-ridc-post]'));
  if (postEls.length < Math.min(4, RIDC_POSTS.length)) {
    throw new Error(`BWIKI вернула неполный канал (${postEls.length} постов)`);
  }

  const bundledByZh = new Map<string, RidcPost>();
  const bundledById = new Map<string, RidcPost>();
  for (const p of RIDC_POSTS) {
    const key = zhFingerprint(p.textZh);
    if (!bundledByZh.has(key)) bundledByZh.set(key, p);
    bundledById.set(p.id, p);
  }

  const authorByZh = new Map<string, string>();
  for (const [id, author] of Object.entries(RIDC_AUTHORS)) {
    if (!authorByZh.has(author.nameZh)) authorByZh.set(author.nameZh, id);
  }

  const authors: Record<string, RidcAuthor> = { ...RIDC_AUTHORS };
  const posts: RidcPost[] = [];
  const seenIds = new Set<string>();

  for (const el of postEls) {
    const id = (el.getAttribute('data-ridc-post') || '').trim();
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);

    const rawType = el.getAttribute('data-ridc-type') || 'Pic.';
    const type: RidcPost['type'] =
      rawType === 'Text.' || rawType === 'Music.' ? rawType : 'Pic.';

    const nameZh = (
      el.querySelector('.ridc-card-author .ridc-author-name')?.textContent ||
      el.querySelector('.ridc-author-name')?.textContent ||
      ''
    ).trim() || 'RHODES ISLAND';

    let authorId = authorByZh.get(nameZh);
    if (!authorId) {
      authorId = `live_${hashString(nameZh)}`;
      if (!authors[authorId]) {
        authors[authorId] = { name: nameZh, nameZh, avatar: '' };
      }
    }
    const avatarEl =
      el.querySelector('.ridc-card-author .ridc-avatar-link img') ||
      el.querySelector('.ridc-card-author img');
    const liveAvatar = imageFromEl(avatarEl)?.src || '';
    authors[authorId] = {
      ...authors[authorId],
      avatar: liveAvatar || authors[authorId].avatar,
    };

    const bodyEl = el.querySelector('.ridc-body');
    const textZh = cleanBodyText(bodyEl ? bodyText(bodyEl) : '');

    const galleryImgs = Array.from(
      el.querySelectorAll('.ridc-gallery-slide .ridc-detail-image img')
    );
    const detailImgs = galleryImgs.length
      ? galleryImgs
      : Array.from(
          el.querySelectorAll('.ridc-detail-media .ridc-detail-image img')
        );
    let images = detailImgs
      .map((img) => imageFromEl(img))
      .filter((x): x is RidcImage => Boolean(x));
    if (images.length === 0) {
      const coverImg = imageFromEl(el.querySelector('.ridc-cover-image img'));
      if (coverImg) images = [coverImg];
    }

    const fp = zhFingerprint(textZh);
    const byZh = fp ? bundledByZh.get(fp) : undefined;
    const byId = bundledById.get(id);
    const basePost =
      byZh ??
      (byId && RIDC_AUTHORS[byId.authorId]?.nameZh === nameZh ? byId : undefined);

    let cover: RidcImage;
    let coverText: string | undefined;
    let coverFontSize: number | undefined;
    let coverTextColor: string | undefined;

    if (type === 'Text.') {
      const coverWrap = el.querySelector('.ridc-text-cover');
      const baseImg = imageFromEl(el.querySelector('.ridc-text-base img'));
      cover =
        baseImg ||
        images[0] || {
          src: RIDC_UI.coverLogo,
          w: 741,
          h: 509,
        };
      coverText = coverTextFromEl(el.querySelector('.ridc-text-title')) ?? basePost?.coverText;
      const fs = Number.parseFloat(styleVar(coverWrap, '--ridc-cover-font-size'));
      coverFontSize = Number.isFinite(fs) && fs > 0 ? fs : basePost?.coverFontSize ?? 45;
      const color = styleVar(coverWrap, '--ridc-cover-text-color');
      if (color) coverTextColor = color;
      else if (basePost?.coverTextColor) coverTextColor = basePost.coverTextColor;
      if (!images.length) images = [cover];
    } else {
      cover = images[0] || basePost?.cover || { src: '', w: 640, h: 640 };
      if (images.length === 0 && cover.src) images = [cover];
    }

    // Без изображения и без текста/музыки показывать нечего.
    if (!cover.src && !textZh && type !== 'Music.') continue;

    const post: RidcPost = {
      id,
      type,
      authorId,
      cover,
      images,
      textRu: basePost?.textRu ?? textZh,
      textZh,
    };
    if (el.classList.contains('ridc-wide')) post.wide = true;
    if (type === 'Text.') {
      if (coverText) post.coverText = coverText;
      if (coverFontSize) post.coverFontSize = coverFontSize;
      if (coverTextColor) post.coverTextColor = coverTextColor;
    }

    if (type === 'Music.') {
      const lines = textZh
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const title = lines[0] || basePost?.music?.title || '';
      const artistZh =
        lines.slice(1).join(' ').trim() || basePost?.music?.artistZh || '';
      const audioEl =
        el.querySelector('.ridc-audio .bikit-audio[data-src]') ||
        el.querySelector('.ridc-audio [data-src]') ||
        el.querySelector('.ridc-audio audio[src]');
      const rawAudio =
        audioEl?.getAttribute('data-src') || audioEl?.getAttribute('src') || '';
      const liveAudio = rawAudio.startsWith('//') ? `https:${rawAudio}` : rawAudio;

      post.music = {
        title,
        titleRu: basePost?.music?.titleRu || title,
        artistZh,
        artistRu: basePost?.music?.artistRu || artistZh,
        audioUrl: liveAudio || basePost?.music?.audioUrl,
      };
      if (!post.textRu && basePost?.textRu) post.textRu = basePost.textRu;
    }

    posts.push(post);
  }

  if (!posts.length) throw new Error('Не удалось разобрать посты BWIKI');

  const ui: RidcUiAssets = { ...RIDC_UI };
  for (const node of Array.from(doc.querySelectorAll('.ridc-assets [data-asset]'))) {
    const key = ASSET_KEY_MAP[node.getAttribute('data-asset') || ''];
    if (!key) continue;
    const src = imageFromEl(node.querySelector('img'))?.src;
    if (src) ui[key] = src;
  }

  return { posts, authors, ui };
}

export async function fetchLiveRidcFeed(
  externalSignal?: AbortSignal
): Promise<RidcLiveResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  const onAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const params = new URLSearchParams({
      action: 'parse',
      page: PAGE_TITLE,
      prop: 'text',
      format: 'json',
      origin: '*',
    });
    const response = await fetch(`${BWIKI_API}?${params.toString()}`, {
      method: 'GET',
      signal: controller.signal,
      cache: 'no-cache',
      credentials: 'omit',
    });
    if (!response.ok) throw new Error(`BWIKI HTTP ${response.status}`);
    const json = (await response.json()) as {
      parse?: { text?: { '*'?: string } };
      error?: { info?: string };
    };
    const html = json?.parse?.text?.['*'];
    if (!html || typeof html !== 'string') {
      throw new Error(json?.error?.info || 'BWIKI без текста страницы');
    }
    const data = parseRidcHtml(html);
    const result: RidcLiveResult = { ...data, fetchedAt: Date.now() };
    writeRidcLiveCache(result);
    return result;
  } finally {
    clearTimeout(timeout);
    externalSignal?.removeEventListener('abort', onAbort);
  }
}

export function writeRidcLiveCache(result: RidcLiveResult): void {
  try {
    localStorage.setItem(RIDC_LIVE_CACHE_KEY, JSON.stringify(result));
  } catch {
    // приватный режим или переполнение хранилища — просто работаем без кэша
  }
}

export function readRidcLiveCache(): { data: RidcFeedData; ageMs: number } | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(RIDC_LIVE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RidcLiveResult> | null;
    if (
      !parsed ||
      typeof parsed.fetchedAt !== 'number' ||
      !Array.isArray(parsed.posts) ||
      parsed.posts.length < Math.min(4, RIDC_POSTS.length) ||
      !parsed.authors ||
      typeof parsed.authors !== 'object' ||
      !parsed.ui
    ) {
      return null;
    }
    return {
      data: { posts: parsed.posts, authors: parsed.authors, ui: parsed.ui },
      ageMs: Math.max(0, Date.now() - parsed.fetchedAt),
    };
  } catch {
    return null;
  }
}
