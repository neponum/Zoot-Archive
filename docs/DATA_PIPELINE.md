# 📊 rhodes.monster — Data Pipeline & Localization Standards

This document describes the data pipeline, database schemas, validation workflows, and localization standards used in **rhodes.monster**.

---

## 1. Data Ecosystem Overview

rhodes.monster operates on authoritative game data synchronized from open-source repositories and the official Torappu PRTS Wiki:

```
┌────────────────────────────────────────────────────────────────────────┐
│                        UPSTREAM DATA SOURCES                           │
├────────────────────────────────┬───────────────────────────────────────┤
│ Source Repository / Wiki       │ Data Assets Provided                  │
├────────────────────────────────┼───────────────────────────────────────┤
│ Kengxxiao/ArknightsGameData    │ Raw Chinese story scripts (.txt),     │
│ (obt/main, obt/record, etc.)   │ character tables, voice line scripts  │
├────────────────────────────────┼───────────────────────────────────────┤
│ Kengxxiao/ArknightsGameData_...│ Global story scripts (EN, JP, KR)     │
│ YoStar (zh_CN, en_US, ja_JP)   │                                       │
├────────────────────────────────┼───────────────────────────────────────┤
│ Torappu PRTS Wiki              │ High-res CG illustrations, avatars,   │
│ (https://torappu.prts.wiki/)   │ portraits, operator cards, storyline  │
│                                │ icons, story backgrounds, BGM & SFX   │
├────────────────────────────────┼───────────────────────────────────────┤
│ Aceship/AN-EN-Tags             │ Recruitment tags & operator metadata  │
└────────────────────────────────┴───────────────────────────────────────┘
```

---

## 2. Core Local JSON Databases (`src/data/`)

### `operators_database.json` (Array, 454 items)
Flat descriptor records for every playable operator (13 scalar fields per record):
- `id`: Internal operator ID (e.g. `char_002_amiya`, `char_017_huang`, `char_308_swire`).
- `nameZh`: Official Chinese display name.
- `nameEn`: English codename (e.g. `Amiya`, `Blaze`, `Swire`).
- `rarity`: Operator star tier (integer 1 to 6).
- `profession`: Class (e.g. `WARRIOR`, `SNIPER`, `CASTER`, `MEDIC`, `SUPPORT`).
- `subProfessionId`: Archetype branch (e.g. `dreadnought`, `centurion`).
- `nationId`, `groupId`, `teamId`: faction/organization identifiers (may be empty strings).
- `position`: In-game deploy position code.
- `displayNumber`: Skin/collection number (e.g. `B003`, `RE41`).
- `drawName`, `infoName`: asset key names for the portrait/avatar.

> Note: lore records and voice lines are **not** stored in this file. Dossier
> title/text structure is fetched from the upstream `handbook_info_table.json` on
> demand, while curated Russian dossier texts live in the sibling `zoot-data`
> repository (`translation/ru_RU/dossiers/<operator_id>.json`) and are fetched
> at runtime by `src/services/operatorService.ts`; voice lines are fetched from
> `charword_table.json` on demand, and Russian voice overlays are read from
> `translation/ru_RU/voices/<operator_id>.csv` (`ruCsvOverlayService.ts`).

### `operator_names_map.json` (Object, 1249 keys)
High-speed lookup index built from `operators_database.json` and the Russian names from
`neponum/zoot-data` → `translation/ru_RU/operator_names.json` (`{ names: { char_id: "Имя" } }`).
Five lookup slots per operator: `id`, lowercased `id`, normalized id (`amiya` from
`char_002_amiya`), Chinese name, and alphanumeric-only English name. Additionally a small
hardcoded set of Russian aliases (`extraAliases` in `scripts/sync_operators.js`) is merged in.
- Used by search filters, dossier quick-links, and story dialogue speaker tags.
- The bundled map is only a fallback: `src/services/operatorNamesOverlay.ts` fetches
  `operator_names.json` before the first render (cached in localStorage, 800 ms timeout) and
  replaces `russianName` in every alias. Renaming an operator is therefore a translation edit
  in `zoot-data` and needs no change in this repository.

