#!/usr/bin/env node
/**
 * Собирает карту «операция → её сюжетные сцены».
 *
 * В игре у операции бывает сцена до боя (`_beg`) и/или после боя (`_end`);
 * у стори-онли узлов (интерлюдий) — одна сцена без суффикса. Карта нужна,
 * чтобы на панели главы показывать только операции со сценой и открывать
 * читалку именно на нужной сцене.
 *
 * Источники (никаких догадок по имени файла сцены — имя файла часто не
 * совпадает с `stageId` или кодом операции: `level_act9d0_03_end` играет
 * после `DM-5`, а у `TW-S-1` стейдж `act11d0_s01`, а файл
 * `level_act11d0_sub-1-1_end`):
 *
 *   1. `story_review_table.json` (CN + EN) — официальная таблица «Терминала»
 *      (情报处理室): для каждой главы/события явно указаны `storyCode`,
 *      `avgTag` (`行动前` / `行动后` / `幕间` или англ. эквивалент) и точный
 *      путь `storyTxt`. Это первичный источник для `<chapter>|<code>`.
 *   2. `story_table.json` — триггеры `BEFORE_BATTLE` / `AFTER_BATTLE` с
 *      `trigger.key` = `stageId` стейджа из `stage_table.json` — дополняют
 *      сцены, которых нет в обзоре историй.
 *   3. `public/data/archive/story/index.json` — `startStoryTxt` глав как
 *      фолбэк для `ENTRY`.
 *
 * Результат — `public/data/archive/story/operations.json`, который карта
 * подгружает лениво при открытии главы.
 *
 * Запуск: npm run sync:story-operations
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const outFile = path.join(
  projectRoot,
  'public/data/archive/story/operations.json'
);

const GAMEDATA =
  'https://raw.githubusercontent.com/ArknightsAssets/ArknightsGamedata/master';
const cacheDir = path.join(os.tmpdir(), 'zoot-gamedata');

async function fetchText(url, cache) {
  const file = path.join(cacheDir, cache);
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const text = await response.text();
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(file, text);
  return text;
}

const load = async (branch, name) =>
  JSON.parse(
    await fetchText(
      `${GAMEDATA}/${branch}/gamedata/excel/${name}`,
      `${name.replace(/\.json$/, '')}_${branch}.json`
    )
  );

/** Фаза из `avgTag` таблицы обзора историй (CN или EN). */
function phaseOfTag(avgTag) {
  if (avgTag === '行动前' || avgTag === 'Before Operation') return 'beg';
  if (avgTag === '行动后' || avgTag === 'After Operation') return 'end';
  return 'interlude';
}

/** Код обзора историй: у мини-интерлюдий `storyCode` пустой или `Interlude`. */
function codeOfReviewNode(storyCodeCn, storyCodeEn, storyTxt) {
  for (const candidate of [storyCodeCn, storyCodeEn]) {
    const code = String(candidate ?? '').trim();
    if (code && code.toLowerCase() !== 'interlude') return code;
  }
  const file = storyTxt.split('/').pop() ?? '';
  const match = file.match(/^level_[a-z0-9]+_st(\d+)$/i);
  if (match) return `ST-${Number(match[1])}`;
  return null;
}

/** Слияние CN и EN записей одной главы по пути `storyTxt`. */
function mergeReviewNodes(cnEntry, enEntry) {
  const byTxt = new Map();
  for (const node of cnEntry?.infoUnlockDatas ?? []) {
    if (node?.storyTxt) {
      byTxt.set(node.storyTxt, {
        storyTxt: node.storyTxt,
        codeCn: node.storyCode,
        codeEn: node.storyCode,
        avgTag: node.avgTag,
        canShow: node.storyCanShow,
        canEnter: node.storyCanEnter,
        sort: node.storySort ?? 0,
      });
    }
  }
  for (const node of enEntry?.infoUnlockDatas ?? []) {
    if (!node?.storyTxt) continue;
    const existing = byTxt.get(node.storyTxt);
    if (existing) {
      existing.codeEn = node.storyCode;
      // Если CN-тег пуст (бывает у CN-only событий), берём английский.
      if (!existing.avgTag) existing.avgTag = node.avgTag;
    } else {
      byTxt.set(node.storyTxt, {
        storyTxt: node.storyTxt,
        codeCn: node.storyCode,
        codeEn: node.storyCode,
        avgTag: node.avgTag,
        canShow: node.storyCanShow,
        canEnter: node.storyCanEnter,
        sort: node.storySort ?? 0,
      });
    }
  }
  return [...byTxt.values()].sort((a, b) => a.sort - b.sort);
}

