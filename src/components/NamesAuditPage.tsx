import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  Download,
  RotateCcw,
  Search,
  Users,
  X,
} from 'lucide-react';
import NAMES_AUDIT from '../data/namesAudit.json';
import { getUiLanguage } from '../utils/uiLanguage';

/**
 * Сверка имён: ZH → пиньинь → EN → RU, по одному на строку.
 *
 * Данные собирает `scripts/build_names_audit.py` из реестра оперативников,
 * канона имён (`operator_names_map.json`), глоссария подписей и всех
 * сценариев `zoot-data`. Страница показывает расхождения вариантов имени
 * в сюжете и даёт поправить русское имя; правки живут в localStorage
 * и выгружаются JSON-файлом — в репозиторий ничего не пишется.
 */

interface NameVariant {
  ru: string;
  count: number;
}

interface NameEntry {
  key: string;
  kind: 'operator' | 'npc';
  id: string | null;
  zh: string;
  pinyin: string;
  en: string;
  ru: string;
  ruSource: 'operator' | 'glossary' | 'story' | 'none';
  variants: NameVariant[];
  count: number;
  flags: string[];
}

interface AuditStats {
  names: {
    total: number;
    operators: number;
    npcs: number;
    withVariants: number;
    withoutRu: number;
    latinOnly: number;
  };
  story: {
    files: number;
    lines: number;
    linesEmpty: number;
    linesTranslated: number;
    linesPercent: number;
    labels: number;
    labelsEmpty: number;
    labelsWithVariants: number;
  };
  dossiers: { translated: number; total?: number; missing?: string[] };
  voices: { files: number; rows: number; rowsEmpty: number; total?: number; chars?: number; missingFiles?: number };
  skins: { translated: number; total?: number };
  titles?: { translated: number; total: number };
  gallery?: { translated: number; total: number };
}

const DATA = NAMES_AUDIT as { generatedAt: string; stats: AuditStats; names: NameEntry[] };
const ENTRIES = DATA.names;

const STORAGE_KEY = 'zoot_names_audit_v1';
const PAGE_STEP = 120;

type FilterId = 'all' | 'operator' | 'npc' | 'variants' | 'latin';

const SOURCE_LABEL: Record<NameEntry['ruSource'], string> = {
  operator: 'канон',
  glossary: 'глоссарий',
  story: 'из сюжета',
  none: 'нет',
};

function loadEdits(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function saveEdits(edits: Record<string, string>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(edits));
  } catch {
    /* приватный режим — правки просто не переживут перезагрузку */
  }
}

/** Поиск без учёта диакритики: «Аднахиэль» находится по «аднахиэль» и «adnahiel». */
function normalize(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ё/g, 'е');
}