### `operator_birthdays.json` (Object, ~412 keys)
Компактный индекс дней рождения: `char_id` → `MM-DD` (например `"char_197_poca": "10-31"`).
Собирается из официального `handbook_info_table.json` (раздел `Basic Info` / `基础档案`,
поле `[Date of Birth]` / `【生日】`):
- `npm run sync:birthdays` — `scripts/build_birthdays.mjs`, скачивает CN/EN-таблицы с jsDelivr
  и перезаписывает файл; оперативники без раскрытой даты (`Undisclosed`, `未公开`, …) в индекс не попадают.
- Используется фильтром **BIRTHDAY TODAY** в сетке архива (`src/utils/operatorBirthdays.ts`):
  сравнение с локальной датой браузера, поэтому список сам обновляется после полуночи.

### `new_operators.json` (Array, 7 ids)
Список оперативников последних релизов (`char_*`), которые ещё не разошлись по
каталогу: питает кнопку-фильтр **NEW** и жёлтую плашку `NEW` на поляроидах
(`src/utils/newOperators.ts`). Список ведётся вручную — при добавлении новых
оперативников в `operators_database.json` допишите их id здесь.
`npm run validate:data` проверяет, что каждый id существует в каталоге.

### `tags_database.json` (Object, 28 keys)
Dictionary of story script AST tags consumed by the visual novel engine
(`HEADER`, `Dialog`, `Character`, `Background`, `ImageTween`, `CameraShake`,
`Decision`, `Predicate`, `CharacterCutin`, `blocker`, `cameraEffect`, …).
It is **not** the in-game recruitment tag set (that data comes from `Aceship/AN-EN-Tags`).

### `translations.json` (Object, 13 locales)
Core UI strings per locale. Only the six locales declared in `Language`
(`src/types.ts`) are reachable from the UI; the remaining blocks are reserved
and still contain untranslated English fallbacks.

### Russian dossier / voice overlays (in `zoot-data`)
Russian text is not bundled with the site. Official structure comes from the game
tables (`handbook_info_table.json`, `charword_table.json`), and Russian fields are
merged from the sibling `zoot-data` repository:
- `translation/ru_RU/dossiers/<operator_id>.json` — curated dossier sections
  (`{ index, titleEn, titleRu, textRu }`), loaded by `loadRussianDossier`.
- `translation/ru_RU/dossiers/<operator_id>.csv` — newer CSV overlay
  (`operator_id, section_index, title_en, text_en, title_ru, text_ru`).
- `translation/ru_RU/voices/<operator_id>.csv` — voice overlay
  (`id, title, original, translation`).

`ruCsvOverlayService.ts` prefers the CSV overlay when present and otherwise uses
the JSON file; if neither exists, the original game text is shown. Export
templates can be generated on the site at `/export`.

---

## 3. Maintenance Scripts & Validation Routines

Whenever data files in `src/data/` are updated, the following developer commands must be run:

### Data Validation (`npm run validate:data`)
Script: `scripts/validate_data.js` (path-independent — it resolves `src/data` from its own
location, so it can be run from any working directory).

Validates:
1. Existence and JSON syntax of the top-level data files (`operators_database.json`,
   `operator_names_map.json`, `new_operators.json`, `operator_birthdays.json`,
   `tags_database.json`, `translations.json`).
2. Root type of each file (array vs object).
3. Localization completeness of `ru_RU` and `en_US` in `translations.json`.
4. Record schema of `operators_database.json`: required non-empty string fields
   (`id`, `nameZh`, `nameEn`, `profession`, `drawName`, `infoName`), optional string fields,
   and `rarity` as an integer within 1..6.
5. Alignment between `operators_database.json` and `operator_names_map.json`
   (every operator must be reachable by at least one of its lookup aliases).

**Any** failure — missing file, corrupt JSON, schema violation, or name-map
mismatch — makes the script exit with a non-zero code and block the build.

### Operator Name Map Synchronization (`npm run sync:operators`)
Script: `scripts/sync_operators.js`
Rebuilds `src/data/operator_names_map.json` from `src/data/operators_database.json` and
`translation/ru_RU/operator_names.json` (`neponum/zoot-data`).
- Name lookup order: local sibling `../ZOOT-DATA/.../operator_names.json` → jsDelivr →
  raw.githubusercontent → names already in `operator_names_map.json` (offline fallback).
