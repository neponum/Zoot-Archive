import AVG_EFFECT_MAP from '../../data/avgEffectMap.json';

/**
 * Эффекты сценария `[bgeffect(name="$eb_snow")]`.
 *
 * `$eb_*` — переменная из gamedata, а не имя файла: `eb_snow` → `avg_snow_01`,
 * и уже этот префаб лежит в бандле `avg/effects/background/avg_snow_01.ab`.
 * Данные выгружены скриптом `scripts/avgfx/export.py`: `index.json` с
 * деревом префаба, системами частиц и материалами плюс WebP-текстуры.
 */

const BASES = [
  'https://raw.githubusercontent.com/neponum/zoot-data/main/avgfx',
  'https://fastly.jsdelivr.net/gh/neponum/zoot-data@main/avgfx',
];

const REQUEST_TIMEOUT = 12000;
/**
 * Версия формата/данных `index.json`. GitHub raw кэширует файлы на 5 минут,
 * а браузер может отдать старый ответ (в т.ч. 304) после исправления
 * выгрузки — параметр сбрасывает этот кэш у всех эффектов сразу.
 */
const FX_INDEX_VERSION = '3';
/**
 * Текстуры качаются с собственным таймаутом: раньше зависший `Image.onload`
 * останавливал весь prefetch, а вместе с ним и экран загрузки сцены.
 */
const IMAGE_TIMEOUT = 10000;
/** Сколько готовых префабов (JSON + изображения) держим в памяти. */
const MAX_BUNDLES = 40;
/** Одновременных текстур внутри одного префаба. */
const IMAGE_CONCURRENCY = 4;
/** Одновременных префабов при загрузке сцены. */
const SCENE_CONCURRENCY = 3;
/** Одновременных префабов в фоновом prefetch. */
const PREFETCH_CONCURRENCY = 2;

export interface FxCurve {
  state: number;
  scalar: number;
  min: number;
  keys?: number[][];
  minKeys?: number[][];
}

export interface FxGradient {
  state: number;
  color?: number[];
  colors?: number[][];
  alphas?: number[][];
  minColor?: number[];
  minColors?: number[][];
  minAlphas?: number[][];
}

export interface FxShape {
  type: number;
  radius?: number | null;
  angle?: number;
  scale?: number[] | null;
  pos?: number[] | null;
  rot?: number[] | null;
}

export interface FxRenderer {
  mode: number;
  maxSize?: number;
  minSize?: number;
  /** Stretched billboard: растяжение вдоль скорости. */
  lengthScale?: number;
  velocityScale?: number;
  alignment?: number;
  /** Имя меша у mesh-частиц (`mode === 4`). */
  mesh?: string | null;
  /**
   * Полный размах меша по X/Y: в режиме `Mesh` `startSize` масштабирует
   * вершины, поэтому размер частицы = `startSize × meshSize`.
   */
  meshSize?: [number, number] | null;
  texture: string | null;
  blend: 'add' | 'alpha';
  tint?: number[];
  materials?: string[];
}

export interface FxUv {
  tilesX: number;
  tilesY: number;
  animationType: number;
  rowMode: number;
  cycles: number;
  frameOverTime?: FxCurve | null;
}

export interface FxBurst {
  time: number;
  count?: FxCurve | null;
  cycles: number;
  interval: number;
}

export interface FxVelocity {
  enabled: boolean;
  space?: number;
  x?: FxCurve | null;
  y?: FxCurve | null;
  z?: FxCurve | null;
}

/** Модуль Trail: полоса, тянущаяся за частицей. */
export interface FxTrail {
  ratio: number;
  lifetime?: FxCurve | null;
  minVertexDistance: number;
  widthOverTrail?: FxCurve | null;
  colorOverTrail?: FxGradient | null;
  dieWithParticles: boolean;
}

export interface FxSubEmitter {
  type: number;
  probability: number;
  /** PathID системы-получателя. */
  emitter: number;
}

