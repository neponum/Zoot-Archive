import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowUp,
  Download,
  ExternalLink,
  FileText,
  Folder,
  Home,
  Loader2,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { fetchChapterList } from '../../services/storyService';
import type { StoryEpisode } from '../../types';
import STORY_TITLES_RU from '../../data/storyTitlesRu.json';
import { getUiLanguage } from '../../utils/uiLanguage';

/**
 * Браузер переводов в `neponum/zoot-data/translation` в духе файлового
 * дерева GitHub: папки эпизодов, CSV-файлы, поиск и размеры.
 *
 * Листинг берётся из GitHub Contents API (один запрос на папку), а для поиска
 * по всему `story/` — один запрос дерева (`git/trees?recursive=1`). Рядом с
 * кодами (`act55side`) показываются названия эпизодов из каталога историй,
 * поэтому искать можно по «Время в путь!», а не только по `actN`.
 *
 * Оформление повторяет архив оперативников: светло-серый фон с точечной
 * сеткой, тёмная навигационная панель слева сверху, тёмный фильтр-бар и
 * «полароидные» карточки в сетке.
 */

const REPO = 'neponum/zoot-data';
const API = `https://api.github.com/repos/${REPO}/contents`;
const TREE_API = `https://api.github.com/repos/${REPO}/git/trees`;
const RAW = `https://raw.githubusercontent.com/${REPO}/main/translation/ru_RU`;
const ROOT = 'translation/ru_RU';

/** Шрифт заголовков карточек — как у полароидов оперативников. */
const CONDENSED_FONT = "'Barlow Condensed', 'Oswald', 'Arial Narrow', sans-serif";

interface Entry {
  name: string;
  path: string;
  type: 'dir' | 'file';
  size: number;
}

type KindFilter = 'all' | 'dir' | 'file';

function formatSize(bytes: number, isRu = true): string {
  if (!bytes) return '—';
  const units = isRu ? ['Б', 'КБ', 'МБ'] : ['B', 'KB', 'MB'];
  if (bytes < 1024) return `${bytes} ${units[0]}`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ${units[1]}`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} ${units[2]}`;
}

function saveBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

const parentOf = (path: string) => path.split('/').slice(0, -1).join('/');

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return '';
  return name.slice(dot + 1).toUpperCase();
}

/** Цвет левой полоски тега: папки — жёлтые, файлы — по расширению. */
function entryAccent(entry: Entry): string {
  if (entry.type === 'dir') return '#f5b400';
  const ext = extensionOf(entry.name);
  if (ext === 'CSV') return '#38bdf8';
  if (ext === 'JSON') return '#a78bfa';
  if (ext === 'MD') return '#34d399';
  return '#f5b400';
}

/** Сколько строк CSV показываем в предпросмотре: файлы бывают по несколько тысяч строк. */
const MAX_PREVIEW_ROWS = 300;