- Extracts all lookup aliases and the hardcoded Russian aliases.
- Adds normalized lowercase keys for instant $O(1)$ search lookups.
- Overwrites the file in a single write (no `--dry-run`/diff mode), so review the diff
  before committing. Needs syncing only when the bundled fallback should catch up with
  zoot-data — the live site reads the overlay directly.

### Birthday Index (`npm run sync:birthdays`)
Script: `scripts/build_birthdays.mjs`
Rebuilds `src/data/operator_birthdays.json` (`char_id` → `MM-DD`) from the CN/EN
`handbook_info_table.json` on jsDelivr. Run it after adding new operators so the
**BIRTHDAY TODAY** filter in the archive sees them.

### Operator Dossiers: Runtime Download + Browser Cache
Service: `src/services/operatorArchiveService.ts`.

Dossiers are **not** stored in the repository. When a user opens an operator, the service
fetches the official tables for the selected language directly from jsDelivr and extracts the
single operator on the client:

| Table | Purpose |
| :--- | :--- |
| `gamedata/excel/handbook_info_table.json` | Basic info, physical exam, profile, archive files |
| `gamedata/excel/charword_table.json` | Voice lines, transcripts, voice actors (`voiceLangDict`) |
| `gamedata/excel/skin_table.json` | Outfits, illustrators, palettes |

- CDN: `https://cdn.jsdelivr.net/gh/ArknightsAssets/ArknightsGamedata@master/<branch>/gamedata/excel/`
  with `<branch>` = `en` · `cn` · `jp` · `kr`.
- Download happens **only on demand**, per language (~2,8–3,1 MB compressed for all three tables).
- Tables are cached in the browser Cache Storage (`zoot-dossier-tables-v1`) for 7 days; after
  that the next open revalidates them, so monthly game updates arrive without a redeploy.
- Dossier languages: RU (community overlay from `neponum/zoot-data`), EN, 中文 (CN tables),
  日本語 (JP) and 한국어 (KR); labels for basic/exam sections are mapped per language.
- Vercel never serves dossier payloads, so the Hobby bandwidth budget is unaffected.

The catalog (`src/data/operators_database.json`) is curated and stays in the repository:
adding new playable operators (RU name, class, camp) is a manual editorial step.

### Story & Terminal Datasets
`scripts/build_story_data.mjs`, `scripts/build_terminal_data.mjs`; rebuilt with `npm run sync:all`.
`.github/workflows/sync-game-data.yml` runs on the 2nd of each month (and via `workflow_dispatch`):
it rebuilds both datasets, runs `validate:data` + `lint`, and commits `public/data`, so Vercel
redeploys automatically.

### Story Map (`src/data/storymapData.ts`)
The storyline map (lines, chapter sets, operation lists) is a static dataset. Two things keep it
current:

- `npm run sync:storymap-desc` (`scripts/fill_storymap_descriptions.mjs`) fills empty chapter and
  episode descriptions from the EN game tables: operation briefings from `stage_table.json`
  (matched by stage `code`), scene summaries from `story/[uc]info/*` for interludes and story-only
  nodes, and chapter synopses from `public/data/archive/story/index.json`. It only touches empty
  `desc` fields, so it is safe to re-run; it is also part of `sync:all`.
- The map merges `public/data/archive/story/index.json` at runtime: any chapter that exists in the
  archive but is missing from the static set is appended to the end of its storyline and opens the
  reader at its `startStoryTxt`. New stories therefore show up without editing `storymapData.ts`.
- CN-only chapters are included as soon as they exist in the CN `story_review_table`, even before the
  EN tables catch up: `build_story_data.mjs` falls back to the CN entry (and CN `[uc]info` synopses)
  when the EN chapter is missing. The new event id still has to be listed in the matching Story Line
  `events` array (its Chinese name). Each chapter also carries `year` (Year-1 = 2019), which drives
  the grid mode grouping; e.g. CN `act55side` («时间啊，向前！») lands in Year-8.
- CN-only chapters take their artwork from `torappu.prts.wiki/assets/mixstory`: the builder keeps a
  small map `CN_ART_SLUGS` (`act55side → time_set_forth`) and builds `logoUrl = title_<slug>.png`,
  `imageSrc = kv_<slug>.png`. If a chapter has no slug yet, it falls back to the PRTS API
  (`文件:图标 <CN name>.png`) and then to the generic banner.