export interface FxSystem {
  node: string;
  /** Пространство симуляции (`local` / `world`). */
  simulationSpace?: string;
  /** PathID компонента — по нему суб-эмиттеры находят получателя. */
  id?: number;
  duration: number;
  loop: boolean;
  prewarm: boolean;
  delay?: FxCurve | null;
  speed?: number;
  max?: number;
  life: FxCurve;
  startSpeed: FxCurve;
  startSize: FxCurve;
  /** Второй размер у вытянутых частиц (`size3D`). */
  startSizeY?: FxCurve | null;
  startRotation?: FxCurve | null;
  gravity?: FxCurve | null;
  startColor?: FxGradient | null;
  rate?: FxCurve | null;
  /**
   * Эмиссия по пройденному пути. У части префабов (снег, искры слэшей)
   * `rateOverTime` = 0, а всё излучение задано здесь: эмиттер в игре
   * двигается анимацией, которой в выгрузке нет.
   */
  rateOverDistance?: FxCurve | null;
  bursts?: FxBurst[];
  velocity?: FxVelocity | null;
  /** Unity ParticleSystemScalingMode: 0 — Hierarchy, 1 — Local, 2 — Shape. */
  scalingMode?: number;
  shape?: FxShape | null;
  sizeOverLife?: FxCurve | null;
  rotationOverLife?: FxCurve | null;
  colorOverLife?: FxGradient | null;
  uv?: FxUv | null;
  /** Trail-модуль (полосы за искрами и слэшами). */
  trail?: FxTrail | null;
  /** Суб-эмиттеры: при рождении частицы запускают другую систему. */
  subEmitters?: FxSubEmitter[];
  renderer?: FxRenderer | null;
}

/** Компонент узла префаба: квады `MeshRenderer` тоже рисуются. */
export interface FxComponent {
  type: string;
  materials?: FxMaterial[] | null;
  /** У `MeshFilter` — имя меша в `FxIndex.meshes`. */
  mesh?: string | null;
  /** `m_Enabled` рендерера. */
  enabled?: boolean;
  /** Поля `MonoBehaviour` (`behaviour`), включая `_effectDuration` контроллера. */
  fields?: Record<string, unknown>;
}

/**
 * Геометрия меша квада.
 *
 * `v` — позиции в локальных координатах меша (`[x, y, z]` или `[x, y]`),
 * `uv` — текстурные координаты, `idx` — индексы треугольников,
 * `col` — вершинные цвета RGBA (0..1).
 */
export interface FxMesh {
  v: number[][];
  uv: number[][];
  idx: number[];
  col?: number[][];
}

export interface FxNode {
  name: string;
  path: string;
  active?: boolean;
  pos?: number[];
  rot?: number[];
  scale?: number[];
  components?: FxComponent[];
  kids?: FxNode[];
}

export interface FxMaterial {
  name?: string;
  shader?: string | null;
  blend?: 'add' | 'alpha';
  floats?: Record<string, number>;
  colors?: Record<string, number[]>;
  textures?: Record<string, { file: string; scale?: number[]; offset?: number[] }>;
  wrap?: Record<string, number[]>;
}

/** Кривая анимации клипа: путь узла (CRC), атрибут и ключи [время, значение]. */
export interface FxAnimationCurve {
  path: number;
  attribute: number;
  typeId: number;
  customType: number;
  index: number;
  keys: Array<[number, number]>;
}

export interface FxAnimation {
  name: string;
  stop: number;
  sampleRate: number;
  curves: FxAnimationCurve[];
}

export interface FxIndex {
  stem: string;
  duration: number;
  loop: boolean;
  /** Клипы Animator: растворение квадов и трансформы. */
  animations?: FxAnimation[];
  /** Меши квадов по имени (`MeshFilter`). */
  meshes?: Record<string, FxMesh>;
  /** Контроллеры эффекта: длительность и тип затухания. */
  effects?: Array<{ duration: number; fadeType: number; loop: number }>;
  prefabs: FxNode[];
  systems: FxSystem[];
  images: Record<string, string>;
  materials?: Record<string, FxMaterial>;
}

export interface StoryFxBundle {
  stem: string;
  base: string;
  index: FxIndex;
  images: Map<string, HTMLImageElement>;
}