/**
 * Разбор CSV с кавычками и переводами строк внутри полей: в шаблонах
 * реплик тексты многострочные, обычный `split('\n')` их ломает.
 */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];

    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (char !== '\r') {
      field += char;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

const META_LABELS: Record<string, string> = {
  __translator__: 'Переводчик',
  __language__: 'Язык',
  __episode__: 'Эпизод',
  __chapter__: 'Глава',
};

const META_LABELS_EN: Record<string, string> = {
  __translator__: 'Translator',
  __language__: 'Language',
  __episode__: 'Episode',
  __chapter__: 'Chapter',
};

interface PreviewData {
  entry: Entry;
  header: string[];
  meta: Array<{ label: string; value: string }>;
  rows: string[][];
  total: number;
  /** Для JSON: готовый текст вместо таблицы. */
  text?: string;
}

/** Ширина колонок по смыслу заголовка: ID и имена узкие, тексты — свободные. */
function columnClass(name: string): string {
  const key = name.trim().toLowerCase();
  if (key === 'id') return 'w-[112px]';
  if (key === 'character' || key === 'title') return 'w-[136px]';
  if (key === 'reference' || key === 'original_zh') return 'w-[160px]';
  return '';
}

export const TranslationRepoPage: React.FC = () => {
  const navigate = useNavigate();
  const uiLang = getUiLanguage();
  const isRu = uiLang === 'ru_RU' || uiLang === 'ru_RU_CN';
  const tr = (ru: string, en: string) => (isRu ? ru : en);
  const [path, setPath] = useState(ROOT);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [storyTree, setStoryTree] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [busyFile, setBusyFile] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [previewLoading, setPreviewLoading] = useState<string | null>(null);
  const [titles, setTitles] = useState<{
    episodes: Map<string, string[]>;
    files: Map<string, string[]>;
  }>({ episodes: new Map(), files: new Map() });
  const cache = useRef(new Map<string, Entry[]>());

  const load = useCallback(async (target: string, force = false) => {
    const cached = cache.current.get(target);
    if (cached && !force) {
      setEntries(cached);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`${API}/${target}`, {
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (response.status === 403) {
        throw new Error(tr('GitHub ограничил число запросов (60 в час на IP). Попробуйте позже.', 'GitHub rate limit reached (60 requests per hour per IP). Try again later.'));
      }
      if (!response.ok) throw new Error(tr(`GitHub ответил ${response.status}`, `GitHub responded ${response.status}`));
      const data = (await response.json()) as Array<Record<string, unknown>>;
      const list: Entry[] = data
        .map((item) => ({
          name: String(item.name || ''),
          path: String(item.path || ''),
          type: item.type === 'dir' ? ('dir' as const) : ('file' as const),
          size: Number(item.size || 0),
        }))
        .sort((a, b) => {
          if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
          return a.name.localeCompare(b.name, 'ru');
        });
      cache.current.set(target, list);
      setEntries(list);

      // Дерево `story/` нужно один раз: по нему идёт поиск по всем эпизодам.
      if (target === ROOT) {
        const story = data.find((item) => item.name === 'story' && item.type === 'dir');
        const sha = story ? String(story.sha || '') : '';
        if (sha) void loadStoryTree(sha);
      }
    } catch (caught) {
      setEntries([]);
      setError(caught instanceof Error ? caught.message : tr('Не удалось загрузить список', 'Failed to load the list'));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadStoryTree = useCallback(async (sha: string) => {
    try {
      const response = await fetch(`${TREE_API}/${sha}?recursive=1`, {
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (!response.ok) return;
      const data = (await response.json()) as { tree?: Array<Record<string, unknown>> };
      const list: Entry[] = (data.tree || [])
        .filter((item) => item.type === 'tree' || item.type === 'blob')
        .map((item) => ({
          name: String(item.path || '').split('/').pop() || '',
          path: `translation/ru_RU/story/${String(item.path || '')}`,
          type: item.type === 'tree' ? ('dir' as const) : ('file' as const),
          size: Number(item.size || 0),
        }));
      setStoryTree(list);
    } catch {
      // Поиск по дереву просто не включится — браузер продолжит работать.
    }
  }, []);

  useEffect(() => {
    void load(path);
  }, [path, load]);

  // Названия эпизодов и глав: искать по «Время в путь!» удобнее, чем по act55side.
  useEffect(() => {
    let cancelled = false;
    fetchChapterList()
      .then((episodes: StoryEpisode[]) => {
        if (cancelled) return;
        const ruChapters = (STORY_TITLES_RU as { chapters?: Record<string, string> }).chapters || {};
        const ruEpisodes = (STORY_TITLES_RU as { episodes?: Record<string, string> }).episodes || {};
        const episodeTitles = new Map<string, string[]>();
        const fileTitles = new Map<string, string[]>();
        for (const episode of episodes) {
          const names = [ruChapters[episode.id], episode.name].filter(Boolean) as string[];
          if (names.length) episodeTitles.set(episode.id.toLowerCase(), names);
          for (const chapter of episode.chapters || []) {
            const base = chapter.storyTxt.split('/').pop()?.replace(/\.txt$/, '');
            if (!base) continue;
            const code = chapter.code || '';
            const localized = ruEpisodes[`${episode.id}|${code}`];
            const values = [localized, chapter.name, code].filter(Boolean) as string[];
            if (values.length) fileTitles.set(base.toLowerCase(), values);
          }
        }
        setTitles({ episodes: episodeTitles, files: fileTitles });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const aliasesOf = useCallback(
    (entry: Entry): string[] => {
      if (entry.type === 'dir') return titles.episodes.get(entry.name.toLowerCase()) || [];
      const base = entry.name.replace(/\.csv$/, '');
      const direct = titles.files.get(base.toLowerCase());
      if (direct) return direct;
      // `level_act55side_st01_nep0num.csv` → `level_act55side_st01`
      const stripped = base.replace(
        /_(neksi0762|frostymisery17|naoshka_v|ilarhion|num4ar|nep0num|neponum|vendigo|myshanin)$/i,
        ''
      );
      return titles.files.get(stripped.toLowerCase()) || [];
    },
    [titles]
  );

  const titleOf = useCallback(
    (entry: Entry): string => aliasesOf(entry)[0] || '',
    [aliasesOf]
  );

  /** Родительская папка: вверх ведёт кнопка. */
  const parentPath = useMemo(() => {
    const parts = path.split('/');
    return parts.length > 1 ? parts.slice(0, -1).join('/') : '';
  }, [path]);

  /** Хлебные крошки: сегменты пути после `translation/ru_RU`. */
  const crumbs = useMemo(() => {
    const relative = path.startsWith(ROOT) ? path.slice(ROOT.length).replace(/^\//, '') : '';
    const parts = relative ? relative.split('/') : [];
    const items: Array<{ label: string; target: string }> = [{ label: 'RU_RU', target: ROOT }];
    let acc = ROOT;
    for (const part of parts) {
      acc = `${acc}/${part}`;
      items.push({ label: part, target: acc });
    }
    return items;
  }, [path]);

  const navigateTo = useCallback((target: string) => {
    setQuery('');
    setKindFilter('all');
    setPath(target);
  }, []);

  const searchResults = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    const pool = storyTree.length ? storyTree : entries;
    const seen = new Set<string>();
    const results: Entry[] = [];
    for (const entry of pool) {
      // В результатах оставляем папки эпизодов и файлы сцен: искать нужно
      // и «act55side», и `story/main/main_5`, и конкретный
      // `level_main_05-10_beg_nep0num.csv`. Служебные каталоги отсекаем.
      const parts = entry.path.split('/');
      const depth = parts.length;
      const isEpisodeDir =
        entry.type === 'dir' &&
        (depth === 3 || depth === 4 || (depth === 5 && parts[3] === 'main'));
      const isSceneFile = entry.type === 'file' && depth >= 4;
      if (!isEpisodeDir && !isSceneFile) continue;
      const haystack = [entry.name, entry.path, ...aliasesOf(entry)]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(needle)) continue;
      if (seen.has(entry.path)) continue;
      seen.add(entry.path);
      results.push(entry);
      if (results.length >= 200) break;
    }
    return results;
  }, [query, storyTree, entries, aliasesOf]);

  const visible = useMemo(() => {
    const base = query.trim() ? searchResults : entries;
    if (kindFilter === 'all') return base;
    return base.filter((entry) => entry.type === kindFilter);
  }, [query, searchResults, entries, kindFilter]);

  const kindCounts = useMemo(
    () => ({
      all: entries.length,
      dir: entries.filter((entry) => entry.type === 'dir').length,
      file: entries.filter((entry) => entry.type === 'file').length,
    }),
    [entries]
  );

  const download = async (entry: Entry) => {
    setBusyFile(entry.path);
    try {
      const response = await fetch(`${RAW}/${entry.path.replace('translation/ru_RU/', '')}`);
      if (!response.ok) throw new Error(String(response.status));
      saveBlob(entry.name, await response.blob());
    } catch {
      setError(tr(`Не удалось скачать ${entry.name}`, `Failed to download ${entry.name}`));
    } finally {
      setBusyFile(null);
    }
  };

  const openPreview = async (entry: Entry) => {
    setPreviewLoading(entry.path);
    try {
      const response = await fetch(`${RAW}/${entry.path.replace(`${ROOT}/`, '')}`);
      if (!response.ok) throw new Error(String(response.status));
      const text = await response.text();

      if (entry.name.toLowerCase().endsWith('.json')) {
        let pretty = text;
        try {
          pretty = JSON.stringify(JSON.parse(text), null, 2);
        } catch {
          // Битый JSON показываем как есть — так его хотя бы видно.
        }
        setPreview({ entry, header: [], meta: [], rows: [], total: 0, text: pretty });
        return;
      }

      const parsed = parseCsv(text);
      const header = parsed[0] || [];
      const body = parsed
        .slice(1)
        .filter((row) => row.some((cell) => cell.trim() !== ''));
      const meta = body
        .filter((row) => /^__.+__$/.test((row[0] || '').trim()))
        .map((row) => ({
          label: (isRu ? META_LABELS : META_LABELS_EN)[(row[0] || '').trim()] || (row[0] || '').replace(/^__|__$/g, ''),
          value: row.slice(1).map((cell) => cell.trim()).filter(Boolean).join(' · '),
        }));
      const rows = body.filter((row) => !/^__.+__$/.test((row[0] || '').trim()));

      setPreview({
        entry,
        header,
        meta,
        rows: rows.slice(0, MAX_PREVIEW_ROWS),
        total: rows.length,
      });
    } catch {
      setError(tr(`Не удалось открыть ${entry.name}`, `Failed to open ${entry.name}`));
    } finally {
      setPreviewLoading(null);
    }
  };

  const openEntry = (entry: Entry) => {
    if (entry.type === 'dir') {
      navigateTo(entry.path);
      return;
    }
    void openPreview(entry);
  };

  useEffect(() => {
    if (!preview) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPreview(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [preview]);

  const kindFilters: Array<{ id: KindFilter; ru: string; en: string }> = [
    { id: 'all', ru: 'ВСЕ', en: 'ALL' },
    { id: 'dir', ru: 'ПАПКИ', en: 'FOLDERS' },
    { id: 'file', ru: 'ФАЙЛЫ', en: 'FILES' },
  ];

  const hasActiveFilter = Boolean(query.trim()) || kindFilter !== 'all';

  return (
    <div
      className="scrollbar-terminal fixed inset-0 z-50 overflow-y-auto overflow-x-hidden text-[#1c1e21] select-none"
      style={{
        background:
          'linear-gradient(128deg, #c6cacd 0%, #b5b9bd 48%, #9fa4a9 100%)',
      }}
    >
      {/* Лёгкая точечная сетка — как на странице архива оперативников */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 opacity-45"
        style={{
          backgroundImage:
            'radial-gradient(circle, rgba(255,255,255,0.65) 1px, transparent 1.2px)',
          backgroundSize: '64px 64px',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0"
        style={{
          backgroundImage:
            'linear-gradient(28deg, rgba(60,64,68,0.22) 0%, rgba(60,64,68,0.08) 26%, transparent 45%)',
        }}
      />

      {/* Верхняя левая навигационная панель (`<` назад, домой, уровень выше) */}
      <div className="fixed top-2.5 left-3 z-50 flex items-center bg-[#2b2d30]/90 shadow-[0_6px_18px_rgba(0,0,0,0.42)]">
        <button
          type="button"
          onClick={() => navigate(-1)}
          aria-label={tr('Назад', 'Back')}
          title={tr('Назад', 'Back')}
          className="flex h-[38px] w-[60px] cursor-pointer items-center pl-4 text-white transition-colors hover:bg-white/10 sm:h-[42px] sm:w-[104px]"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            className="h-6 w-6"
          >
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
        <button
          type="button"
          onClick={() => navigate('/')}
          aria-label={tr('На главную', 'Home')}
          title={tr('На главную', 'Home')}
          className="flex h-[38px] w-[56px] cursor-pointer items-center justify-center border-l border-white/15 text-white transition-colors hover:bg-white/10 sm:h-[42px] sm:w-[128px]"
        >
          <svg viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5">
            <path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z" />
          </svg>
        </button>
        <button
          type="button"
          onClick={() => parentPath && navigateTo(parentPath)}
          disabled={!parentPath}
          aria-label={tr('Уровень выше', 'Up one level')}
          title={tr('Уровень выше', 'Up one level')}
          className="flex h-[38px] w-[52px] cursor-pointer items-center justify-center border-l border-white/15 text-white transition-colors hover:bg-white/10 disabled:cursor-default disabled:text-white/25 disabled:hover:bg-transparent sm:h-[42px] sm:w-[56px]"
        >
          <ArrowUp className="h-4 w-4" />
        </button>
      </div>

      <div className="relative z-20 mx-auto max-w-[1380px] px-3 pb-20 pt-24 sm:px-12 sm:pt-28">
        {error && (
          <div className="mb-4 flex items-center gap-2 border border-[#f5b400]/50 bg-[#202225]/92 px-3.5 py-2.5 text-[11px] font-bold uppercase tracking-[0.08em] text-[#f5b400] shadow-[0_8px_20px_rgba(0,0,0,0.22)]">
            <span className="shrink-0 text-sm leading-none">!</span>
            <span className="min-w-0 flex-1">{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              className="shrink-0 cursor-pointer text-white/60 transition-colors hover:text-white"
              title={tr('Закрыть', 'Close')}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Тёмный тактический бар: путь, фильтры, поиск и действия */}
        <div className="mb-8 flex flex-col gap-2 border border-black/25 bg-[#202225]/90 p-2.5 shadow-[0_8px_20px_rgba(0,0,0,0.22)]">
          {/* Строка 1: хлебные крошки + обновление/GitHub */}
          <div className="flex items-center gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto scrollbar-terminal pb-1">
              {crumbs.map((crumb, index) => {
                const active = index === crumbs.length - 1;
                return (
                  <React.Fragment key={crumb.target}>
                    {index > 0 && (
                      <span aria-hidden="true" className="shrink-0 text-white/30">
                        /
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => !active && navigateTo(crumb.target)}
                      disabled={active}
                      title={crumb.label}
                      className={`h-8 max-w-[190px] shrink-0 truncate px-2.5 text-[10px] font-bold uppercase tracking-[0.08em] transition-colors sm:text-[11px] ${
                        active
                          ? 'cursor-default bg-[#f5b400] text-[#121315]'
                          : 'cursor-pointer bg-[#2c2f33] text-white/80 hover:bg-[#3a3e44] hover:text-white'
                      }`}
                    >
                      {crumb.label}
                    </button>
                  </React.Fragment>
                );
              })}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  cache.current.delete(path);
                  void load(path, true);
                }}
                title={tr('Обновить', 'Refresh')}
                className="flex h-8 cursor-pointer items-center gap-1.5 bg-[#2c2f33] px-2.5 text-[10px] font-bold uppercase tracking-[0.1em] text-white/80 transition-colors hover:bg-[#3a3e44] hover:text-white"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">{tr('Обновить', 'Refresh')}</span>
              </button>
              <a
                href={`https://github.com/${REPO}/tree/main/${path}`}
                target="_blank"
                rel="noopener noreferrer"
                title={tr('Открыть папку на GitHub', 'Open folder on GitHub')}
                className="flex h-8 cursor-pointer items-center gap-1.5 bg-[#2c2f33] px-2.5 text-[10px] font-bold uppercase tracking-[0.1em] text-white/80 transition-colors hover:bg-[#3a3e44] hover:text-white"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">GitHub</span>
              </a>
            </div>
          </div>

          {/* Строка 2: фильтр по типу, поиск и счётчик */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex shrink-0 items-center gap-1">
              {kindFilters.map((filter) => {
                const active = kindFilter === filter.id;
                return (
                  <button
                    key={filter.id}
                    type="button"
                    onClick={() => setKindFilter(filter.id)}
                    aria-pressed={active}
                    className={`h-8 cursor-pointer px-2.5 text-[11px] font-bold uppercase tracking-[0.08em] transition-colors ${
                      active
                        ? 'bg-[#f5b400] text-[#121315]'
                        : 'bg-[#2c2f33] text-white/80 hover:bg-[#3a3e44] hover:text-white'
                    }`}
                  >
                    {isRu ? filter.ru : filter.en}
                    <span className="ml-1 tabular-nums opacity-70">
                      {kindCounts[filter.id]}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex h-8 min-w-[200px] flex-1 items-center gap-2 border border-white/15 bg-[#141517] px-3">
              <Search className="h-3.5 w-3.5 shrink-0 text-white/45" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={tr(
                  'ПОИСК: ACT55SIDE, «ВРЕМЯ В ПУТЬ!», TL-ST-1, ФАЙЛ…',
                  'SEARCH: ACT55SIDE, “TIME TO SET OFF!”, TL-ST-1, FILE…'
                )}
                className="h-full w-full bg-transparent text-xs uppercase tracking-wider text-white outline-none placeholder:text-white/40"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="shrink-0 cursor-pointer text-white/50 transition-colors hover:text-white"
                  title={tr('Очистить', 'Clear')}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <span className="hidden shrink-0 text-[10px] font-bold uppercase tracking-[0.14em] text-white/45 lg:inline">
              {query.trim()
                ? tr(`найдено ${visible.length}`, `${visible.length} found`)
                : tr(`${entries.length} в папке`, `${entries.length} in folder`)}
            </span>
          </div>
        </div>

        {/* Сетка «полароидных» карточек в стиле архива оперативников */}
        {loading && entries.length === 0 ? (
          <div className="flex items-center justify-center gap-2.5 py-24 text-[11px] font-bold uppercase tracking-[0.18em] text-[#313335]/80">
            <span className="h-3 w-3 animate-spin rounded-full border-2 border-[#313335]/25 border-t-[#f5b400]" />
            {tr('Загружаем список…', 'Loading list…')}
          </div>
        ) : visible.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-20 text-center">
            <span className="text-3xl" aria-hidden="true">
              ⌕
            </span>
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#313335]/80">
              {query.trim()
                ? tr('Ничего не найдено', 'Nothing found')
                : kindFilter !== 'all'
                  ? tr('В папке нет таких файлов', 'No such entries in this folder')
                  : tr('Папка пуста', 'Folder is empty')}
            </p>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setKindFilter('all');
                }}
                className="mt-2 h-8 cursor-pointer border border-black/30 bg-[#2c2f33] px-4 text-[10px] font-bold uppercase tracking-[0.16em] text-white transition-colors hover:bg-[#3a3e44]"
              >
                {tr('Сбросить фильтры', 'Reset filters')}
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-2 justify-items-center gap-4 sm:grid-cols-3 sm:gap-9 md:grid-cols-4 lg:grid-cols-5">
            {visible.map((entry, index) => {
              const title = titleOf(entry);
              const accent = entryAccent(entry);
              const ext = extensionOf(entry.name);
              const isDir = entry.type === 'dir';
              const parentLabel = parentOf(entry.path).replace('translation/ru_RU/', '');

              return (
                <div
                  key={entry.path}
                  className="group relative w-full max-w-[228px] bg-[#ededee] px-[12px] pb-0 pt-[12px] text-left shadow-[-10px_14px_22px_rgba(0,0,0,0.34),-2px_4px_8px_rgba(0,0,0,0.20)] transition-all duration-300 hover:-translate-y-1 hover:shadow-[-12px_18px_28px_rgba(0,0,0,0.46)]"
                  style={{
                    backgroundImage:
                      'radial-gradient(circle at 30% 20%, rgba(255,255,255,0.7) 0%, rgba(232,234,236,0.95) 100%)',
                  }}
                >
                  {/* Чёрный тег слева сверху: DIR/FILE + номер или расширение */}
                  <div className="pointer-events-none absolute left-0 top-[12px] z-30 flex items-stretch bg-[#0b0c0e] shadow-[2px_4px_10px_rgba(0,0,0,0.45)]">
                    <span
                      aria-hidden="true"
                      className="w-[4.5px] shrink-0"
                      style={{ backgroundColor: accent }}
                    />
                    <div className="flex items-center gap-2 px-2.5 py-1.5">
                      <div className="flex flex-col text-[8px] font-extrabold uppercase leading-[1.02] tracking-[0.02em] text-[#82868c]">
                        <span>{isDir ? 'DIR' : 'FILE'}</span>
                        <span>NO. /</span>
                      </div>
                      <span
                        style={{ fontFamily: CONDENSED_FONT }}
                        className="text-[15px] font-extrabold uppercase leading-none tracking-[0.02em] text-white sm:text-[16px]"
                      >
                        {isDir ? String(index + 1).padStart(2, '0') : ext || 'FILE'}
                      </span>
                    </div>
                  </div>

                  {/* Основная кликабельная область карточки */}
                  <button
                    type="button"
                    onClick={() => openEntry(entry)}
                    title={entry.type === 'file' ? tr('Открыть предпросмотр', 'Open preview') : entry.path}
                    className="block w-full cursor-pointer text-left focus:outline-none"
                  >
                    {/* Тёмный угольный квадрат с иконкой папки или расширением файла */}
                    <div
                      className="relative aspect-square w-full overflow-hidden bg-[#313234]"
                      style={{
                        backgroundImage:
                          'radial-gradient(circle at 55% 58%, #47484b 0%, #2a2b2d 100%)',
                      }}
                    >
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 border border-black/20"
                      />
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-2 border border-white/[0.06]"
                      />
                      {/* Уголки-метки как на техническом паспорте */}
                      <span aria-hidden="true" className="pointer-events-none absolute right-2 top-2 h-4 w-4 border-r border-t border-white/20" />
                      <span aria-hidden="true" className="pointer-events-none absolute bottom-2 left-2 h-4 w-4 border-b border-l border-white/20" />

                      {previewLoading === entry.path ? (
                        <div className="absolute inset-0 flex items-center justify-center">
                          <Loader2 className="h-8 w-8 animate-spin text-white/80" />
                        </div>
                      ) : isDir ? (
                        <div className="absolute inset-0 flex flex-col items-center justify-center transition-transform duration-300 group-hover:scale-[1.04]">
                          <Folder
                            className="h-16 w-16 text-white/85 drop-shadow-[0_6px_10px_rgba(0,0,0,0.4)] sm:h-20 sm:w-20"
                            fill="currentColor"
                          />
                          <span className="mt-3 text-[8px] font-bold uppercase tracking-[0.24em] text-white/45">
                            {tr('папка', 'folder')}
                          </span>
                        </div>
                      ) : (
                        <div className="absolute inset-0 flex flex-col items-center justify-center transition-transform duration-300 group-hover:scale-[1.04]">
                          <span
                            style={{ fontFamily: CONDENSED_FONT }}
                            className="text-[44px] font-black uppercase leading-none tracking-[0.04em] text-white/90 drop-shadow-[0_6px_10px_rgba(0,0,0,0.45)] sm:text-[54px]"
                          >
                            {ext || 'FILE'}
                          </span>
                          <span className="mt-3 text-[8px] font-bold uppercase tracking-[0.24em] text-white/45">
                            {tr('файл перевода', 'translation file')}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Нижняя подпись полароида */}
                    <div className={`flex min-h-[54px] items-center gap-2 pb-2 pt-2 ${isDir ? '' : 'pr-8'}`}>
                      <div className="min-w-0 flex-1">
                        <div
                          style={{ fontFamily: CONDENSED_FONT }}
                          className="truncate text-[17px] font-extrabold uppercase leading-none tracking-[0.02em] text-[#313335] sm:text-[19px]"
                        >
                          {entry.name}
                        </div>
                        <div className="mt-1 truncate text-[9px] font-bold uppercase tracking-[0.12em] text-[#5a5d62]/85">
                          {isDir
                            ? title || tr('папка', 'folder')
                            : `${formatSize(entry.size, isRu)}${title ? ` · ${title}` : query.trim() ? ` · ${parentLabel}` : ''}`}
                        </div>
                      </div>
                    </div>
                  </button>

                  {/* Кнопка скачивания файла */}
                  {!isDir && (
                    <button
                      type="button"
                      onClick={() => void download(entry)}
                      title={tr('Скачать', 'Download')}
                      className="absolute bottom-2.5 right-2.5 z-30 flex h-7 w-7 cursor-pointer items-center justify-center bg-[#2f3134] text-white transition-colors hover:bg-[#f5b400] hover:text-[#121315]"
                    >
                      {busyFile === entry.path ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Предпросмотр файла в стиле досье из архива оперативников */}
      {preview && (
        <div
          className="fixed inset-0 z-[60] overflow-y-auto overflow-x-hidden select-none"
          style={{
            background:
              'radial-gradient(circle at 60% 50%, #d3d5d8 0%, #b5b8bc 54%, #82868b 100%)',
          }}
          onClick={() => setPreview(null)}
        >
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 opacity-35"
            style={{
              backgroundImage:
                'radial-gradient(rgba(105,109,114,0.48) 1.5px, transparent 1.5px)',
              backgroundSize: '16px 16px',
            }}
          />

          <div className="relative z-10 mx-auto flex min-h-full w-full max-w-[1180px] flex-col px-3 pb-5 pt-20 sm:px-6 sm:pt-24">
            <div
              className="flex w-full flex-col"
              onClick={(event) => event.stopPropagation()}
            >
              {/* Тёмная шапка модуля */}
              <div className="mb-3 flex shrink-0 items-center gap-3 border border-[#151618] bg-gradient-to-r from-[#45484c] via-[#2d2f33] to-[#1e2023] py-3 pl-3 pr-2 shadow-[0_8px_22px_rgba(0,0,0,0.4)] sm:pl-5 sm:pr-3">
                <div
                  aria-hidden="true"
                  className="h-10 w-1.5 shrink-0"
                  style={{ backgroundColor: entryAccent(preview.entry) }}
                />
                <div className="min-w-0 flex-1">
                  <div
                    style={{ fontFamily: CONDENSED_FONT }}
                    className="truncate text-[18px] font-extrabold uppercase leading-none tracking-[0.03em] text-white sm:text-[22px]"
                  >
                    {preview.entry.name}
                  </div>
                  <div className="mt-1 truncate font-mono text-[10px] text-white/45">
                    {preview.entry.path.replace('translation/ru_RU/', '')} ·{' '}
                    {formatSize(preview.entry.size, isRu)}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <a
                    href={`https://github.com/${REPO}/blob/main/${preview.entry.path}`}
                    target="_blank"
                    rel="noreferrer"
                    title={tr('Открыть на GitHub', 'Open on GitHub')}
                    className="flex h-8 w-8 cursor-pointer items-center justify-center text-white/70 transition-colors hover:bg-white/10 hover:text-white sm:h-9 sm:w-9"
                  >
                    <ExternalLink className="h-4 w-4" />
                  </a>
                  <button
                    type="button"
                    onClick={() => void download(preview.entry)}
                    title={tr('Скачать', 'Download')}
                    className="flex h-8 w-8 cursor-pointer items-center justify-center text-white/70 transition-colors hover:bg-white/10 hover:text-white sm:h-9 sm:w-9"
                  >
                    {busyFile === preview.entry.path ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Download className="h-4 w-4" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreview(null)}
                    title={tr('Закрыть', 'Close')}
                    className="flex h-8 w-8 cursor-pointer items-center justify-center bg-[#2c2f33] text-white/85 transition-colors hover:bg-[#f5b400] hover:text-[#121315] sm:h-9 sm:w-9"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Метаданные перевода */}
              {preview.meta.length > 0 && (
                <div className="mb-3 flex shrink-0 flex-wrap gap-x-5 gap-y-1 border-l-4 border-[#f5b400] bg-[#202225]/92 px-3.5 py-2 text-[10px] font-bold uppercase tracking-[0.1em] text-white/70 shadow-md sm:text-[11px]">
                  {preview.meta.map((item) => (
                    <span key={item.label}>
                      <span className="text-[#f5b400]">{item.label}:</span>{' '}
                      <span className="normal-case tracking-normal text-white/95">
                        {item.value || '—'}
                      </span>
                    </span>
                  ))}
                </div>
              )}

              {/* Содержимое: светлая панель досье */}
              <div className="min-h-[50vh] flex-1 overflow-hidden border border-black/10 bg-[#eef0f2]/95 shadow-[0_8px_20px_rgba(0,0,0,0.18)]">
                <div className="max-h-[70vh] overflow-auto scrollbar-terminal select-text">
                  {preview.text !== undefined ? (
                    <pre className="whitespace-pre-wrap break-words p-4 font-mono text-[11px] leading-relaxed text-[#202225]">
                      {preview.text}
                    </pre>
                  ) : (
                    <table className="w-full min-w-[640px] border-collapse text-left text-[12px]">
                      <thead className="sticky top-0 z-10 bg-[#5a5d62] text-white">
                        <tr>
                          {preview.header.map((name, index) => (
                            <th
                              key={`${name}-${index}`}
                              className={`border-b border-black/20 px-3 py-2 text-[10px] font-bold uppercase tracking-[0.08em] ${columnClass(name)}`}
                            >
                              {name}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {preview.rows.map((row, rowIndex) => (
                          <tr
                            key={rowIndex}
                            className="align-top border-b border-black/10 bg-[#eef0f2] transition-colors last:border-b-0 hover:bg-[#e2e4e7]"
                          >
                            {preview.header.map((name, cellIndex) => {
                              const value = row[cellIndex] ?? '';
                              const emptyTranslation = /translation/i.test(name) && !value.trim();
                              return (
                                <td
                                  key={`${name}-${cellIndex}`}
                                  className={`px-3 py-2 font-medium ${columnClass(name)} ${
                                    emptyTranslation ? 'text-[#5a5d62]/45' : 'text-[#1e2022]'
                                  }`}
                                >
                                  <span className="block whitespace-pre-wrap break-words">
                                    {emptyTranslation ? '—' : value}
                                  </span>
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>

              {/* Нижняя тёмная строка состояния */}
              <div className="mt-3 flex shrink-0 items-center justify-between border border-black/20 bg-[#202225]/92 px-3.5 py-2 text-[10px] font-bold uppercase tracking-[0.14em] text-white/45 shadow-md">
                <span>
                  {preview.text !== undefined
                    ? 'JSON'
                    : tr(
                        `показано ${preview.rows.length} из ${preview.total} строк`,
                        `showing ${preview.rows.length} of ${preview.total} rows`
                      )}
                </span>
                <span className="font-mono normal-case tracking-normal text-white/35">
                  {tr('Esc — закрыть', 'Esc to close')}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
