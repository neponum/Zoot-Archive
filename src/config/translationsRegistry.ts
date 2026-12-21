import { Language } from '../types';

export interface TranslationInfo {
  translators: string[];
  translatedEpisodes: string[];
  /** Mapping of episode IDs to their primary translator */
  episodeTranslatorMapping?: Record<string, string>;
}

export const TRANSLATOR_METADATA: Record<string, { displayName: string; note: string; isAI: boolean }> = {
  nep0num: {
    displayName: 'Нейроперевод',
    note: 'Нейроперевод',
    isAI: true,
  },
  neponum: {
    displayName: 'Нейроперевод',
    note: 'Нейроперевод',
    isAI: true,
  },
  mormor: {
    displayName: 'MorMor',
    note: 'Перевод 13-й главы',
    isAI: false,
  },
};

/** Public label used for AI-assisted translations instead of the author nickname. */
export const AI_TRANSLATOR_LABEL = 'Нейроперевод';

/** Подпись для CSV без имени автора: старые загрузки Discord-бота. */
export const COMMUNITY_TRANSLATOR_LABEL = 'Сообщество';

export function isAITranslator(translator?: string | null): boolean {
  if (!translator) return false;
  const key = translator.toLowerCase();
  return key === 'nep0num' || key === 'neponum' || TRANSLATOR_METADATA[key]?.isAI === true;
}

/**
 * Name shown in the UI for a translator.
 * AI translations are displayed as a plain "Нейроперевод" label — never as the
 * author nickname.
 */
/** Язык интерфейса хранится в localStorage; сервис не должен зависеть от React. */
function isRussianUi(): boolean {
  try {
    const saved = localStorage.getItem('arknights_ui_lang');
    if (saved) return saved.startsWith('ru');
  } catch {
    /* приватный режим — считаем русским по умолчанию */
  }
  return true;
}

export function getTranslatorDisplayName(translator?: string | null): string {
  if (!translator) return '';
  if (isAITranslator(translator)) return isRussianUi() ? AI_TRANSLATOR_LABEL : 'AI translation';
  if (translator === COMMUNITY_TRANSLATOR_LABEL && !isRussianUi()) return 'Community';
  return translator;
}

export function sortTranslators(translators: string[]): string[] {
  if (!translators || !Array.isArray(translators)) return [];
  const human = translators.filter(t => !isAITranslator(t));
  const ai = translators.filter(t => isAITranslator(t));
  return [...human, ...ai];
}

export function getDefaultTranslator(translators: string[]): string | undefined {
  const sorted = sortTranslators(translators);
  return sorted[0];
}

export function getTranslatorLabel(translator?: string | null): string {
  if (!translator) return '';
  return getTranslatorDisplayName(translator);
}

// Реестр пользовательских переводов.
// Здесь указываются авторы перевода и список ID эпизодов (например, 'main_00', 'act17side'),
// которые уже переведены и готовы к отображению для конкретного языка.
export const TRANSLATION_REGISTRY: Partial<Record<Language, TranslationInfo>> = {
  ru_RU: {
    translators: ['neksi0762', 'frostymisery17', 'naoshka_v', 'ilarhion', 'num4ar', 'nep0num', 'centurion_vendigo', 'mormor'],
    translatedEpisodes: ['main_0', 'main_1'],
    episodeTranslatorMapping: {}
  },
};