/** Имя из скрипта (`eb_snow` или `$eb_snow`) → stem префаба (`avg_snow_01`). */
export function storyFxStem(name: string): string | null {
  const key = name.trim().replace(/^\$/, '').toLowerCase();
  // В сценарии встречается и переменная (`$eb_snow`), и уже развёрнутое имя
  // префаба (`AVG_firefly_01`) — второе само по себе является stem'ом.
  if (key.startsWith('avg_')) return key;
  const stem = (AVG_EFFECT_MAP as Record<string, string>)[key];
  return stem ? stem.toLowerCase() : null;
}

/**
 * В `images` иногда попадают не текстуры префаба (например, звуковые
 * бандлы `Sound_Beta_2/...`): их не качаем.
 */
function isPrefabImage(file: string): boolean {
  if (!file || file.includes('/') || file.includes('\\')) return false;
  if (/^sound[_-]/i.test(file)) return false;
  return /\.(webp|png|jpe?g)$/i.test(file);
}

function withTimeout(
  url: string,
  init: RequestInit | undefined,
  signal: AbortSignal | undefined,
  timeout = REQUEST_TIMEOUT
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  return fetch(url, { ...init, signal: controller.signal }).finally(() => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  });
}

async function fetchJson(url: string, signal?: AbortSignal): Promise<FxIndex | null> {
  try {
    // Не `force-cache`: иначе 404, полученный до выкладки эффекта, залипает
    // в кэше браузера и сцена до конца сессии остаётся без эффекта.
    const response = await withTimeout(url, { cache: 'no-cache' }, signal);
    if (!response.ok) return null;
    return (await response.json()) as FxIndex;
  } catch {
    return null;
  }
}

/** Декодирование blob-URL в картинку: у `<img>` нет отмены, поэтому таймаут. */
function decodeImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.decoding = 'async';
    let settled = false;
    const timer = setTimeout(() => finish(null), IMAGE_TIMEOUT);
    const finish = (value: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      image.onload = null;
      image.onerror = null;
      if (!value) image.src = '';
      resolve(value);
    };
    image.onload = () => finish(image);
    image.onerror = () => finish(null);
    image.src = url;
  });
}

/**
 * Загрузка текстуры через `fetch` + `AbortController`.
 *
 * `<img src>` не умеет ни таймаут, ни отмену: зависший запрос держал prefetch
 * и экран загрузки. Здесь запрос прерывается по таймауту или сигналу сцены,
 * а canvas получает blob-URL (он same-origin и не «отравляет» canvas).
 */
async function loadImage(
  url: string,
  signal?: AbortSignal
): Promise<HTMLImageElement | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), IMAGE_TIMEOUT);
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      mode: 'cors',
      credentials: 'omit',
    });
    if (!response.ok) return null;
    const blob = await response.blob();
    // Сетевой таймаут больше не нужен: дальше декодирование со своим таймаутом.
    clearTimeout(timer);
    if (!blob.size) return null;
    const objectUrl = URL.createObjectURL(blob);
    try {
      return await decodeImage(objectUrl);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/** Пакетная обработка с ограничением параллелизма. */
async function mapLimit<T>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<void>
): Promise<void> {
  if (!items.length) return;
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(Math.max(1, limit), items.length) },
    async () => {
      for (;;) {
        const index = cursor;
        cursor += 1;
        if (index >= items.length) return;
        await task(items[index]);
      }
    }
  );
  await Promise.all(workers);
}

async function loadImages(
  base: string,
  stem: string,
  files: string[],
  signal?: AbortSignal
): Promise<Map<string, HTMLImageElement>> {
  const images = new Map<string, HTMLImageElement>();
  await mapLimit(files, IMAGE_CONCURRENCY, async (file) => {
    if (signal?.aborted) return;
    const image = await loadImage(`${base}/${stem}/${encodeURIComponent(file)}`, signal);
    if (image) images.set(file, image);
  });
  return images;
}

const cache = new Map<string, Promise<StoryFxBundle | null>>();

function touchCached(stem: string): Promise<StoryFxBundle | null> | undefined {
  const cached = cache.get(stem);
  if (!cached) return undefined;
  // LRU: недавно использованный префаб уезжает в конец очереди на вытеснение.
  cache.delete(stem);
  cache.set(stem, cached);
  return cached;
}

