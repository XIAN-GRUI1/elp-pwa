import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_STAR_TYPES, starWordKey, createStarMap, validateStarMap,
  addStarType, renameStarType, addStarLink, changeStarLinkType,
  deleteStarLink, removeIsolatedStarGroup, refreshStarMapMembers,
  resolveStarEntry, projectStarMap, previewPrivateStarRename, renamePrivateStarEntry
} from "../src/star-map.mjs";

const synonym = "type:synonym", antonym = "type:antonym";
const vigorous = { source: "cet6", word: "vigorous", translations: [{ translation: "有活力的", type: "adj." }], phonetics: { us: "ˈvɪɡərəs" }, sourceBooks: ["CET6"] };
const energetic = { source: "toefl", word: "energetic", translations: [{ translation: "精力充沛的", type: "adj." }] };
const quiet = { source: "sat", word: "quiet", translations: [{ translation: "安静的", type: "adj." }] };
const linked = () => addStarLink(createStarMap(), vigorous, energetic, synonym, "link:one");
const clone = value => structuredClone(value);
const groupFor = (graph, key) => graph.groups.find(group => group.key === key);
const entryFor = (graph, source, key) => graph.entries.find(entry => entry.source === source && entry.key === key);
function assertUnchangedOnFailure(graph, action, pattern) {
  const before = JSON.stringify(graph);
  assert.throws(action, pattern);
  assert.equal(JSON.stringify(graph), before);
}

test("empty map has independent default types and no automatically learned nodes", () => {
  const graph = createStarMap();
  assert.deepEqual(projectStarMap(graph), { groups: [], links: [], lines: [] });
  assert.deepEqual(graph.types, DEFAULT_STAR_TYPES);
  graph.types[0].name = "changed";
  assert.equal(createStarMap().types[0].name, "近义链接");
});

test("group identity trims and folds ASCII only, preserving hyphens, punctuation and width", () => {
  assert.equal(starWordKey(" VIGOROUS "), "vigorous");
  assert.notEqual(starWordKey("well-being"), starWordKey("wellbeing"));
  assert.notEqual(starWordKey("Ｖigorous"), starWordKey("Vigorous"));
  assert.notEqual(starWordKey("résumé"), starWordKey("resume"));
  assert.notEqual(starWordKey("a b"), starWordKey("a  b"));
  for (const value of ["", "  ", null, 42, {}]) assert.throws(() => starWordKey(value));
  // Punctuation is encoded as part of a source-qualified identity, never split on ':'.
  const graph = addStarLink(createStarMap(), { ...vigorous, word: "a:b" }, { ...quiet, word: "a/b" }, synonym);
  assert.equal(new Set(graph.entries.map(entry => entry.id)).size, 2);
});

test("first link creates two groups and only the two chosen concrete endpoints", () => {
  const empty = createStarMap();
  const graph = addStarLink(empty, vigorous, energetic, synonym, "link:one");
  assert.equal(empty.groups.length, 0);
  assert.equal(graph.groups.length, 2);
  assert.equal(graph.entries.length, 2);
  assert.equal(graph.links.length, 1);
  assert.equal(entryFor(graph, "cet6", "vigorous").snapshot.translations[0].translation, "有活力的");
  assert.equal(graph.links[0].fromId, [...graph.entries.map(entry => entry.id)].sort()[0]);
  assert.notEqual(graph.entries[0].snapshot.translations, vigorous.translations);
});

test("undirected duplicates and case variants fail atomically; different types coexist", () => {
  const graph = linked();
  assertUnchangedOnFailure(graph, () => addStarLink(graph, energetic, { ...vigorous, word: " VIGOROUS " }, synonym), /已存在/);
  const next = addStarLink(graph, energetic, vigorous, antonym, "link:two");
  assert.equal(next.links.length, 2);
  assert.equal(next.groups.length, 2);
  assert.equal(next.entries.length, 2);
  assert.deepEqual(next.links.map(link => link.id), ["link:one", "link:two"]);
});

