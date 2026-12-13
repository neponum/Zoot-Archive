#!/usr/bin/env python3
"""Собирает данные для страницы /names — сверка имён ZH → EN → RU.

Источники:
  * `src/data/operators_database.json` — список оперативников (ZH/EN);
  * `src/data/operator_names_map.json` — канон русских имён оперативников;
  * `../ZOOT-DATA/translation/ru_RU/glossary.json` — подписи NPC и реестр имён;
  * `../ZOOT-DATA/translation/ru_RU/story/**/*.csv` — подписи говорящих
    (`char-N`) и их русские варианты в сценах.

Запуск:
  python3 scripts/build_names_audit.py
  python3 scripts/build_names_audit.py --zoot-data ../ZOOT-DATA --game-dir /tmp/akgame

`--game-dir` опционален: если в нём лежат таблицы игры
(`handbook_info_table.json`, `skin_table.json`, `charword_table.json`),
в отчёт попадут ожидаемые количества — сколько досье, образов и реплик
всего в игре.
"""

from __future__ import annotations

import argparse
import collections
import csv
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

from pypinyin import Style, lazy_pinyin

ROOT = Path(__file__).resolve().parent.parent
STORY_GLOB = "translation/ru_RU/story/**/*.csv"

CYRILLIC_RE = re.compile(r"[А-Яа-яЁё]")
LATIN_RE = re.compile(r"[A-Za-z]")


def load_json(path: Path):
    with path.open(encoding="utf-8") as fh:
        return json.load(fh)


def clean(value: str) -> str:
    return " ".join((value or "").split())


def pinyin(text: str) -> str:
    if not text:
        return ""
    return " ".join(lazy_pinyin(text, style=Style.TONE))


def scan_story(zoot_data: Path):
    """Возвращает (чанки подписей, статистику по строкам сценариев)."""
    counts: collections.Counter[str] = collections.Counter()
    variants: dict[str, collections.Counter[str]] = collections.defaultdict(collections.Counter)
    files = lines = line_empty = labels_empty = 0

    for path in sorted(zoot_data.glob(STORY_GLOB)):
        files += 1
        with path.open(newline="", encoding="utf-8") as fh:
            for row in csv.DictReader(fh):
                row_id = clean(row.get("ID") or "")
                if not row_id or row_id.startswith("__"):
                    continue
                ru = clean(row.get("Translation") or "")
                if row_id.startswith("line-"):
                    lines += 1
                    if not ru:
                        line_empty += 1
                elif row_id.startswith("char-"):
                    zh = clean(row.get("Character") or "")
                    if not zh:
                        continue
                    counts[zh] += 1
                    if ru:
                        variants[zh][ru] += 1
                    else:
                        labels_empty += 1

    return {
        "counts": counts,
        "variants": variants,
        "stats": {
            "files": files,
            "lines": lines,
            "linesEmpty": line_empty,
            "labels": len(counts),
            "labelsEmpty": labels_empty,
            "labelsWithVariants": sum(1 for zh in counts if len(variants[zh]) > 1),
        },
    }


def build_entries(zoot_data: Path, story):
    database = load_json(ROOT / "src/data/operators_database.json")
    name_map = load_json(ROOT / "src/data/operator_names_map.json")
    glossary = load_json(zoot_data / "translation/ru_RU/glossary.json")

    npc_labels: dict[str, str] = glossary.get("names", {}).get("npc_labels", {}) or {}
    counts = story["counts"]
    variants = story["variants"]

    entries: list[dict] = []
    operator_zh: set[str] = set()

    for operator in database:
        char_id = operator.get("id") or ""
        zh = clean(operator.get("nameZh") or "")
        en = clean(operator.get("nameEn") or "")
        canonical = clean((name_map.get(char_id) or {}).get("russianName") or "")
        if zh:
            operator_zh.add(zh)
        story_variants = [
            {"ru": ru, "count": count}
            for ru, count in (variants.get(zh) or collections.Counter()).most_common()
        ]
        all_ru = {item["ru"] for item in story_variants}
        if canonical:
            all_ru.add(canonical)
        flags = []
        if len(all_ru) > 1:
            flags.append("variants")
        if not canonical:
            flags.append("no-ru")
        elif not CYRILLIC_RE.search(canonical) and LATIN_RE.search(canonical):
            flags.append("latin")
        entries.append(
            {
                "key": f"op:{char_id}",
                "kind": "operator",
                "id": char_id,
                "zh": zh,
                "pinyin": pinyin(zh),
                "en": en,
                "ru": canonical,
                "ruSource": "operator" if canonical else "none",
                "variants": story_variants,
                "count": counts.get(zh, 0),
                "flags": flags,
            }
        )

    # NPC: всё, что встречается в сценах подписью, но не является оперативником.
    # Берём реестр подписей, частые роли и все расхождения вариантов.
    selected: set[str] = set(npc_labels)
    for zh, count in counts.items():
        if zh in operator_zh:
            continue
        if len(variants.get(zh, {})) > 1 or (count >= 5 and variants.get(zh)):
            selected.add(zh)

    for zh in selected:
        if zh in operator_zh or not zh:
            continue
        canonical = clean(npc_labels.get(zh, ""))
        story_variants = [
            {"ru": ru, "count": count}
            for ru, count in (variants.get(zh) or collections.Counter()).most_common()
        ]
        if not canonical and story_variants:
            canonical = story_variants[0]["ru"]
        all_ru = {item["ru"] for item in story_variants}
        if canonical:
            all_ru.add(canonical)
        flags = []
        if len(all_ru) > 1:
            flags.append("variants")
        if not canonical:
            flags.append("no-ru")
        elif canonical == zh:
            flags.append("untranslated")
        elif not CYRILLIC_RE.search(canonical) and LATIN_RE.search(canonical):
            flags.append("latin")
        entries.append(
            {
                "key": f"npc:{zh}",
                "kind": "npc",
                "id": None,
                "zh": zh,
                "pinyin": pinyin(zh),
                "en": "",
                "ru": canonical,
                "ruSource": "glossary" if zh in npc_labels else ("story" if canonical else "none"),
                "variants": story_variants,
                "count": counts.get(zh, 0),
                "flags": flags,
            }
        )

    entries.sort(
        key=lambda item: (
            0 if item["kind"] == "operator" else 1,
            item["ru"].lower() or "\uffff",
            -item["count"],
        )
    )
    return entries