function storeCached(stem: string, task: Promise<StoryFxBundle | null>): void {
  cache.set(stem, task);
  while (cache.size > MAX_BUNDLES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/**
 * Загрузка эффекта: сначала `index.json`, затем текстуры — пачками по
 * `IMAGE_CONCURRENCY`. При недоступности первого зеркала пробуем второе.
 *
 * `signal` нужен фоновому prefetch: при смене сцены очередь отменяется,
 * иначе десятки мёртвых запросов продолжают занимать сеть и память.
 */
export function loadStoryFx(name: string, signal?: AbortSignal): Promise<StoryFxBundle | null> {
  const stem = storyFxStem(name);
  if (!stem) return Promise.resolve(null);

  const cached = touchCached(stem);
  if (cached) return cached;

  const task = (async (): Promise<StoryFxBundle | null> => {
    for (const base of BASES) {
      if (signal?.aborted) return null;
      const index = await fetchJson(
        `${base}/${stem}/index.json?v=${FX_INDEX_VERSION}`,
        signal
      );
      if (!index || !Array.isArray(index.systems)) continue;

      const files = Object.keys(index.images || {}).filter(isPrefabImage);
      const images = await loadImages(base, stem, files, signal);
      if (signal?.aborted) return null;
      return { stem, base, index, images };
    }
    return null;
  })();

  storeCached(stem, task);
  // Ошибку не кэшируем навсегда: следующий показ сцены попробует снова.
  void task.then((bundle) => {
    if (!bundle && cache.get(stem) === task) cache.delete(stem);
  });
  return task;
}

const prefetchQueue: string[] = [];
const prefetchActive = new Set<string>();
let prefetching = 0;
let prefetchController: AbortController | null = null;

function drainPrefetch(): void {
  if (!prefetchController) prefetchController = new AbortController();
  const signal = prefetchController.signal;
  while (prefetchQueue.length && prefetching < PREFETCH_CONCURRENCY) {
    const stem = prefetchQueue.shift();
    if (!stem) break;
    if (cache.has(stem)) continue;
    prefetching += 1;
    prefetchActive.add(stem);
    void loadStoryFx(stem, signal)
      .catch(() => null)
      .finally(() => {
        prefetching = Math.max(0, prefetching - 1);
        prefetchActive.delete(stem);
        if (prefetchQueue.length) drainPrefetch();
      });
  }
}

/**
 * Отменяет фоновую очередь: при смене сцены старые эффекты уже не нужны.
 * Готовые префабы остаются в LRU-кэше, прерываются только запросы.
 */
export function cancelStoryFxPrefetch(): void {
  prefetchQueue.length = 0;
  if (prefetchController) {
    prefetchController.abort();
    prefetchController = null;
  }
  for (const stem of prefetchActive) {
    // Прерванный промис резолвится в null; убираем его, чтобы новая сцена
    // не получила «пустой» ответ из кэша.
    cache.delete(stem);
  }
  prefetchActive.clear();
  prefetching = 0;
}

/**
 * Загружает эффекты и резолвится, когда они готовы (или не загрузились).
 *
 * Стартует с отмены прежней очереди: сцена сменилась — старый prefetch
 * бесполезен.
 */
export async function ensureStoryFx(names: string[]): Promise<void> {
  cancelStoryFxPrefetch();
  const stems = Array.from(
    new Set(
      names
        .map((name) => storyFxStem(name))
        .filter((stem): stem is string => Boolean(stem))
    )
  );
  await mapLimit(stems, SCENE_CONCURRENCY, async (stem) => {
    await loadStoryFx(stem).catch(() => null);
  });
}

/**
 * Заранее тянет эффекты сценария (`[bgeffect]`, `[effect]`).
 *
 * Без этого первый кадр сцены идёт без эффекта: `index.json` и текстуры
 * качаются уже после того, как картинка появилась, и вспышка «догоняет»
 * кадр через несколько секунд. Очередь идёт в фоне с ограничением
 * параллелизма, каждый запрос — с таймаутом.
 */
export function prefetchStoryFx(names: string[]): void {
  for (const name of names) {
    const stem = storyFxStem(name);
    if (!stem || cache.has(stem) || prefetchActive.has(stem) || prefetchQueue.includes(stem)) {
      continue;
    }
    prefetchQueue.push(stem);
  }
  drainPrefetch();
}