test("same-spelling members from multiple libraries do not fabricate relations", () => {
  const graph = linked();
  const data = {
    cet6: [vigorous], sat: [{ ...vigorous, source: "sat", word: "Vigorous" }],
    postgrad: [{ ...vigorous, source: "postgrad" }], toefl: [energetic],
    private: [{ word: "elsewhere", translations: [] }]
  };
  const states = Object.fromEntries(Object.keys(data).map(source => [source, "loaded"]));
  const refreshed = refreshStarMapMembers(graph, data, states);
  assert.equal(refreshed.groups.length, 2);
  assert.equal(refreshed.entries.length, 4);
  assert.deepEqual(refreshed.links, graph.links);
  assert.equal(projectStarMap(refreshed).groups.find(group => group.key === "vigorous").members.length, 3);
  assert.deepEqual(refreshStarMapMembers(refreshed, data, states), refreshed);
  // A source embedded in a vocabulary row cannot override the owning library.
  assert.ok(entryFor(refreshed, "sat", "vigorous"));
});

test("a distinct source endpoint may have its own relation within the same macro pair", () => {
  let graph = linked();
  graph = addStarLink(graph, { ...vigorous, source: "sat" }, energetic, synonym, "link:two");
  const view = projectStarMap(graph);
  assert.equal(graph.groups.length, 2);
  assert.equal(graph.entries.length, 3);
  assert.equal(view.lines.length, 1);
  assert.equal(view.lines[0].count, 2);
  assert.deepEqual(view.lines[0].linkIds, ["link:one", "link:two"]);
});

test("links within one spelling group are rejected without partial nodes or snapshots", () => {
  const graph = linked();
  assertUnchangedOnFailure(graph, () => addStarLink(graph, { ...vigorous, word: " VIGOROUS " }, { ...vigorous, source: "sat" }, synonym), /同词群/);
  assertUnchangedOnFailure(graph, () => addStarLink(graph, vigorous, vigorous, synonym), /同词群/);
});

test("renaming a type keeps its identity and differs from changing a single relation", () => {
  let graph = addStarLink(linked(), vigorous, quiet, synonym, "link:two");
  graph = addStarType(graph, " 易混淆 ", "type:confusable");
  const renamed = renameStarType(graph, synonym, "语义相近");
  assert.deepEqual(renamed.links, graph.links);
  assert.equal(renamed.types.find(type => type.id === synonym).name, "语义相近");
  const changed = changeStarLinkType(renamed, "link:one", "type:confusable");
  assert.equal(changed.links[0].id, "link:one");
  assert.equal(changed.links[0].typeId, "type:confusable");
  assert.equal(changed.links[1].typeId, synonym);
  for (const name of ["", "  ", "反义链接", " 易混淆 "]) {
    assertUnchangedOnFailure(graph, () => renameStarType(graph, synonym, name), /不能为空|重复/);
  }
  const named = addStarType(createStarMap(), "Root", "type:root");
  assertUnchangedOnFailure(named, () => addStarType(named, " root "), /重复/);
});

test("changing a link type cannot collide with an existing reverse relation", () => {
  const graph = addStarLink(linked(), energetic, vigorous, antonym, "link:two");
  assertUnchangedOnFailure(graph, () => changeStarLinkType(graph, "link:two", synonym), /已存在/);
  assertUnchangedOnFailure(graph, () => changeStarLinkType(graph, "missing", synonym), /找不到/);
});