/**
 * Глава триггерной сцены (`chapter` = `selectedSet.group` на сайте).
 * Берётся из папки пути сцены, а не из стема имени файла.
 */
function chapterOfStoryPath(storyPath) {
  const parts = storyPath.split('/');
  const head = (parts[0] ?? '').toLowerCase();
  if (head === 'activities' && parts[1]) return parts[1].toLowerCase();
  if (head === 'obt' && (parts[1] ?? '').toLowerCase() === 'main') {
    const file = parts[parts.length - 1] ?? '';
    const match = file.match(/^level_(?:main|st|spst)_(\d+)/i);
    if (match) return `main_${Number(match[1])}`;
  }
  return null;
}

/** Строит `<chapter>|<code>` из официального обзора историй. */
function buildFromStoryReview(reviewCn, reviewEn) {
  const chapterOperations = new Map();
  const groupIds = new Set([
    ...Object.keys(reviewCn ?? {}),
    ...Object.keys(reviewEn ?? {}),
  ]);

  for (const group of groupIds) {
    // `story_*` — личные дела операторов, а не вкладки событий/глав.
    if (group.startsWith('story_')) continue;
    for (const node of mergeReviewNodes(reviewCn?.[group], reviewEn?.[group])) {
      if (node.canEnter !== 1 && node.canShow !== 1) continue;
      const code = codeOfReviewNode(node.codeCn, node.codeEn, node.storyTxt);
      if (!code) continue; // прологи `obt/guide/...` отдаются через prologueStories
      const phase = phaseOfTag(node.avgTag);
      const key = `${group}|${code}`;
      const entry = chapterOperations.get(key) ?? { beg: null, end: null };
      if (phase === 'beg') {
        if (!entry.beg) entry.beg = node.storyTxt;
      } else if (phase === 'end') {
        if (!entry.end) entry.end = node.storyTxt;
      } else if (!entry.beg) {
        // Интерлюдия — одиночная сцена, кладём в `beg` (её открывает плитка
        // с тегом Interlude и любой URL без `/end`). Не затираем настоящую
        // сцену «до боя», если у того же кода есть и бой, и вставка.
        entry.beg = node.storyTxt;
      }
      chapterOperations.set(key, entry);
    }
  }

  return chapterOperations;
}

/** Дополняет карту сценами из боевых триггеров `story_table` по `stageId`. */
function fillFromStoryTriggers(stageTable, storyTable, chapterOperations) {
  const stageById = new Map();
  for (const [key, stage] of Object.entries(stageTable.stages ?? {})) {
    const id = String(stage?.stageId || key || '');
    // `#f#` и прочие варианты сложности — дубли базового стейджа.
    if (!id || id.includes('#') || !stage?.code) continue;
    const lower = id.toLowerCase();
    if (!stageById.has(lower)) stageById.set(lower, stage);
  }

  for (const [storyPath, entry] of Object.entries(storyTable ?? {})) {
    const trigger = entry?.trigger;
    if (!trigger || trigger.useRegex) continue;
    const type = trigger.type;
    if (type !== 'BEFORE_BATTLE' && type !== 'AFTER_BATTLE') continue;
    const stage = stageById.get(String(trigger.key ?? '').toLowerCase());
    if (!stage?.code) continue;

    const chapter = chapterOfStoryPath(storyPath);
    if (!chapter) continue;
    const code = String(stage.code);
    const phase = type === 'BEFORE_BATTLE' ? 'beg' : 'end';
    const key = `${chapter}|${code}`;
    const scenes = chapterOperations.get(key) ?? { beg: null, end: null };
    if (!scenes[phase]) scenes[phase] = storyPath;
    chapterOperations.set(key, scenes);
  }
}

