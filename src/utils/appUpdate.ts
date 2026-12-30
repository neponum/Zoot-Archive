/**
 * Обновление сайта у пользователей со старым кэшем.
 *
 * Проблема: service worker (PWA) и HTTP-кэш могут отдавать старый `index.html`
 * и старые чанки. Пользователь видит прошлую версию и не знает, что вышла новая.
 *
 * Решение:
 * 1. при сборке в `index.html` попадает `meta[name="app-build"]`, а в
 *    `/version.json` — тот же идентификатор;
 * 2. страница периодически (и при возврате во вкладку) спрашивает
 *    `/version.json` с `cache: 'no-store'`;
 * 3. обновление применяется само при переходе на другую страницу или при
 *    загрузке/перезагрузке страницы, но никогда — в читалке сцен;
 * 4. при обновлении снимаем service worker, чистим Cache Storage и
 *    перезагружаем страницу с cache-bust-параметром.
 *
 * Защита от циклов: для каждой версии перезагрузка выполняется не больше
 * одного раза за сессию.
 */
import { platform } from '../platform';
import { isReaderRoute } from './storyRoutes';

const BUILD_META = 'meta[name="app-build"]';
const APPLIED_KEY = 'rhodes-applied-build';
const CHUNK_RELOAD_KEY = 'rhodes-chunk-reload';
const CHECK_INTERVAL_MS = 10 * 60 * 1000;
const MIN_CHECK_GAP_MS = 60 * 1000;
const CHUNK_ERROR_RE =
  /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|loading chunk [^ ]+ failed|chunkloaderror/i;

let lastCheck = 0;
let checking: Promise<boolean> | null = null;
let swRegistration: ServiceWorkerRegistration | null = null;
let updateAvailable = false;
let pendingBuild: string | null = null;
const updateListeners = new Set<(available: boolean) => void>();

/** Регистрация service worker появляется позже старта — подключаем её отдельно. */
export function attachServiceWorker(registration: ServiceWorkerRegistration | null) {
  if (registration) swRegistration = registration;
}

function currentBuildId(): string | null {
  if (typeof document === 'undefined') return null;
  const value = document.querySelector<HTMLMetaElement>(BUILD_META)?.content?.trim();
  if (!value || value.includes('__BUILD_ID__') || value === 'dev') return null;
  return value;
}

function alreadyApplied(build: string): boolean {
  try {
    return sessionStorage.getItem(APPLIED_KEY) === build;
  } catch {
    return false;
  }
}

function markApplied(build: string) {
  try {
    sessionStorage.setItem(APPLIED_KEY, build);
  } catch {
    /* приватный режим — обойдёмся без защиты от цикла */
  }
}

/** Есть ли готовая новая версия. */
export function isUpdateAvailable(): boolean {
  return updateAvailable;
}

/** Есть ли что применять: новая сборка на сервере или ждущий service worker. */
export function hasPendingUpdate(): boolean {
  return updateAvailable || Boolean(swRegistration?.waiting);
}

/** Пометить, что на сервере появилась новая сборка или новый service worker. */
export function markUpdateAvailable(build?: string | null) {
  if (build) pendingBuild = build;
  if (updateAvailable) return;
  updateAvailable = true;
  for (const listener of updateListeners) {
    try {
      listener(true);
    } catch {
      /* сломанный подписчик не должен мешать остальным */
    }
  }
}

let applying = false;

async function clearAllCaches() {
  try {
    if (typeof caches !== 'undefined') {
      const names = await caches.keys();
      await Promise.all(names.map((name) => caches.delete(name)));
    }
  } catch {
    /* Cache Storage может быть недоступен */
  }
}

/**
 * Свежая перезагрузка в обход старых service worker и Cache Storage.
 * Нужна, когда после деплоя старый чанк уже удалён с сервера.
 */
export async function forceFreshReload(tag = 'fresh'): Promise<void> {
  if (typeof window === 'undefined') return;
  if (platform.kind !== 'web') {
    window.location.reload();
    return;
  }
  try {
    const registrations = await navigator.serviceWorker?.getRegistrations?.();
    await Promise.all((registrations ?? []).map((registration) => registration.unregister()));
  } catch {
    /* service worker мог быть уже снят */
  }
  await clearAllCaches();
  const url = new URL(window.location.href);
  url.searchParams.set('_v', `${tag}-${Date.now()}`);
  window.location.replace(url.toString());
}

/** Ошибка загрузки lazy-чанка после обновления сайта. */
export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return CHUNK_ERROR_RE.test(message);
}

/**
 * Однократное восстановление после неудачной загрузки lazy-чанка.
 * Старый открытый таб держит имена чанков прошлой сборки, которых уже нет
 * на сервере; снимаем старый кэш и перезагружаем страницу со свежим HTML.
 */