- The same chapter gets a list of operations built from the CN `stage_table.json` + the review scenes:
  each scene maps to a stage by its file name, so the chapter page shows the usual operation grid
  (`Interlude` / `Before Operation` / `After Operation`) instead of a single "read" button. Clicking
  an operation opens that exact scene (`beg` for before-battle, `end` for after-battle) via
  `operations.json`.

### Operation Scenes (`public/data/archive/story/operations.json`)
`npm run sync:story-operations` (`scripts/build_story_operations.mjs`, part of `sync:all`) maps an
operation code to its story scenes, so the chapter panel only lists operations that actually have
story and opens the right scene.

- Primary source is `story_review_table.json` (CN + EN): for every chapter/event group it gives
  the official `storyCode`, `avgTag` (`行动前` / `行动后` / `幕间`, or `Before Operation` /
  `After Operation` / `Interlude`) and exact `storyTxt`. That is the mapping the game's Terminal
  uses and the one `STORYMAP_DATA` codes/tags were built from — never guess a code from the scene
  file name (`TW-S-1` is `act11d0_s01` in `level_act11d0_sub-1-1_end`, `DM-5` after-battle is
  `level_act9d0_03_end`, `16-3` is `level_main_16-03_beg`, `DV-S-1` is `level/act19side_sub-1-1`).
- Missing pieces are filled from `story_table.json` triggers `BEFORE_BATTLE` / `AFTER_BATTLE`
  via `trigger.key` → `stageId` in `stage_table.json` → `code` (not by file stem), with the
  chapter taken from `activities/<act>/…` or `obt/main/level_*_<N>-…`.
- Each entry is `{ beg, end }`: `beg` is the pre-battle scene (or the single scene of an
  interlude), `end` the post-battle one; either may be `null`. If both point to the same file,
  `end` is `null` so the reader does not offer a duplicate scene toggle. Episodes that only
  have an after-battle scene (`TW-S-1`, `TW-S-2`) keep `beg: null` and open `end`.
- Interlude codes that repeat across chapters or are blank in CN (`ST-1`…`ST-7` mini-events,
  `SN-ST-1`…`SN-ST-12`, `ENTRY`) live in `chapterOperations` under `<chapter>|<code>`.
  The flat `operations` map only includes codes whose scenes are identical across all chapters
  (or unique to one chapter), so a shared code never resolves to another event's cutscene.
- The app resolves a tile through `services/story/operationScenes.ts`: `chapterOperations` first,
  then `operations`. A tile is shown **only** when a scene resolves — training (`TR-*`), supply
  (`S*-*`, `H*-*`) and storyless operations are hidden, so a click never lands on an empty reader.
- Operations with both scenes open a small chooser («До боя» / «После боя»), tagged episodes open
  their own fragment directly, and a direct link to a scene-less operation redirects back to the
  chapter page.

### Проверка обложек и галереи (`npm run check:story-assets`)
`scripts/check_story_assets.mjs` сверяет данные галереи с `torappu.prts.wiki`:
`/api/v1/story-resources?type=image` даёт список всех картинок сцен,
`/api/v1/story-resource-usages?type=image&id=…` — какие сценарии их используют.
Скрипт сообщает о битых `imageSrc`/`logoUrl`, об id, которых нет на PRTS, о
сценах, которые не используют привязанную картинку, и о картинках, не
встречающихся ни в одном сценарии. Ответы кэшируются в `os.tmpdir()`, поэтому
повторный прогон почти мгновенный; `--strict` возвращает код 1 при расхождениях.

### Chapter Gallery (`public/data/archive/story/gallery.json`)
`npm run sync:story-gallery` (`scripts/build_story_gallery.mjs`) builds the CG gallery opened from the
CHAPTER RECOLLECTION button (a separate full-screen page), and is part of `sync:all`.

- Source: `stage_table.json` → `cgGalleryGroups` (images per chapter `setId`), `cgGalleryDisplays`
  (caption, scene, image list) and `cgGalleryCgs` (multi-file composites). The CN table is the
  completeness source, EN only supplies display names.
- One display = one gallery cell (`cgList` may hold several animation frames; the first one is used).
  When `cgGalleryCgs[..].compositeList` exists, the cell is rendered as a seam of `HORIZONTAL` or
  `VERTICAL` pieces; the grid shows the first piece and the lightbox the whole seam.
