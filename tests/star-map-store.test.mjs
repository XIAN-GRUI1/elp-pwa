import { test } from "node:test";
import assert from "node:assert/strict";
import { createStarMap, addStarLink, renamePrivateStarEntry, deleteStarLink } from "../src/star-map.mjs";
import { graphChanges, replayChanges, validateStarBackup } from "../src/star-map-store.mjs";

function fixture() {
  const original = createStarMap();
  const linked = addStarLink(original, { source: "private", word: "vigour", phonetics: { us: ["a", "b"] } }, { source: "cet6", word: "energy" }, "type:synonym", "link:one");
  const renamed = renamePrivateStarEntry(linked, "vigour", { word: "vigor" });
  return {
    format: "elp-star-map-backup", version: 1,
    record: { format: "elp-star-map-state", version: 1, graphId: "root", headRevisionId: "rename", graph: renamed },
    history: [
      { id: "rename", graphId: "root", parents: ["add"], changes: graphChanges(linked, renamed) },
      { id: "root", graphId: "root", parents: [], checkpoint: original },
      { id: "add", graphId: "root", parents: ["root"], changes: graphChanges(original, linked) }
    ]
  };
}

test("history replays out of file order, retaining the link identity across a private rename", () => {
  const payload = fixture();
  assert.deepEqual(validateStarBackup(JSON.parse(JSON.stringify(payload))), payload);
  const graph = replayChanges(payload.history[1].checkpoint, payload.history[2].changes);
  assert.equal(graph.entries.find(entry => entry.source === "private").snapshot.phonetics.us, "a; b");
  assert.equal(replayChanges(graph, payload.history[0].changes).links[0].id, "link:one");
  const deleted = deleteStarLink(graph, "link:one"), changes = graphChanges(graph, deleted);
  assert.equal(changes[0].after, null);
  assert.equal(changes[0].before.id, "link:one");
  assert.deepEqual(replayChanges(graph, changes), deleted);
  assert.equal(deleted.groups.length, 2);
});

test("corrupt or incomplete history cannot be treated as a restorable snapshot", () => {
  for (const mutate of [
    value => { value.version = 99; },
    value => { value.record.graph.links = []; },
    value => { value.history.splice(1, 1); },
    value => { value.history.push(structuredClone(value.history[0])); },
    value => { value.history[0].parents = ["rename"]; },
    value => { value.history[0].changes[0].before = { id: "wrong" }; },
    value => { value.history[0].graphId = "other"; },
    value => { value.record.headRevisionId = "missing"; },
    value => { value.history[0].changes.push(structuredClone(value.history[0].changes[0])); }
  ]) {
    const payload = fixture(); mutate(payload); const original = JSON.stringify(payload);
    assert.throws(() => validateStarBackup(payload)); assert.equal(JSON.stringify(payload), original);
  }
});

test("validated backups and replay results share no mutable objects with their inputs", () => {
  const payload = fixture(), before = JSON.stringify(payload), parsed = validateStarBackup(payload);
  parsed.record.graph.links[0].typeId = "changed";
  const replayed = replayChanges(payload.history[1].checkpoint, payload.history[2].changes);
  replayed.entries[0].snapshot.word = "changed";
  assert.equal(JSON.stringify(payload), before);
});
