import { OPERATOR_NAME_MAP } from '../utils/operatorUtils';

/**
 * Русские имена оперативников из перевода (`neponum/zoot-data`).
 *
 * Канон имён живёт в `translation/ru_RU/operator_names.json` ({ names: { char_id: "Имя" } }).
 * Сайт подтягивает его до первого рендера и подменяет `russianName` во всех
 * алиасах `operator_names_map.json`, чтобы переименование оперативника было
 * обычной правкой перевода — без изменений в репозитории сайта и деплоя.
 *
 * Вшитая в сборку карта остаётся фолбэком: офлайн, первый заход без кэша
 * или недоступный GitHub — показываем то, что уже лежит в бандле.
 */

const CACHE_KEY = 'zoot_operator_names_v2';
const NAMES_URLS = [
  'https://raw.githubusercontent.com/neponum/zoot-data/main/translation/ru_RU/operator_names.json',
  'https://fastly.jsdelivr.net/gh/neponum/zoot-data@main/translation/ru_RU/operator_names.json',
];

/** Сколько ждём сеть до первого рендера; дольше — стартуем со вшитыми именами. */
const FETCH_TIMEOUT_MS = 800;

interface NamesPayload {
  names?: Record<string, string>;
}

interface CachedNames extends NamesPayload {
  fetchedAt?: number;
}

/** Подменить `russianName` во всех ключах-алиасах, указывающих на того же оперативника. */
export function applyOperatorNameOverrides(names: Record<string, string>): void {
  if (!names) return;

  // Алиасы (id, cleanId, английский ключ…) — отдельные объекты с одинаковыми
  // englishName/chineseName. Собираем группы, чтобы обновить их разом.
  const groups = new Map<string, string[]>();
  for (const [key, entry] of Object.entries(OPERATOR_NAME_MAP)) {
    const signature = `${entry.englishName}\u0000${entry.chineseName}`;
    const list = groups.get(signature);
    if (list) list.push(key);
    else groups.set(signature, [key]);
  }

  for (const [id, rawName] of Object.entries(names)) {
    const name = String(rawName || '').trim();
    const base = OPERATOR_NAME_MAP[id];
    if (!base || !name) continue;
    const signature = `${base.englishName}\u0000${base.chineseName}`;
    for (const key of groups.get(signature) || [id]) {
      OPERATOR_NAME_MAP[key].russianName = name;
    }
  }
}

/** Синхронно применить имена из прошлого удачного запроса (мгновенный старт). */
export function applyCachedOperatorNames(): void {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as CachedNames;
    if (parsed && parsed.names && typeof parsed.names === 'object') {
      applyOperatorNameOverrides(parsed.names);
    }
  } catch {
    /* приватный режим или битый кэш — остаёмся на вшитой карте */
  }
}

/** Забрать свежие имена из zoot-data и обновить кэш. Ошибки глотаем. */
export async function refreshOperatorNamesOverlay(
  timeoutMs: number = FETCH_TIMEOUT_MS
): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    for (const url of NAMES_URLS) {
      try {
        const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) continue;
        const data = (await response.json()) as NamesPayload;
        if (!data || !data.names || typeof data.names !== 'object') continue;

        applyOperatorNameOverrides(data.names);
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify({ fetchedAt: Date.now(), names: data.names }));
        } catch {
          /* кэш не критичен */
        }
        return;
      } catch {
        if (controller.signal.aborted) return;
        /* пробуем следующую ссылку */
      }
    }
  } finally {
    clearTimeout(timer);
  }
}