- Artwork lives on `torappu.prts.wiki`: `assets/avg/images/` for `cgSource = IMAGE`,
  `assets/avg/background/` for `BACKGROUND` (note: `background`, not `backgrounds`), all lowercase.
- Thumbnails are resized on the fly by `wsrv.nl` (`w=480` in the grid, `w=1600` in the lightbox,
  `output=webp&q=72`); full PNGs are ~1 MB each, so the origin is never used directly in the UI.
- The JSON is fetched lazily the first time the page opens; the page is full-screen (header with
  back to the story map), shows the captions under the thumbnails and supports arrow-key paging,
  Esc to close and "Open scene →" into the reader.
- `npm run check:story-assets` verifies every gallery id against the PRTS story-resource index and
  checks that the scene attached to an entry actually uses that image.

### Translation Repository Layout (`neponum/zoot-data`)

Community translations live in a separate data repository and are fetched at runtime from
`https://raw.githubusercontent.com/neponum/zoot-data/main/translation/<lang>/story/main/main_<N>/<storyBaseName>_<translator>.csv`
for the main story, or
`https://raw.githubusercontent.com/neponum/zoot-data/main/translation/<lang>/story/<episode>/<storyBaseName>_<translator>.csv`
for events.

- The main storyline is split into episode folders `story/main/main_0` … `story/main/main_17`.
  Both regular scenes (`level_main_05-12_beg`) and story-only scenes (`level_st_05-01`) live in
  the folder of their episode; there is no separate `story/st` folder anymore.
- `<episode>` for events is the in-game episode/chapter ID (`a001`, `act47side`, `act15d5`,
  `act10mini`, `spst`, `ui`, `guide`). Operator records (密录,
  `obt/memory/story_<operator>_<set>_<part>`) map to `story/memory/`; those translations belong
  in `zoot-data`, not in this repository.
- `<translator>` is the profile nickname used in the registry; `neponum` is normalized to `nep0num`.
- Candidates are generated by `getTranslationCsvCandidates()` (`src/utils/translationPaths.ts`) and
  probed in order: episode subfolder (`story/main/main_5/`) → legacy flat episode folder
  (`story/main/`, `story/st/`) → pre-2026-11-19 layout → community file (no translator suffix).
  The flat fallbacks keep freshly bot-uploaded CSVs working.
- The exact scene author comes from `episodes.json` (`scenes` map); `storyTreeService` does not
  iterate over every translator. `episodes.json` keeps a single `main` key for all main-story
  chapters, so `level_st_*` and `level_main_*` are resolved through the same index.
- Consumers: `checkScriptExists()` / `fetchStoryScript()` (`src/services/story/storyTreeService.ts`)
  and the translator import flow (`src/components/TranslationInterface.tsx`).
- `npx tsx scripts/verify_translation_paths.ts <path-to-zoot-data>` asserts that every CSV in a
  local clone is still reachable by the loader (must report 0 missing).

---

## 4. Canonical Localization Glossary (`src/config/arknightsGlossary.ts`)

rhodes.monster enforces strict Russian nomenclature aligned with canonical community standards. Any translations or AI-assisted prompts must reference `ARKNIGHTS_CANONICAL_GLOSSARY`:

### Factions & Nations
- **Rhodes Island**: *Родос*
- **Ursus**: *Урсус*
- **Lungmen**: *Лунмэн*
- **Yan**: *Янь*
- **Victoria**: *Виктория*
- **Columbia**: *Колумбия*
- **Kazimierz**: *Казимеж*
- **Sami**: *Сами*
- **Sargon**: *Саргон*
- **Iberia**: *Иберия*
- **Laterano**: *Латерано*
- **Siracusa**: *Сиракуза*
- **Rim Billiton**: *Рим Биллитон*
- **Kjerag**: *Кьераг*
- **Higashi**: *Хигаси*
- **Minos**: *Минос*

