// Keep existing grid cells, including temporarily removed groups, so undo/filtering never shuffles the map.
const CELL_WIDTH = 340, CELL_HEIGHT = 330;
function stableStarLayout(graph, previous = {}) {
  const positions = {};
  const occupied = new Set();
  for (const [id, point] of Object.entries(previous)) {
    if (!point || !Number.isSafeInteger(point.col) || !Number.isSafeInteger(point.row) || Math.abs(point.col) > 100000 || Math.abs(point.row) > 100000) continue;
    const key = `${point.col},${point.row}`;
    if (!occupied.has(key)) { positions[id] = { col: point.col, row: point.row }; occupied.add(key); }
  }
  const entries = new Map(graph.entries.map(entry => [entry.id, entry.groupId]));
  const neighbors = new Map(graph.groups.map(group => [group.id, []]));
  for (const link of graph.links) {
    const from = entries.get(link.fromId), to = entries.get(link.toId);
    neighbors.get(from)?.push(to); neighbors.get(to)?.push(from);
  }
  for (const group of graph.groups) {
    if (positions[group.id]) continue;
    const related = (neighbors.get(group.id) || []).find(id => positions[id]);
    const origin = related ? positions[related] : { col: 0, row: 0 };
    // ponytail: a sparse grid favors predictable spacing; revisit packing after real large-network measurements.
    search: for (let radius = 0; ; radius++) {
      if (radius) {
        for (const [col, row] of [[radius, 0], [0, radius], [-radius, 0], [0, -radius]]) {
          const point = { col: origin.col + col, row: origin.row + row }, key = `${point.col},${point.row}`;
          if (!occupied.has(key)) { positions[group.id] = point; occupied.add(key); break search; }
        }
      }
      for (let row = -radius; row <= radius; row++) {
        for (let col = -radius; col <= radius; col++) {
          if (Math.max(Math.abs(row), Math.abs(col)) !== radius) continue;
          const point = { col: origin.col + col, row: origin.row + row }, key = `${point.col},${point.row}`;
          if (!occupied.has(key)) { positions[group.id] = point; occupied.add(key); break search; }
        }
      }
    }
  }
  return positions;
}
const starPosition = point => ({ x: point.col * CELL_WIDTH, y: point.row * CELL_HEIGHT });
export { CELL_WIDTH, CELL_HEIGHT, stableStarLayout, starPosition };