test("filters change lines and aggregation counts, preserving every node and true isolation", () => {
  let graph = addStarLink(linked(), energetic, vigorous, antonym, "link:two");
  graph = addStarLink(graph, energetic, quiet, synonym, "link:three");
  const all = projectStarMap(graph), filtered = projectStarMap(graph, [antonym]);
  const none = projectStarMap(graph, []);
  assert.deepEqual(all.groups, filtered.groups);
  assert.deepEqual(all.groups, none.groups);
  assert.equal(all.lines[0].count, 2);
  assert.equal(filtered.lines.length, 1);
  assert.equal(filtered.lines[0].count, 1);
  assert.deepEqual(filtered.lines[0].linkIds, ["link:two"]);
  assert.equal(none.links.length, 0);
  assert.equal(none.lines.length, 0);
  assert.ok(none.groups.every(group => !group.isolated));
  assertUnchangedOnFailure(graph, () => removeIsolatedStarGroup(graph, groupFor(graph, "quiet").id), /实际链接/);
  assert.throws(() => projectStarMap(graph, ["unknown"]), /不存在/);
});

test("last relation deletion retains members; only explicit isolated removal drops a group", () => {
  const graph = linked();
  const detached = deleteStarLink(graph, "link:one");
  assert.deepEqual(detached.groups, graph.groups);
  assert.deepEqual(detached.entries, graph.entries);
  assert.ok(projectStarMap(detached).groups.every(group => group.isolated));
  const removed = removeIsolatedStarGroup(detached, groupFor(detached, "vigorous").id);
  assert.equal(removed.groups.length, 1);
  assert.equal(removed.entries.length, 1);
  assert.equal(removed.groups[0].key, "energetic");
  // Merely loading a dictionary cannot reintroduce an explicitly removed group.
  assert.deepEqual(refreshStarMapMembers(removed, { cet6: [vigorous] }, { cet6: "loaded" }), removed);
  const restored = addStarLink(removed, vigorous, energetic, synonym, "link:again");
  assert.equal(restored.groups[1].id, groupFor(graph, "vigorous").id);
  assert.equal(restored.links[0].id, "link:again");
});

test("unavailable, pending, missing and restored entries retain historical endpoints", () => {
  const graph = linked(), entry = entryFor(graph, "cet6", "vigorous");
  const failed = resolveStarEntry(graph, entry.id, { cet6: [vigorous] }, { cet6: "failed" });
  assert.equal(failed.status, "unavailable");
  assert.equal(resolveStarEntry(graph, entry.id, {}, {}).status, "pending");
  assert.equal(resolveStarEntry(graph, entry.id, {}, { cet6: "loaded" }).status, "pending");
  assert.equal(resolveStarEntry(graph, entry.id, { cet6: [] }, { cet6: "loaded" }).status, "missing");
  assert.deepEqual(refreshStarMapMembers(graph, { cet6: [] }, { cet6: "loaded" }), graph);
  assert.deepEqual(refreshStarMapMembers(graph, { sat: [vigorous] }, { sat: "failed" }), graph);
  const updated = { ...vigorous, translations: [{ translation: "更新释义", type: "adj." }] };
  assert.equal(resolveStarEntry(graph, entry.id, { cet6: [updated] }, { cet6: "loaded" }).status, "available");
  const refreshed = refreshStarMapMembers(graph, { cet6: [updated] }, { cet6: "loaded" });
  assert.equal(entryFor(refreshed, "cet6", "vigorous").id, entry.id);
  assert.equal(entryFor(refreshed, "cet6", "vigorous").snapshot.translations[0].translation, "更新释义");
  assert.deepEqual(refreshed.links, graph.links);
  failed.snapshot.translations[0].translation = "mutated";
  assert.equal(entry.snapshot.translations[0].translation, "有活力的");
});

test("dictionary refresh alone cannot infer private spelling migrations", () => {
  let graph = addStarLink(createStarMap(), { ...vigorous, source: "private", word: "vigour" }, energetic, synonym, "link:private");
  const original = clone(graph);
  graph = refreshStarMapMembers(graph, { private: [{ ...vigorous, word: "vigor" }] }, { private: "loaded" });
  assert.deepEqual(graph, original);
  const historical = entryFor(graph, "private", "vigour");
  assert.equal(resolveStarEntry(graph, historical.id, { private: [] }, { private: "loaded" }).status, "missing");
});