### Key Lore Terminology
- **Originium**: *Ориджиниум*
- **Oripathy**: *Орипатия*
- **Infected**: *Инфицированные*
- **Catastrophe**: *Катастрофа*
- **Catastrophe Messenger**: *Вестник Катастроф*
- **Penguin Logistics**: *Пингвин Лоджистикс*
- **Arts**: *Искусство*
- **Caster**: *Кастер*
- **Reunion**: *Воссоединение*
- **Lungmen Guard Department (L.G.D.)**: *Департамент Гвардии Лунмэня*
- **Doctor**: *Доктор*
- **Amiya**: *Амия*
- **Kal'tsit**: *Кальцит*
- **Ch'en**: *Чэнь*
- **Blaze**: *Блэйз*
- **Swire**: *Свайр*
- **Hoshiguma**: *Хошигума*
- **Talulah**: *Талула*
- **Mephisto**: *Мефисто*
- **Faust**: *Фауст*
- **Frostnova**: *Фростновы / Фростнова*
- **Patriot**: *Патриот*

---

## 5. Adding New Operators or Story Data

To import a new operator into rhodes.monster:
1. Append the operator's record into `src/data/operators_database.json`.
2. Run `npm run sync:operators` to refresh `src/data/operator_names_map.json`.
3. Run `npm run validate:data` to confirm integrity.
4. Run `npm run lint` (`tsc --noEmit`) to verify type safety.


## 5.1 Typography rules applied across all Russian translations

Established by editorial decision and enforced by the sweep tools in the
`zoot-data` repository (`tools/apply_canon.py`, `tools/apply_yo.py`,
`tools/apply_names.py`, `tools/apply_infected.py`):

- **«ё»** is always written: *пришёл, ещё, счёт, мёртвый, чёрный, сестры*.
  The sweep only touches unambiguous forms — verb stems with endings
  `-ёт/-ёшь/-ём/-ёте` plus a closed noun list. *Все/всё*, *все-таки* and
  *мёртвые/мёртвый* style ambiguities are left for manual review.
- **Single em-dash**: `——`, `————` and longer runs collapse to `—`.
- **Infected** is *Инфицированные* in every case, both in labels and prose.
  Process words (*заражение, заразиться, заражается*) stay as they are, and
  *незаражённые* («not infected») is a different word and is left untouched.

### jsDelivr and `neponum/zoot-data`

jsDelivr refuses to serve files from packages over 50 MB. `neponum/zoot-data`
crossed that limit once `avgfx` grew to ~48 MB, so **new** files (banners of
recent chapters, for example) answer `403 Package size exceeded the configured
limit of 50 MB`; only entries already in the CDN cache still work.

Rules that follow from this:

- `src/lib/cdn.ts#preferGitHubRaw()` rewrites `fastly.jsdelivr.net/gh/neponum/zoot-data@…`
  to `raw.githubusercontent.com/…`; chapter covers and banners go through it.
- New data loaders prefer raw GitHub over jsDelivr for this repository
  (`storyFxAssets`, `character.json`, `ChapterSelector` banners). Other repos
  (Aceship, ArknightsGamedata) are small enough and keep using jsDelivr.
- Do not add new large assets to `zoot-data` expecting jsDelivr delivery.

## 5.2 Audio resolution via the host manifest

BGM tracks in Arknights story scripts are referenced by logical name
(`[PlayMusic(key="$babel_loop")]`), but the file lives in a release-tagged folder
that cannot be guessed: `$babel_loop` is `music/beta1_180603/m_dia_babel_loop.mp3`,
`$escape_loop` is `music/beta2_180603/m_dia_escape_loop.mp3`, `$ekg_loop` is not in
`music/` at all — it is `dialog/d_avg_ekg_loop.mp3`.

`torappu.prts.wiki` exposes its own asset manifest:

```
GET /api/v1/version                                  → [{ id, resVersion, … }]
GET /api/v1/manifest/{versionId}/search?q={name}     → [{ name, path, nodeType }]
```

`path` is the in-game path without extension, e.g.
`audio/sound_beta_2/music/beta1_180603/m_dia_babel_loop`. The served URL is
`assets/audio/<rest>.mp3` — i.e. strip the `sound_beta_2/` segment and add `.mp3`.

`src/services/story/audioManifest.ts` resolves a track as:
cache → manifest search (plain name, then `m_dia_`/`m_sys_`/`m_bat_`/`m_avg_`
variants) → folder probing as a last resort.

Measured over all 186 distinct tracks referenced by `cn/gamedata/story`:
**179 resolved (96%), 0 broken URLs**; the remaining 7 are absent from the host.
The manifest is maintained by the host owner, so no index has to be rebuilt here.
Negative answers are cached for a week only, so tracks added later are picked up.

