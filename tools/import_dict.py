"""Import advanced vocabulary metadata from kajweb/dict ZIP books.

The source repository stores newline-delimited JSON inside ZIP files. This
script keeps only the exam-level books used by ELP and emits one compact JSON
file per ELP library. It is intentionally dependency-free.
"""

from __future__ import annotations

import argparse
import json
import re
import zipfile
from pathlib import Path
from typing import Any, Iterable


BOOK_PATTERNS = {
    "cet6": re.compile(r"_(?:CET6(?:_\d+|luan_\d+))\.zip$", re.I),
    "postgrad": re.compile(r"_(?:KaoYan(?:_\d+|luan_\d+))\.zip$", re.I),
    "toefl": re.compile(r"_TOEFL(?:_\d+)\.zip$", re.I),
    "sat": re.compile(r"_SAT(?:_\d+)\.zip$", re.I),
    "entry": re.compile(r"_(?:ChuZhong_3|GaoZhong_3)\.zip$", re.I),
}


def clean(value: Any) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip()


def clean_translation(value: Any) -> str:
    value = clean(value)
    value = re.sub(r"^\([^)]{1,12}\)\s*", "", value)
    return re.sub(r"\s*[<＜]\s*$", "", value).strip()


def unique(items: Iterable[Any], key):
    seen = set()
    result = []
    for item in items:
        marker = key(item)
        if not marker or marker in seen:
            continue
        seen.add(marker)
        result.append(item)
    return result


def records_from_text(text: str) -> Iterable[dict[str, Any]]:
    text = text.lstrip("\ufeff")
    try:
        parsed = json.loads(text)
        if isinstance(parsed, list):
            yield from (item for item in parsed if isinstance(item, dict))
            return
        if isinstance(parsed, dict):
            yield parsed
            return
    except json.JSONDecodeError:
        pass

    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            item = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(item, dict):
            yield item


def word_content(record: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    root = record.get("content") or {}
    word = root.get("word") or {}
    content = word.get("content") or {}
    head = clean(record.get("headWord") or word.get("wordHead"))
    return head, content


def normalize_record(record: dict[str, Any], book_id: str) -> dict[str, Any] | None:
    word, content = word_content(record)
    if not word:
        return None

    translations = []
    for item in content.get("trans") or []:
        if not isinstance(item, dict):
            continue
        translation = clean_translation(item.get("tranCn"))
        if translation:
            translations.append({"translation": translation, "type": clean(item.get("pos"))})

    phrases = []
    phrase_data = content.get("phrase") or {}
    for item in phrase_data.get("phrases") or []:
        if not isinstance(item, dict):
            continue
        phrase = clean(item.get("pContent"))
        translation = clean(item.get("pCn"))
        if phrase:
            phrases.append({"phrase": phrase, "translation": translation})

    sentences = []
    sentence_data = content.get("sentence") or {}
    for item in sentence_data.get("sentences") or []:
        if not isinstance(item, dict):
            continue
        sentence = clean(item.get("sContent"))
        if sentence:
            sentences.append({"sentence": sentence, "translation": clean(item.get("sCn"))})

    exam_sentences = []
    exam_data = content.get("realExamSentence") or {}
    for item in exam_data.get("sentences") or []:
        if not isinstance(item, dict):
            continue
        sentence = clean(item.get("sContent"))
        if not sentence:
            continue
        source = item.get("sourceInfo") or {}
        source_label = " · ".join(
            part for part in (
                clean(source.get("level")),
                clean(source.get("year")),
                clean(source.get("type")),
            ) if part
        )
        exam_sentences.append({"sentence": sentence, "source": source_label})

    result = {
        "word": word,
        "translations": unique(
            translations,
            lambda item: f"{item['translation'].casefold()}|{item['type'].casefold()}",
        ),
        "phrases": unique(
            phrases,
            lambda item: f"{item['phrase'].casefold()}|{item['translation'].casefold()}",
        )[:24],
        "sentences": unique(
            sentences,
            lambda item: f"{item['sentence']}|{item['translation']}",
        )[:4],
        "examSentences": unique(
            exam_sentences,
            lambda item: f"{item['sentence']}|{item['source']}",
        )[:4],
        "phonetics": {
            "us": clean(content.get("usphone")),
            "uk": clean(content.get("ukphone")),
        },
        "sourceBooks": [book_id],
    }
    return result


def merge_records(records: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    merged: dict[str, dict[str, Any]] = {}
    for record in records:
        key = record["word"].casefold()
        current = merged.get(key)
        if current is None:
            merged[key] = record
            continue
        current["translations"] = unique(
            current["translations"] + record["translations"],
            lambda item: f"{item['translation'].casefold()}|{item['type'].casefold()}",
        )
        current["phrases"] = unique(
            current["phrases"] + record["phrases"],
            lambda item: f"{item['phrase'].casefold()}|{item['translation'].casefold()}",
        )[:24]
        current["sentences"] = unique(
            current["sentences"] + record["sentences"],
            lambda item: f"{item['sentence']}|{item['translation']}",
        )[:4]
        current["examSentences"] = unique(
            current["examSentences"] + record["examSentences"],
            lambda item: f"{item['sentence']}|{item['source']}",
        )[:4]
        for accent in ("us", "uk"):
            if not current["phonetics"].get(accent) and record["phonetics"].get(accent):
                current["phonetics"][accent] = record["phonetics"][accent]
        current["sourceBooks"] = unique(
            current["sourceBooks"] + record["sourceBooks"],
            lambda item: item,
        )
    return sorted(merged.values(), key=lambda item: item["word"].casefold())


def import_library(source_dir: Path, library: str) -> tuple[list[dict[str, Any]], list[str]]:
    book_dir = source_dir / "book"
    books = sorted(path for path in book_dir.glob("*.zip") if BOOK_PATTERNS[library].search(path.name))
    records = []
    for path in books:
        with zipfile.ZipFile(path) as archive:
            json_entries = [item for item in archive.infolist() if item.filename.lower().endswith(".json")]
            for entry in json_entries:
                text = archive.read(entry).decode("utf-8-sig", errors="replace")
                book_id = Path(entry.filename).stem
                for raw in records_from_text(text):
                    normalized = normalize_record(raw, book_id)
                    if normalized:
                        records.append(normalized)
    return merge_records(records), [path.name for path in books]


def main() -> None:
    parser = argparse.ArgumentParser(description="Import kajweb/dict metadata into ELP")
    parser.add_argument("source", type=Path, help="Path to dict-master")
    parser.add_argument("output", type=Path, help="ELP data directory")
    args = parser.parse_args()

    args.output.mkdir(parents=True, exist_ok=True)
    for library in BOOK_PATTERNS:
        entries, books = import_library(args.source, library)
        destination = args.output / f"dict-{library}.json"
        destination.write_text(json.dumps(entries, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"{library}: {len(entries):,} words from {len(books)} books -> {destination}")
        for name in books:
            print(f"  - {name}")


if __name__ == "__main__":
    main()