export function recoverFromChunkLoadError(error: unknown): boolean {
  if (!isChunkLoadError(error)) return false;
  if (platform.kind !== 'web' || typeof window === 'undefined') return false;
  const key = window.location.pathname;
  try {
    const raw = sessionStorage.getItem(CHUNK_RELOAD_KEY);
    if (raw) {
      const last = JSON.parse(raw) as { key?: string; at?: number };
      if (last.key === key && Date.now() - (last.at ?? 0) < 15000) return false;
    }
    sessionStorage.setItem(
      CHUNK_RELOAD_KEY,
      JSON.stringify({ key, at: Date.now() })
    );
  } catch {
    /* приватный режим — всё равно попробуем один раз */
  }
  void forceFreshReload('chunk');
  return true;
}

/**
 * Перезагрузить страницу по явному действию пользователя.
 * Снимаем старый service worker и чистим кэши, чтобы не вернуться к прошлой
 * сборке; `_v` обходит HTTP-кэш документа (сервер отдаёт index.html no-cache,
 * но старые CDN-провайдеры могут игнорировать заголовок).
 */
async function reloadWithFreshBuild() {
  if (applying || platform.kind !== 'web' || typeof window === 'undefined') return;
  applying = true;

  const build = pendingBuild;
  const cacheKey = build ?? `sw-${Date.now()}`;
  if (build) markApplied(build);

  try {
    const registrations = await navigator.serviceWorker?.getRegistrations?.();
    await Promise.all((registrations ?? []).map((registration) => registration.unregister()));
  } catch {
    /* service worker мог быть уже снят */
  }

  await clearAllCaches();

  const url = new URL(window.location.href);
  url.searchParams.set('_v', cacheKey);
  window.location.replace(url.toString());
}

/** Применить готовое обновление. */
async function applyAvailableUpdate(): Promise<void> {
  if (!hasPendingUpdate()) return;
  if (!updateAvailable) markUpdateAvailable();
  await reloadWithFreshBuild();
}

/**
 * Проверить обновление и сразу применить его, если оно есть.
 * Вызывается при переходах между страницами (см. UpdateManager).
 */
export async function maybeApplyPendingUpdate(): Promise<void> {
  if (platform.kind !== 'web' || typeof window === 'undefined') return;

  if (!hasPendingUpdate()) {
    await checkForNewVersion(true);
  }
  if (!hasPendingUpdate()) return;

  await applyAvailableUpdate();
}

/** Ручная перезагрузка страницы (F5 / кнопка браузера), а не SPA-переход. */
function isReloadNavigation(): boolean {
  try {
    const entries = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    if (entries[0]) return entries[0].type === 'reload';
    const legacy = (performance as Performance & { navigation?: { type?: number } }).navigation;
    return legacy?.type === 1;
  } catch {
    return false;
  }
}

/**
 * Проверка при загрузке документа.
 *
 * Обычный заход в читалку не трогаем — чтение не должно прерываться.
 * Ручная перезагрузка (даже в читалке) и загрузка обычной страницы сразу
 * подхватывают свежую сборку.
 */
export async function checkUpdateOnPageLoad(): Promise<void> {
  if (platform.kind !== 'web' || typeof window === 'undefined') return;
  if (!isReloadNavigation() && isReaderRoute(window.location.pathname)) return;
  await maybeApplyPendingUpdate();
}

/**
 * Сверяет сборку в документе с `/version.json`.
 * Возвращает `true`, если найдено обновление (показана кнопка «Обновить»).
 */
export function checkForNewVersion(force = false): Promise<boolean> {
  if (platform.kind !== 'web' || typeof window === 'undefined') return Promise.resolve(false);
  if (checking) return checking;

  const now = Date.now();
  if (!force && now - lastCheck < MIN_CHECK_GAP_MS) return Promise.resolve(false);
  lastCheck = now;

  const current = currentBuildId();
  if (!current) return Promise.resolve(false);

  checking = (async () => {
    try {
      const response = await fetch(`/version.json?_=${now}`, {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) return false;
      const data = (await response.json()) as { build?: string };
      const serverBuild = data.build?.trim();
      if (!serverBuild || serverBuild === current) return false;
      if (alreadyApplied(serverBuild)) return false;

      markUpdateAvailable(serverBuild);
      return true;
    } catch {
      return false;
    } finally {
      checking = null;
    }
  })();

  return checking;
}

/**
 * Следит за обновлениями: при возврате во вкладку, при фокусе и раз в 10 минут.
 * Дополнительно дёргает проверку service worker — браузер сам делает это
 * не чаще раза в сутки. Ничего не перезагружает: только запоминает, что
 * обновление готово, а применит его переход по страницам или перезагрузка.
 */
export function startUpdateWatcher() {
  if (platform.kind !== 'web' || typeof window === 'undefined') return;

  let lastSwUpdate = 0;
  const checkSw = () => {
    const now = Date.now();
    if (now - lastSwUpdate < MIN_CHECK_GAP_MS) return;
    lastSwUpdate = now;
    swRegistration?.update().catch(() => {});
  };

  const check = (force = false) => {
    void checkForNewVersion(force);
    checkSw();
  };

  // Первая проверка — после того, как страница отрисовалась.
  window.setTimeout(() => check(true), 2500);
  window.setInterval(() => check(false), CHECK_INTERVAL_MS);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check(false);
  });
  window.addEventListener('focus', () => check(false));
  window.addEventListener('online', () => check(true));
}
