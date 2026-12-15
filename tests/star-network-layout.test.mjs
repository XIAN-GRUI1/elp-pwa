import { test } from "node:test";
import assert from "node:assert/strict";
import { stableStarLayout, starPosition, CELL_HEIGHT, CELL_WIDTH } from "../src/star-network-layout.mjs";
import { createStarMap, addStarLink, deleteStarLink, removeIsolatedStarGroup } from "../src/star-map.mjs";
const a = { source: "cet6", word: "vigorous" }, b = { source: "toefl", word: "energetic" }, c = { source: "sat", word: "quiet" };
test("layout survives filtering, link additions, removal and undo without moving retained groups", () => {
  const graph = addStarLink(createStarMap(), a, b, "type:synonym", "link:one"), layout = stableStarLayout(graph);
  const next = addStarLink(graph, b, c, "type:antonym", "link:two"), added = stableStarLayout(next, layout);
  for (const id of Object.keys(layout)) assert.deepEqual(added[id], layout[id]);
  const gone = removeIsolatedStarGroup(deleteStarLink(graph, "link:one"), "group:vigorous");
  assert.deepEqual(stableStarLayout(gone, layout), layout);
  assert.deepEqual(stableStarLayout(graph, layout), layout);
  assert.equal(new Set(Object.values(added).map(value => `${value.col},${value.row}`)).size, 3);
  assert.deepEqual(starPosition({ col: -1, row: 2 }), { x: -CELL_WIDTH, y: 2 * CELL_HEIGHT });
});
test("layout validates persisted slots and leaves room for all current source members", () => {
  const graph = addStarLink(createStarMap(), a, b, "type:synonym", "link:one");
  const result = stableStarLayout(graph, { "group:vigorous": { col: 1.5, row: 0 }, "group:energetic": { col: 0, row: 0 }, unknown: { col: Infinity, row: 1 } });
  assert.ok(Number.isSafeInteger(result["group:vigorous"].col));
  assert.notDeepEqual(result["group:vigorous"], result["group:energetic"]);
  assert.ok(CELL_HEIGHT > 80 + 6 * 30 + 14);
});