async function main() {
  const [stageTable, storyTable, reviewCn, reviewEn] = await Promise.all([
    load('cn', 'stage_table.json'),
    load('cn', 'story_table.json'),
    load('cn', 'story_review_table.json'),
    load('en', 'story_review_table.json'),
  ]);

  const chapterMap = buildFromStoryReview(reviewCn, reviewEn);
  fillFromStoryTriggers(stageTable, storyTable, chapterMap);

  // Одна и та же сцена в `beg` и `end` (например, интерлюдия с триггером
  // AFTER_BATTLE): не показываем переключатель «до боя / после боя» на один
  // и тот же файл. Маршрут `/end` сам откатывается на `beg`.
  const chapterOperations = {};
  for (const [key, scenes] of [...chapterMap.entries()].sort((a, b) =>
    a[0].localeCompare(b[0])
  )) {
    const beg = scenes.beg ?? null;
    const end = scenes.end && scenes.end !== beg ? scenes.end : null;
    if (!beg && !end) continue;
    chapterOperations[key] = { beg, end };
  }

  // ENTRY — входная сцена события, если её не дала таблица обзора историй.
  const indexFile = path.join(
    projectRoot,
    'public/data/archive/story/index.json'
  );
  if (fs.existsSync(indexFile)) {
    const storyIndex = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
    for (const category of storyIndex.categories ?? []) {
      for (const chapter of category.chapters ?? []) {
        if (!chapter?.id || !chapter?.startStoryTxt) continue;
        const key = `${chapter.id}|ENTRY`;
        if (chapterOperations[key]) continue;
        chapterOperations[key] = { beg: chapter.startStoryTxt, end: null };
      }
    }
  }

  // Глобальный индекс по коду — только для кодов, уникальных для одной
  // главы (или с одинаковыми сценами во всех главах). Иначе прямая ссылка
  // с чужой главой (`/story/event/<другой>/ST-1`) открыла бы чужую сцену.
  const byCode = new Map();
  for (const [key, scenes] of Object.entries(chapterOperations)) {
    const sep = key.indexOf('|');
    const chapter = key.slice(0, sep);
    const code = key.slice(sep + 1);
    if (code === 'ENTRY') continue;
    const list = byCode.get(code) ?? [];
    list.push({ chapter, scenes });
    byCode.set(code, list);
  }

  const operations = {};
  for (const [code, items] of byCode) {
    const beg = items.find((item) => item.scenes.beg)?.scenes.beg ?? null;
    const end = items.find((item) => item.scenes.end)?.scenes.end ?? null;
    const allSame = items.every(
      (item) =>
        (item.scenes.beg ?? null) === (items[0].scenes.beg ?? null) &&
        (item.scenes.end ?? null) === (items[0].scenes.end ?? null)
    );
    if (items.length > 1 && !allSame) continue;
    operations[code] = { beg, end };
  }

  // Коды стейджей, у которых действительно нет ни одной сцены.
  const coded = new Set();
  for (const key of Object.keys(chapterOperations)) {
    coded.add(key.slice(key.indexOf('|') + 1));
  }
  for (const code of Object.keys(operations)) coded.add(code);

  const storyless = new Set();
  for (const stage of Object.values(stageTable.stages ?? {})) {
    const code = stage?.code ? String(stage.code) : '';
    if (code && !coded.has(code)) storyless.add(code);
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    operations,
    // Основная карта: `<chapter>|<code>` — коды событий и интерлюдий не
    // уникальны между главами, поэтому привязка всегда идёт с главой.
    chapterOperations,
    storyless: [...storyless].sort(),
  };

  fs.writeFileSync(outFile, `${JSON.stringify(payload)}\n`, 'utf8');

  const withBeg = Object.values(chapterOperations).filter((s) => s.beg).length;
  const withEnd = Object.values(chapterOperations).filter((s) => s.end).length;
  process.stdout.write(
    `✨ Сцен по главам: ${Object.keys(chapterOperations).length} (beg ${withBeg}, end ${withEnd}), уникальных кодов в глобальном индексе: ${Object.keys(operations).length}, без сцен: ${storyless.size} → ${path.relative(
      projectRoot,
      outFile
    )}\n`
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