test("invalid sources, unknown types and duplicate generated IDs cannot partially change data", () => {
  const graph = linked();
  for (const source of ["", "unknown", "__proto__", "constructor", ["cet6"], null]) {
    assertUnchangedOnFailure(graph, () => addStarLink(graph, { ...quiet, source }, energetic, synonym), /来源/);
  }
  assertUnchangedOnFailure(graph, () => addStarLink(graph, vigorous, quiet, "unknown"), /找不到/);
  assertUnchangedOnFailure(graph, () => addStarLink(graph, vigorous, quiet, synonym, "link:one"), /编号已存在/);
  assertUnchangedOnFailure(graph, () => addStarType(graph, "other", synonym), /编号已存在/);
  assertUnchangedOnFailure(graph, () => deleteStarLink(graph, "unknown"), /找不到/);
  assertUnchangedOnFailure(graph, () => addStarLink(graph, { ...quiet, translations: {} }, energetic, synonym), /释义/);
});

test("round trip validation rejects corrupt versions, identities, dangling or duplicate links", () => {
  const graph = linked();
  assert.deepEqual(validateStarMap(JSON.parse(JSON.stringify(graph))), graph);
  for (const mutate of [
    value => { value.version = 999; },
    value => { value.links = null; },
    value => { value.entries[0].source = "unknown"; },
    value => { value.entries[0].source = ["cet6"]; },
    value => { value.entries[0].snapshot.translations = null; },
    value => { value.entries[0].snapshot.phonetics = null; },
    value => { delete value.entries[0].snapshot.sourceBooks; },
    value => { value.groups[0].key = "different"; },
    value => { value.entries[0].snapshot.word = "different"; },
    value => { value.links[0].toId = "missing"; },
    value => { value.links[0].typeId = "missing"; },
    value => { value.entries = []; },
    value => { value.types.push({ id: "another", name: value.types[0].name }); },
    value => { value.entries.push(clone(value.entries[0])); },
    value => { value.links.push({ ...value.links[0], id: "link:duplicate" }); }
  ]) {
    const corrupt = clone(graph);
    mutate(corrupt);
    const before = JSON.stringify(corrupt);
    assert.throws(() => validateStarMap(corrupt));
    assert.equal(JSON.stringify(corrupt), before);
  }
  for (const value of [null, [], {}, { format: "elp-star-map", version: "1" }]) assert.throws(() => validateStarMap(value));
});

test("projections and successful transitions cannot mutate the graph supplied by a caller", () => {
  const graph = linked(), original = clone(graph);
  const view = projectStarMap(graph);
  view.groups[0].members[0].snapshot.translations[0].translation = "view mutation";
  view.links[0].typeId = "view mutation";
  view.lines[0].linkIds.push("view mutation");
  const next = renameStarType(graph, synonym, "another name");
  next.entries[0].snapshot.word = "next mutation";
  assert.deepEqual(graph, original);
});

test("current bundled vocabulary can supply real endpoints and cross-library members", async () => {
  const { readFile } = await import("node:fs/promises");
  const { LIBRARIES, CORE_LIBRARY_FILES, mergeLibraryEntries } = await import("../src/vocabulary.mjs");
  const data = { private: [] }, statuses = { private: "loaded" };
  await Promise.all(Object.entries(LIBRARIES).filter(([source]) => source !== "private").map(async ([source, info]) => {
    data[source] = mergeLibraryEntries(JSON.parse(await readFile(new URL(`../${CORE_LIBRARY_FILES[source] || info.file}`, import.meta.url), "utf8")));
    statuses[source] = "loaded";
  }));
  const from = data.cet6.find(entry => entry.word === "vigorous");
  const to = data.toefl.find(entry => entry.word === "energetic");
  assert.ok(from && to, "The motivating example must be found in the actual vocabulary.");
  const graph = addStarLink(createStarMap(), { ...from, source: "cet6" }, { ...to, source: "toefl" }, synonym, "link:real-example");
  const refreshed = refreshStarMapMembers(graph, data, statuses);
  assert.equal(refreshed.groups.length, 2);
  assert.ok(entryFor(refreshed, "postgrad", "vigorous"));
  assert.ok(entryFor(refreshed, "entry", "energetic"));
  assert.deepEqual(refreshed.links, graph.links);
  assert.equal(projectStarMap(refreshed).lines[0].count, 1);
});