def coverage(zoot_data: Path, story, entries, game_dir: Path | None):
    ru_dir = zoot_data / "translation/ru_RU"
    dossiers = list((ru_dir / "dossiers").glob("*.json"))
    voices = list((ru_dir / "voices").glob("*.csv"))
    skins = load_json(ru_dir / "skins.json")

    story_stats = dict(story["stats"])
    story_stats["linesTranslated"] = story_stats["lines"] - story_stats["linesEmpty"]
    story_stats["linesPercent"] = round(
        (story_stats["linesTranslated"] / story_stats["lines"] * 100) if story_stats["lines"] else 0,
        1,
    )

    voice_rows = voice_empty = 0
    for path in voices:
        with path.open(newline="", encoding="utf-8") as fh:
            for row in csv.DictReader(fh):
                row_id = clean(row.get("id") or "")
                if not row_id or row_id.startswith("__"):
                    continue
                voice_rows += 1
                if not clean(row.get("translation") or ""):
                    voice_empty += 1

    result = {
        "names": {
            "total": len(entries),
            "operators": sum(1 for item in entries if item["kind"] == "operator"),
            "npcs": sum(1 for item in entries if item["kind"] == "npc"),
            "withVariants": sum(1 for item in entries if "variants" in item["flags"]),
            "withoutRu": sum(1 for item in entries if "no-ru" in item["flags"]),
            "latinOnly": sum(1 for item in entries if "latin" in item["flags"]),
        },
        "story": story_stats,
        "dossiers": {"translated": len(dossiers)},
        "voices": {"files": len(voices), "rows": voice_rows, "rowsEmpty": voice_empty},
        "skins": {"translated": len(skins)},
    }

    index_file = ROOT / "public/data/archive/story/index.json"
    if index_file.exists():
        index = load_json(index_file)
        chapters = sum(len(category.get("chapters", [])) for category in index.get("categories", []))
        titles = load_json(ROOT / "src/data/storyTitlesRu.json")
        result["titles"] = {
            "translated": len(titles.get("chapters", {}) or {}),
            "total": chapters,
        }
        gallery_file = ROOT / "public/data/archive/story/gallery.json"
        if gallery_file.exists():
            gallery = load_json(gallery_file)
            captions = sum(len(items) for items in (gallery.get("sets") or {}).values())
            result["gallery"] = {"translated": 0, "total": captions}

    if game_dir:
        handbook_file = game_dir / "handbook_info_table.json"
        skin_file = game_dir / "skin_table.json"
        word_file = game_dir / "charword_table.json"
        if handbook_file.exists():
            handbook = load_json(handbook_file).get("handbookDict", {}) or {}
            expected = {key for key, value in handbook.items() if value.get("storyTextAudio")}
            have = {path.stem for path in dossiers}
            result["dossiers"].update(
                {
                    "total": len(expected),
                    "missing": sorted(expected - have),
                }
            )
        if skin_file.exists():
            skins_table = load_json(skin_file).get("charSkins", {}) or {}
            result["skins"]["total"] = len(skins_table)
        if word_file.exists():
            words = load_json(word_file).get("charWords", {}) or {}
            chars = {word.get("charId") for word in words.values() if word.get("charId")}
            result["voices"].update({"total": len(words), "chars": len(chars)})
            result["voices"]["missingFiles"] = len(chars - {path.stem for path in voices})

    return result


def main() -> int:
    parser = argparse.ArgumentParser(description="Собрать данные сверки имён для /names")
    parser.add_argument("--zoot-data", default=str(ROOT.parent / "ZOOT-DATA"))
    parser.add_argument("--game-dir", default="")
    parser.add_argument("--out", default=str(ROOT / "src/data/namesAudit.json"))
    args = parser.parse_args()

    zoot_data = Path(args.zoot_data).resolve()
    if not (zoot_data / "translation/ru_RU").is_dir():
        print(f"Нет каталога переводов: {zoot_data}", file=sys.stderr)
        return 1

    story = scan_story(zoot_data)
    entries = build_entries(zoot_data, story)
    game_dir = Path(args.game_dir).resolve() if args.game_dir else None
    stats = coverage(zoot_data, story, entries, game_dir)

    payload = {
        "generatedAt": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "stats": stats,
        "names": entries,
    }

    out = Path(args.out)
    out.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(
        f"✅ {out.relative_to(ROOT)} — {len(entries)} имён "
        f"({stats['names']['operators']} оперативников, {stats['names']['npcs']} NPC), "
        f"{stats['names']['withVariants']} с расхождениями"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