Folder probing is deliberately sequential — the host rate-limits, and parallel
probes turn real 206s into false 404s.

## 5.3 Story text sources

Scripts are fetched per language from the GitHub mirrors (`getBaseUrl()` in
`storyTreeService.ts`). The host also serves the CN client's scripts directly:

```
GET https://torappu.prts.wiki/gamedata/latest/story/<path>.txt   → text/plain
```

That copy is **Chinese only**, so it is used as a fallback for `zh_CN` (and for
`ru_RU`, which is built on top of `zh_CN`) and never for `en_US`/`ja_JP`/`ko_KR`
— otherwise a failed GitHub request would silently cache Chinese text under an
English key. Both `fetchStoryScript()` and the background sync
(`storyTextSync.officialUrls()`) follow this rule.

## 5.4 Канал связи «Родоса» (`/terra/channel`) и PC-курсор

### 5.4.1 Почему контент канала не на torappu

Проверка свежей версии torappu (`version id 374`, клиент `2.8.01`, `resVersion 26-12-23-16-37-55-81331393`)
показала, что внутриигровая «соцсеть» операторов (`罗德岛动态频道` / Rhodes Island Communication Channel)
в клиенте интегрирована как веб-страница через WebBus:

- `gamedata/excel/gamedata_const.json` → `communicationChannelBusType = "communication_channel"`
  (рядом с `announceWebBusType = "ak_announcement"`, `gachaLogBusType = "ak_gacha_log"`).
- В excel-таблицах, AB-бандлах, `main_text.json` и `string_map.txt` нет текстов постов, аватаров канала,
  фотографий и эмодзи. В датамайне их нет — канал подгружает их со своего веб-бэкенда.

Поэтому тексты, состав публикаций и адреса изображений взяты с публичного зеркала игрового H5-канала —
страницы **«罗德岛动态频道» на Arknights BWIKI** (`wiki.biligame.com/arknights`), которая синхронизируется
с CN-каналом (16 постов на момент интеграции: авторы, `Pic.` / `Text.` / `Music.`, `正文`, `封面文字`,
`封面字号`, `组图`, официальные иконки лайка `未点赞`/`已点赞`, пузыри `全部`/`我的赞`/`筛选`, `封面标志` и 25 эмодзи).

### 5.4.2 Файлы, хранение и правовые ограничения

- `src/data/ridcFeed.json` + типизированная обёртка `src/data/ridcFeed.ts` — встроенный снимок
  метаданных, переводов и **URL** изображений/аудио для мгновенного старта и офлайн-фолбэка.
  Компонент — `src/components/CommunicationChannelPage.tsx` (стили — рядом в
  `CommunicationChannelPage.css`), маршрут `/terra/channel` (`/channel` и `/communication-channel` редиректят туда же).
  На `/terra` — хаб в стиле экрана терминала (`MonsterTextStage` в режиме хаба) с карточкой канала связи;
  карточка книги и сама книга (`TerraPage`) сюда не входят — `/terra/book` редиректит на `/terra`.
- **Автообновление постов** (`src/services/ridcFeedService.ts`): при открытии страницы браузер сам
  запрашивает `https://wiki.biligame.com/arknights/api.php?action=parse&page=罗德岛动态频道&prop=text&format=json&origin=*`
  (CORS `*`, запрос идёт напрямую из браузера мимо сервера Vercel — 0 вызовов функций и 0 трафика Vercel).
  Из HTML одной страницы `DOMParser` достаёт все посты (номер, тип, автора, аватар, обложку, галерею
  в исходном разрешении через снятие `/thumb/`, `textZh`, `封面文字`/`封面字号`/`封面文字颜色` и `data-src` mp3).
  Переводы и канонические имена авторов накладываются из `ridcFeed.json` по нормализованному `textZh`
  (сводится многоточие `...`/`……`) с запасным сопоставлением по `编号`+автору. Новые посты, которых нет
  в переводах, показываются сразу с китайским оригиналом и исходным именем автора — не ждут релиза;
  чтобы добавить перевод нового поста, достаточно внести запись в `ridcFeed.json` (`textZh` + `textRu`).
  Порядок колонок: известные ID держат `RIDC_FEED_COLUMNS`, новые ID выходят сверху (`buildRidcColumns`).
  Кэш результата — `localStorage` ключ `ridc:live-feed:v1` (TTL 5 минут); при открытии страницы —
  мгновенный показ снимка/кэша, затем фоновое обновление; при возврате на вкладку — перепроверка не чаще
  раза в 2 минуты. При ошибке сети, HTTP 567 от WAF или неполном ответе страница остаётся на кэше/снимке.