test("explicit private rename moves every relation, preserving link IDs, types and historical groups", () => {
  const old = { ...vigorous, source: "private", word: "vigour" };
  let graph = addStarLink(createStarMap(), old, energetic, synonym, "link:private");
  graph = addStarLink(graph, old, quiet, antonym, "link:quiet");
  const before = clone(graph);
  const replacement = { word: "vigor", translations: [{ translation: "活力", type: "n." }] };
  const preview = previewPrivateStarRename(graph, " VIGOUR ", replacement);
  assert.deepEqual(preview.affectedLinkIds, ["link:private", "link:quiet"]);
  assert.deepEqual(preview.conflicts, []);
  const renamed = renamePrivateStarEntry(graph, "vigour", replacement);
  assert.deepEqual(renamed, preview.nextGraph);
  const target = entryFor(renamed, "private", "vigor");
  assert.equal(target.snapshot.translations[0].translation, "活力");
  assert.deepEqual(renamed.links.map(link => [link.id, link.typeId]), graph.links.map(link => [link.id, link.typeId]));
  assert.ok(renamed.links.every(link => [link.fromId, link.toId].includes(target.id)));
  const oldEntry = entryFor(renamed, "private", "vigour");
  assert.deepEqual(oldEntry, entryFor(graph, "private", "vigour"));
  assert.ok(renamed.links.every(link => ![link.fromId, link.toId].includes(oldEntry.id)));
  assert.equal(projectStarMap(renamed).groups.find(group => group.key === "vigour").isolated, true);
  assert.deepEqual(graph, before);
  replacement.translations[0].translation = "caller mutation";
  preview.nextGraph.links[0].typeId = "preview mutation";
  assert.equal(target.snapshot.translations[0].translation, "活力");
  assert.deepEqual(graph, before);
});

test("private rename reuses an existing target group and leaves other-source links unchanged", () => {
  const old = { ...vigorous, source: "private", word: "vigour" };
  let graph = addStarLink(createStarMap(), old, energetic, synonym, "link:private");
  graph = addStarLink(graph, { ...old, source: "cet6" }, quiet, antonym, "link:other-source");
  graph = addStarLink(graph, { ...old, source: "toefl", word: "vigor" }, quiet, synonym, "link:target-group");
  const originalOtherLinks = graph.links.filter(link => link.id !== "link:private");
  const renamed = renamePrivateStarEntry(graph, "vigour", { ...old, word: "vigor" });
  assert.equal(renamed.groups.length, graph.groups.length);
  assert.deepEqual(renamed.links.filter(link => link.id !== "link:private"), originalOtherLinks);
  assert.equal(entryFor(renamed, "private", "vigor").groupId, entryFor(renamed, "toefl", "vigor").groupId);
  assert.equal(projectStarMap(renamed).groups.find(group => group.key === "vigour").isolated, false);
});

test("case-only private edits refresh the snapshot without replacing endpoint or group identity", () => {
  const old = { ...vigorous, source: "private", word: "vigor" };
  const graph = addStarLink(createStarMap(), old, energetic, synonym, "link:private");
  const renamed = renamePrivateStarEntry(graph, "vigor", { word: " VIGOR ", translations: [{ translation: "新释义", type: "n." }] });
  assert.deepEqual(renamed.links, graph.links);
  assert.deepEqual(renamed.groups, graph.groups);
  assert.equal(renamed.entries.length, graph.entries.length);
  assert.equal(entryFor(renamed, "private", "vigor").id, entryFor(graph, "private", "vigor").id);
  assert.equal(entryFor(renamed, "private", "vigor").snapshot.word, "VIGOR");
});