function percent(done: number, total?: number): number {
  if (!total) return 0;
  return Math.min(100, Math.round((done / total) * 1000) / 10);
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

const StatCard: React.FC<{
  title: string;
  value: string;
  note?: string;
  done?: number;
  total?: number;
}> = ({ title, value, note, done, total }) => (
  <div className="border border-white/10 bg-white/[0.02] px-3 py-2.5">
    <div className="text-[10px] uppercase tracking-wider text-white/35">{title}</div>
    <div className="mt-0.5 font-mono text-[15px] text-[#e8e8e8]">{value}</div>
    {typeof total === 'number' && total > 0 && (
      <div className="mt-1.5 h-[2px] w-full bg-white/10">
        <div className="h-full bg-[#f5b400]" style={{ width: `${percent(done || 0, total)}%` }} />
      </div>
    )}
    {note && <div className="mt-1 text-[10px] leading-snug text-white/35">{note}</div>}
  </div>
);

export const NamesAuditPage: React.FC = () => {
  const navigate = useNavigate();
  const uiLang = getUiLanguage();
  const isRu = uiLang === 'ru_RU' || uiLang === 'ru_RU_CN';
  const tr = (ru: string, en: string) => (isRu ? ru : en);

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterId>('all');
  const [edits, setEdits] = useState<Record<string, string>>(() => loadEdits());
  const [visible, setVisible] = useState(PAGE_STEP);
  const [copied, setCopied] = useState(false);
  const [resetArmed, setResetArmed] = useState(false);
  const [showCoverage, setShowCoverage] = useState(true);

  const stats = DATA.stats;

  useEffect(() => {
    saveEdits(edits);
  }, [edits]);

  useEffect(() => {
    setVisible(PAGE_STEP);
  }, [query, filter]);

  useEffect(() => {
    if (!resetArmed) return;
    const timer = setTimeout(() => setResetArmed(false), 5000);
    return () => clearTimeout(timer);
  }, [resetArmed]);

  const valueOf = useCallback(
    (entry: NameEntry) => edits[entry.key] ?? entry.ru,
    [edits]
  );

  const changedEntries = useMemo(
    () => ENTRIES.filter((entry) => valueOf(entry) !== entry.ru),
    [valueOf]
  );

  const filtered = useMemo(() => {
    const needle = normalize(query.trim());
    return ENTRIES.filter((entry) => {
      if (filter === 'operator' && entry.kind !== 'operator') return false;
      if (filter === 'npc' && entry.kind !== 'npc') return false;
      if (filter === 'variants' && !entry.flags.includes('variants')) return false;
      if (filter === 'latin' && !entry.flags.includes('latin')) return false;
      if (!needle) return true;
      const haystack = normalize(
        [entry.zh, entry.pinyin, entry.en, valueOf(entry), entry.id || ''].join(' ')
      );
      return haystack.includes(needle);
    });
  }, [query, filter, valueOf]);

  const shown = filtered.slice(0, visible);

  const exportPayload = useMemo(() => {
    const source = changedEntries.length ? changedEntries : ENTRIES;
    return {
      generatedAt: new Date().toISOString(),
      onlyChanged: changedEntries.length > 0,
      names: source.map((entry) => ({
        id: entry.id,
        zh: entry.zh,
        pinyin: entry.pinyin,
        en: entry.en,
        ru: valueOf(entry),
      })),
    };
  }, [changedEntries, valueOf]);

  const download = () => {
    const name = changedEntries.length ? 'names_ru_changed.json' : 'names_ru_all.json';
    saveBlob(name, new Blob([JSON.stringify(exportPayload, null, 1)], { type: 'application/json' }));
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(exportPayload.names, null, 1));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const setValue = (entry: NameEntry, value: string) => {
    setEdits((prev) => {
      const next = { ...prev };
      if (value === entry.ru) delete next[entry.key];
      else next[entry.key] = value;
      return next;
    });
  };

  const resetAll = () => {
    if (!resetArmed) {
      setResetArmed(true);
      return;
    }
    setEdits({});
    setResetArmed(false);
  };

  const filters: Array<{ id: FilterId; label: string; count: number }> = [
    { id: 'all', label: tr('Все', 'All'), count: ENTRIES.length },
    { id: 'operator', label: tr('Оперативники', 'Operators'), count: stats.names.operators },
    { id: 'npc', label: tr('NPC', 'NPCs'), count: stats.names.npcs },
    { id: 'variants', label: tr('Расхождения', 'Conflicts'), count: stats.names.withVariants },
    { id: 'latin', label: tr('Латиница', 'Latin'), count: stats.names.latinOnly },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#0b0b0b] text-[#e8e8e8]">
      <header className="shrink-0 border-b border-white/10 bg-[#060606]">
        <div className="mx-auto flex w-full max-w-6xl items-center gap-3 px-4 py-3">
          <button
            type="button"
            onClick={() => navigate('/translate')}
            className="flex h-8 w-8 shrink-0 items-center justify-center border border-white/10 text-white/50 hover:bg-white/10 hover:text-white"
            title={tr('Назад к переводам', 'Back to translations')}
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-[#f5b400]" />
              <h1 className="truncate text-[15px] font-semibold tracking-wide">
                {tr('Сверка имён', 'Name check')}
              </h1>
            </div>
            <p className="truncate text-[11px] text-white/35">
              {tr(
                'Китайское имя с транскрипцией, английское и русское — по одному на строку',
                'Chinese name with transcription, English and Russian — one per row'
              )}
            </p>
          </div>
          <span className="hidden shrink-0 font-mono text-[10px] uppercase tracking-wider text-white/30 sm:block">
            {DATA.generatedAt.slice(0, 10)}
          </span>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto site-scrollbar">
        <div className="mx-auto w-full max-w-6xl px-4 pb-16 pt-3">
          <button
            type="button"
            onClick={() => setShowCoverage((value) => !value)}
            className="mb-2 flex w-full items-center gap-2 text-left text-[10px] uppercase tracking-wider text-white/40 hover:text-white/70"
          >
            <span className="text-[#f5b400]">{showCoverage ? '−' : '+'}</span>
            {tr('Что переведено на сайте', 'What is translated on the site')}
          </button>

          {showCoverage && (
            <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              <StatCard
                title={tr('Имена', 'Names')}
                value={`${stats.names.total}`}
                note={tr(
                  `${stats.names.withVariants} с расхождениями`,
                  `${stats.names.withVariants} conflicts`
                )}
              />
              <StatCard
                title={tr('Сюжет, строки', 'Story lines')}
                value={`${stats.story.linesPercent}%`}
                done={stats.story.linesTranslated}
                total={stats.story.lines}
                note={tr(
                  `${stats.story.linesEmpty} пустых из ${stats.story.lines}`,
                  `${stats.story.linesEmpty} empty of ${stats.story.lines}`
                )}
              />
              <StatCard
                title={tr('Досье', 'Dossiers')}
                value={
                  stats.dossiers.total
                    ? `${stats.dossiers.translated} / ${stats.dossiers.total}`
                    : `${stats.dossiers.translated}`
                }
                done={stats.dossiers.translated}
                total={stats.dossiers.total}
                note={
                  stats.dossiers.missing?.length
                    ? tr(
                        `нет: ${stats.dossiers.missing.map((id) => id.replace(/^char_\d+_/, '')).join(', ')}`,
                        `missing: ${stats.dossiers.missing.length}`
                      )
                    : undefined
                }
              />
              <StatCard
                title={tr('Реплики', 'Voices')}
                value={
                  stats.voices.chars
                    ? `${stats.voices.files} / ${stats.voices.chars}`
                    : `${stats.voices.files}`
                }
                done={stats.voices.files}
                total={stats.voices.chars}
                note={tr(
                  `${stats.voices.rows} строк, ${stats.voices.rowsEmpty} пустых`,
                  `${stats.voices.rows} lines, ${stats.voices.rowsEmpty} empty`
                )}
              />
              <StatCard
                title={tr('Образы', 'Outfits')}
                value={
                  stats.skins.total
                    ? `${stats.skins.translated} / ${stats.skins.total}`
                    : `${stats.skins.translated}`
                }
                done={stats.skins.translated}
                total={stats.skins.total}
                note={tr('описания одежды', 'outfit descriptions')}
              />
              <StatCard
                title={tr('Названия глав', 'Chapter titles')}
                value={
                  stats.titles ? `${stats.titles.translated} / ${stats.titles.total}` : '—'
                }
                done={stats.titles?.translated}
                total={stats.titles?.total}
                note={
                  stats.gallery
                    ? tr(
                        `CG-подписи: ${stats.gallery.translated} / ${stats.gallery.total}`,
                        `CG captions: ${stats.gallery.translated} / ${stats.gallery.total}`
                      )
                    : undefined
                }
              />
            </div>
          )}

          <div className="sticky top-0 z-10 -mx-4 border-y border-white/10 bg-[#0b0b0b]/95 px-4 py-2 backdrop-blur">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex h-8 min-w-[220px] flex-1 items-center gap-2 border border-white/10 bg-white/[0.03] px-2">
                <Search className="h-3.5 w-3.5 shrink-0 text-white/35" />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={tr(
                    'Поиск: 凯尔希, kǎi ěr xī, Kal\'tsit, Кальцит…',
                    'Search: 凯尔希, kǎi ěr xī, Kal\'tsit, Кальцит…'
                  )}
                  className="h-full w-full bg-transparent text-[12px] text-white outline-none placeholder:text-white/25"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="shrink-0 text-white/40 hover:text-white"
                    title={tr('Очистить', 'Clear')}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {filters.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setFilter(item.id)}
                    className={`h-8 border px-2.5 text-[11px] uppercase tracking-wider ${
                      filter === item.id
                        ? 'border-[#f5b400]/60 bg-[#f5b400]/10 text-[#f5b400]'
                        : 'border-white/10 text-white/45 hover:border-white/25 hover:text-white/80'
                    }`}
                  >
                    {item.label}
                    <span className="ml-1.5 font-mono text-[10px] text-white/30">{item.count}</span>
                  </button>
                ))}
              </div>

              <div className="ml-auto flex items-center gap-1">
                <span className="mr-1 hidden font-mono text-[10px] uppercase tracking-wider text-white/35 sm:block">
                  {tr(`найдено ${filtered.length}`, `${filtered.length} found`)}
                </span>
                <button
                  type="button"
                  onClick={download}
                  className="flex h-8 items-center gap-1.5 border border-white/10 px-2.5 text-[11px] uppercase tracking-wider text-white/60 hover:border-white/25 hover:text-white"
                  title={tr('Скачать JSON с правками', 'Download JSON with edits')}
                >
                  <Download className="h-3.5 w-3.5" />
                  JSON
                </button>
                <button
                  type="button"
                  onClick={() => void copy()}
                  className="flex h-8 items-center gap-1.5 border border-white/10 px-2.5 text-[11px] uppercase tracking-wider text-white/60 hover:border-white/25 hover:text-white"
                  title={tr('Скопировать правки', 'Copy edits')}
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-[#f5b400]" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? tr('Есть', 'Copied') : tr('Копировать', 'Copy')}
                </button>
                <button
                  type="button"
                  onClick={resetAll}
                  disabled={!changedEntries.length}
                  className={`flex h-8 items-center gap-1.5 border px-2.5 text-[11px] uppercase tracking-wider ${
                    resetArmed
                      ? 'border-[#f5b400]/60 bg-[#f5b400]/10 text-[#f5b400]'
                      : 'border-white/10 text-white/60 hover:border-white/25 hover:text-white disabled:cursor-default disabled:opacity-30'
                  }`}
                  title={tr('Сбросить правки', 'Reset edits')}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {resetArmed ? tr('Точно?', 'Sure?') : tr('Сброс', 'Reset')}
                </button>
              </div>
            </div>

            {changedEntries.length > 0 && (
              <div className="mt-1.5 text-[10px] text-[#f5b400]/80">
                {tr(
                  `Изменено ${changedEntries.length}. Выгрузка содержит только правки.`,
                  `${changedEntries.length} edited. Export contains edits only.`
                )}
              </div>
            )}
          </div>

          {shown.length === 0 ? (
            <div className="py-16 text-center text-[12px] text-white/35">
              {tr('Ничего не найдено', 'Nothing found')}
            </div>
          ) : (
            <ul className="divide-y divide-white/[0.06]">
              {shown.map((entry) => {
                const value = valueOf(entry);
                const dirty = value !== entry.ru;
                return (
                  <li key={entry.key} className="py-2.5">
                    <div className="grid grid-cols-1 gap-2 md:grid-cols-[minmax(0,1.05fr)_minmax(0,0.85fr)_minmax(0,1.25fr)] md:items-start md:gap-4">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <span className="text-[16px] leading-tight text-[#e8e8e8]">{entry.zh}</span>
                          <span className="font-mono text-[11px] text-white/35">{entry.pinyin}</span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-white/30">
                          {entry.id && <span className="font-mono">{entry.id}</span>}
                          {entry.count > 0 && (
                            <span className="font-mono">×{entry.count}</span>
                          )}
                          {entry.flags.includes('variants') && (
                            <span className="flex items-center gap-1 text-[#f5b400]">
                              <AlertTriangle className="h-3 w-3" />
                              {tr('расхождения', 'conflicts')}
                            </span>
                          )}
                          {entry.flags.includes('latin') && (
                            <span className="text-white/35">{tr('латиница', 'latin')}</span>
                          )}
                        </div>
                      </div>

                      <div className="min-w-0">
                        <div className="text-[13px] leading-snug text-white/70">
                          {entry.en || <span className="text-white/25">—</span>}
                        </div>
                        <div className="mt-0.5 text-[10px] uppercase tracking-wider text-white/25">
                          {entry.kind === 'operator'
                            ? tr('оперативник', 'operator')
                            : tr('NPC / подпись', 'NPC / label')}
                        </div>
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <input
                            value={value}
                            onChange={(event) => setValue(entry, event.target.value)}
                            aria-label={`${tr('Русское имя', 'Russian name')} — ${entry.zh}`}
                            className={`h-8 w-full border bg-white/[0.03] px-2 text-[13px] text-[#e8e8e8] outline-none ${
                              dirty
                                ? 'border-[#f5b400]/60'
                                : 'border-white/10 focus:border-white/30'
                            }`}
                            spellCheck={false}
                          />
                          {dirty && (
                            <button
                              type="button"
                              onClick={() => setValue(entry, entry.ru)}
                              className="flex h-8 w-8 shrink-0 items-center justify-center border border-white/10 text-white/40 hover:text-white"
                              title={tr('Вернуть канон', 'Revert')}
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <span className="shrink-0 font-mono text-[9px] uppercase tracking-wider text-white/25">
                            {dirty ? tr('правка', 'edited') : SOURCE_LABEL[entry.ruSource]}
                          </span>
                        </div>

                        {entry.variants.filter((variant) => variant.ru !== value).length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {entry.variants
                              .filter((variant) => variant.ru !== value)
                              .slice(0, 6)
                              .map((variant) => (
                                <button
                                  key={variant.ru}
                                  type="button"
                                  onClick={() => setValue(entry, variant.ru)}
                                  className="border border-white/10 px-1.5 py-0.5 text-[10px] text-white/45 hover:border-[#f5b400]/50 hover:text-[#f5b400]"
                                  title={tr('Подставить этот вариант', 'Use this variant')}
                                >
                                  {variant.ru}
                                  <span className="ml-1 font-mono text-white/25">×{variant.count}</span>
                                </button>
                              ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {filtered.length > shown.length && (
            <div className="mt-4 flex justify-center">
              <button
                type="button"
                onClick={() => setVisible((value) => value + PAGE_STEP)}
                className="h-9 border border-white/10 px-4 text-[11px] uppercase tracking-wider text-white/50 hover:border-white/25 hover:text-white"
              >
                {tr(`Показать ещё ${Math.min(PAGE_STEP, filtered.length - shown.length)}`, 'Show more')}
              </button>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