- **У себя изображения канала не храним** (`docs/LEGAL.md`): картинки подгружаются браузером через
  внешний конвертер `images.weserv.nl` (WebP заданной ширины) с автоматическим фолбэком на прямой URL
  `patchwiki.biligame.com` и `referrerPolicy="no-referrer"`. Префикс
  `https://patchwiki.biligame.com/images/arknights/` также добавлен в `ALLOWED_PREFIXES` прокси
  (`server/routes/proxy.ts`), но штатно трафик идёт мимо сервера Vercel.
- Перевод `textRu` сделан **только с ZH** (`textZh` сохранён). Имена авторов — канон
  `operator_names_map.json` / `glossary.json` (Мюльсис, Кложер, Африсса, Лето, Аланна, Таймслот,
  Ханиберри, Кирара, Миртл, Роуп, Поденко, Медик); типографика — `...`, тире `—`.
  Эмодзи в тексте заменяются официальными иконками канала (`❤️`, `🥰`, `😅` и т.д.).
- Музыкальный пост (`Music.`, №2 «午夜钟敲十三下» / Monster Siren Records, `塞壬唱片-MSR` в игре):
  внешне повторяет игру — на карточке обложка `3:2` с центральной серой кнопкой `▶`/`■`, названием и
  исполнителем; в окне поста — мятная панель `#e8f7f4` с круглым диском, кнопкой `▶`/`■` справа снизу,
  бирюзовым уголком слева снизу и белой полосой с эквалайзером справа. Аудио **потоком со стороннего CDN**
  `patchwiki.biligame.com` (`music.audioUrl` из параметра `音频` через `bikit-audio[data-src]`): одиночный
  `<audio>` на страницу, `preload="none"`, `referrerPolicy="no-referrer"`, без скачивания, без хостинга
  и без проксирования через Vercel (0 трафика на наш сервер). При закрытии окна звук останавливается.
  Для `Text.` обложка собирается поверх базового фона из `封面标志` и `封面文字` с `封面字号` и `封面文字颜色`.
- Лайки — только в `localStorage` под ключом `ridc:liked` (как на зеркале BWIKI). Аккаунтов и серверного
  счётчика лайков нет, поэтому выдуманные числа лайков не отображаются. Обновление `/privacy` — в
  `src/components/LegalPage.tsx`.

### 5.4.3 PC-курсор (`mouse/pc_mouse_mgr`)

Префаб `mouse/pc_mouse_mgr` в бандлах torappu найден и прочитан (`mouse_item`, режим `common` с
выключенным `glow`, `referenceResolution` 1280×720). Он собран из шести слоёв-спрайтов `hand_1..6`
(объекты `finger_5`, `finger_4`, `finger_3`, `finger_1`, `fingle_2`, `hand`) на `root` внутри `mouse_item`
(`m_LocalScale = 0.44`). Слои отрисованы по `m_AnchoredPosition` / `m_Pivot` / `m_SizeDelta` в порядке
иерархии; второй кадр повторяет конечные ключи анимации `mouse_click_in` (масштаб корня `≈0.9566`,
повороты `finger_1`/`finger_3`/`finger_4`/`finger_5`). Оба кадра вырезаны по общему union-bbox и
отцентрованы по одному хотспоту.

- Файлы: `public/assets/cursor/rhodes-cursor.png` и `public/assets/cursor/rhodes-cursor-click.png`
  (67×77 px — 80% от исходного рендера, с мягкой тенью для читаемости на белом фоне, общий хотспот
  `(10, 9)` — остриё стрелки).
- Подключение: `src/index.css` (блок `.rhodes-cursor` вне `@layer`, только при
  `@media (hover: hover) and (pointer: fine)`), класс на `<html>` ставится в `src/main.tsx`.
  Для текстовых полей и `contenteditable` сохраняется `cursor: text`.
  Отключение вручную: `localStorage.setItem('rhodes-cursor', 'off')` + перезагрузка.