test("renaming a private word absent from the map cannot introduce unlinked new groups", () => {
  const graph = linked();
  const renamed = renamePrivateStarEntry(graph, "untracked", { word: "another", translations: [] });
  assert.deepEqual(renamed, graph);
  assert.notEqual(renamed, graph);
  const preview = previewPrivateStarRename(graph, "untracked", { word: "another" });
  assert.deepEqual(preview.affectedLinkIds, []);
  assert.deepEqual(preview.conflicts, []);
});

test("private rename previews same-group conflicts and rejects the whole change without losing links", () => {
  const old = { ...vigorous, source: "private", word: "vigour" };
  const graph = addStarLink(createStarMap(), old, vigorous, synonym, "link:within-target");
  const original = clone(graph);
  const preview = previewPrivateStarRename(graph, "vigour", { ...old, word: "vigorous" });
  assert.equal(preview.nextGraph, null);
  assert.deepEqual(preview.conflicts, [{ kind: "same-group", linkIds: ["link:within-target"], groupId: groupFor(graph, "vigorous").id }]);
  assert.throws(() => renamePrivateStarEntry(graph, "vigour", { ...old, word: "vigorous" }), error => {
    assert.equal(error.code, "STAR_RENAME_CONFLICT");
    assert.deepEqual(error.conflicts, preview.conflicts);
    return true;
  });
  assert.deepEqual(graph, original);
});

test("private rename cannot silently deduplicate collisions with a historical target entry", () => {
  const old = { ...vigorous, source: "private", word: "vigour" };
  const replacement = { ...old, word: "vigor" };
  let graph = addStarLink(createStarMap(), old, energetic, synonym, "link:old");
  graph = addStarLink(graph, energetic, replacement, synonym, "link:historical-target");
  const original = clone(graph);
  const preview = previewPrivateStarRename(graph, "vigour", replacement);
  assert.equal(preview.nextGraph, null);
  assert.deepEqual(preview.conflicts, [{ kind: "duplicate", linkIds: ["link:old", "link:historical-target"] }]);
  assertUnchangedOnFailure(graph, () => renamePrivateStarEntry(graph, "vigour", replacement), /重复链接/);
  assert.deepEqual(graph, original);
});

test("historical target relations of a different type can coexist after private rename", () => {
  const old = { ...vigorous, source: "private", word: "vigour" };
  const replacement = { ...old, word: "vigor" };
  let graph = addStarLink(createStarMap(), old, energetic, synonym, "link:old");
  graph = addStarLink(graph, replacement, energetic, antonym, "link:historical-target");
  const renamed = renamePrivateStarEntry(graph, "vigour", replacement);
  assert.equal(renamed.links.length, 2);
  assert.deepEqual(renamed.links.map(link => link.id), ["link:old", "link:historical-target"]);
  assert.equal(renamed.entries.length, graph.entries.length);
  assert.deepEqual([renamed.links[0].fromId, renamed.links[0].toId], [renamed.links[1].fromId, renamed.links[1].toId]);
});

test("invalid private rename inputs leave the original map unchanged", () => {
  const graph = linked();
  for (const replacement of [null, {}, { word: "" }, { word: "valid", source: "cet6" }, { word: "valid", translations: {} }]) {
    assertUnchangedOnFailure(graph, () => renamePrivateStarEntry(graph, "vigour", replacement));
  }
  assertUnchangedOnFailure(graph, () => renamePrivateStarEntry(graph, " ", { word: "vigor" }), /不能为空/);
});
