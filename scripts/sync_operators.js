import fs from 'fs';
import path from 'path';

/**
 * Пересобирает src/data/operator_names_map.json — справочник имён для интерфейса.
 *
 * Канонический источник русских имён теперь лежит в переводческом репозитории:
 *   neponum/zoot-data → translation/ru_RU/operator_names.json ({ names: { char_id: "Имя" } })
 *
 * Порядок поиска имён:
 *   1) локальный сосед ../ZOOT-DATA/translation/ru_RU/operator_names.json (разработка);
 *   2) jsDelivr → raw.githubusercontent (сборка без соседнего репозитория);
 *   3) имена из уже собранного operator_names_map.json (если сети нет).
 *
 * Сайт в рантайме тоже подтягивает operator_names.json (src/services/operatorNamesOverlay.ts),
 * так что переименование оперативника — правка только в zoot-data.
 *
 * Запуск: npm run sync:operators
 */

const ROOT = process.cwd();
const dbPath = path.resolve(ROOT, './src/data/operators_database.json');
const outputPath = path.resolve(ROOT, './src/data/operator_names_map.json');
const localNamesPath = path.resolve(
  ROOT,
  '../ZOOT-DATA/translation/ru_RU/operator_names.json'
);
const NAMES_URLS = [
  'https://fastly.jsdelivr.net/gh/neponum/zoot-data@main/translation/ru_RU/operator_names.json',
  'https://raw.githubusercontent.com/neponum/zoot-data/main/translation/ru_RU/operator_names.json',
];

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** Понимает и новый operator_names.json, и старый operator_names_map.json. */
function parseNames(data) {
  const names = {};
  if (!data || typeof data !== 'object') return names;

  if (data.names && typeof data.names === 'object') {
    for (const [id, value] of Object.entries(data.names)) {
      if (typeof value === 'string' && value.trim()) names[id] = value.trim();
    }
    return names;
  }

  for (const [key, value] of Object.entries(data)) {
    if (key.startsWith('char_') && value && typeof value === 'object' && value.russianName) {
      names[key] = String(value.russianName).trim();
    }
  }
  return names;
}

async function loadNames() {
  if (fs.existsSync(localNamesPath)) {
    return { names: parseNames(readJson(localNamesPath)), source: localNamesPath };
  }

  for (const url of NAMES_URLS) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) continue;
      const names = parseNames(await response.json());
      if (Object.keys(names).length) return { names, source: url };
    } catch {
      /* пробуем следующую ссылку */
    }
  }

  if (fs.existsSync(outputPath)) {
    return {
      names: parseNames(readJson(outputPath)),
      source: 'operator_names_map.json (фолбэк без сети)',
    };
  }
  return { names: {}, source: 'нет источника' };
}

async function main() {
  if (!fs.existsSync(dbPath)) {
    console.error(`❌ Database file not found at ${dbPath}`);
    process.exit(1);
  }

  const db = readJson(dbPath);
  const existing = fs.existsSync(outputPath) ? parseNames(readJson(outputPath)) : {};
  const { names, source } = await loadNames();
  console.log(`📛 Имена оперативников: ${source} (${Object.keys(names).length})`);

  const map = {};

  for (const op of db) {
    const id = op.id || '';
    const nameEn = op.nameEn || op.nameZh || id;
    const nameZh = op.nameZh || '';

    const cleanId = id
      .toLowerCase()
      .replace(/^char_/, '')
      .replace(/^\d+_/, '')
      .replace(/_[a-z0-9]+$/, '');

    const parts = id.split('_');
    const charNameKey = parts.length > 2 ? parts[2] : parts[1] || id;

    const ruName = names[id] || existing[id] || nameEn;

    const entry = {
      displayName: nameEn,
      englishName: nameEn,
      chineseName: nameZh,
      russianName: ruName,
    };

    if (id) map[id] = entry;
    if (id) map[id.toLowerCase()] = entry;
    if (cleanId) map[cleanId] = entry;
    if (charNameKey) map[charNameKey] = entry;
    const cleanEn = nameEn.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (cleanEn) map[cleanEn] = entry;
  }

  // Популярные русские алиасы для поиска.
  const extraAliases = [
    // Snegurochka aliases
    { key: 'снегурочка', targetId: 'char_1046_sbell2' },
    { key: 'снегурка', targetId: 'char_1046_sbell2' },
    { key: 'снежная охотница', targetId: 'char_4211_snhunt' },
    // Angelina alter aliases
    { key: 'анджелина альтер', targetId: 'char_1015_aglna2' },
    { key: 'ангелина альтер', targetId: 'char_1015_aglna2' },
    { key: 'анджелина', targetId: 'char_291_aglina' },
    // SilverAsh alter
    { key: 'сильвераш альтер', targetId: 'char_1045_svash2' },
    { key: 'сильвер альтер', targetId: 'char_1045_svash2' },
    // Zima alter
    { key: 'зима альтер', targetId: 'char_1051_headb2' },
    // Kal'tsit alter
    { key: 'кальцит альтер', targetId: 'char_1052_kalts2' },
    { key: 'кельси альтер', targetId: 'char_1052_kalts2' },
    // Ch'en alter 2
    { key: 'чэнь альтер', targetId: 'char_1050_chen3' },
    // Closure
    { key: 'кложер', targetId: 'char_4228_closur' },
    { key: 'керусил', targetId: 'char_4228_closur' },
    { key: 'косилка', targetId: 'char_4228_closur' },
    // Viy
    { key: 'вий', targetId: 'char_4226_veen' },
  ];

  for (const alias of extraAliases) {
    if (map[alias.targetId]) map[alias.key] = map[alias.targetId];
  }

  fs.writeFileSync(outputPath, JSON.stringify(map, null, 2), 'utf8');
  console.log(
    `✅ [SYNC SUCCESS] Updated ${outputPath} (${Object.keys(map).length} lookup keys derived from ${db.length} operators)`
  );
}

main().catch((error) => {
  console.error(`❌ [SYNC FAILED] ${error.message}`);
  process.exit(1);
});
