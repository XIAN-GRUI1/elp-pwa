// Persist only base layout, never transient focus positions. All actual links participate.
function unit(id, salt = 1) {
  let hash = 2166136261;
  for (const char of `${salt}:${id}`) { hash ^= char.codePointAt(0); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0) / 4294967296;
}
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const validPoint = value => Array.isArray(value) && value.length === 3 && value.every(number => Number.isFinite(number) && Math.abs(number) < 1e6);
const distance = (a, b) => Math.hypot(...a.map((value, i) => value - b[i]));
function universeTopology(graph) {
  const ids = graph.groups.map(group => group.id).sort(), entries = new Map(graph.entries.map(entry => [entry.id, entry.groupId]));
  const edges = [...new Set(graph.links.map(link => JSON.stringify([entries.get(link.fromId), entries.get(link.toId)].sort())))].sort().map(key => JSON.parse(key));
  return { ids, edges, signature: JSON.stringify([ids, edges]) };
}
function components(ids, edges) {
  const neighbors = new Map(ids.map(id => [id, new Set()]));
  for (const [a, b] of edges) if (neighbors.has(a) && neighbors.has(b)) { neighbors.get(a).add(b); neighbors.get(b).add(a); }
  const seen = new Set(), groups = [];
  for (const root of ids) {
    if (seen.has(root)) continue;
    const pending = [root], group = [];
    while (pending.length) { const id = pending.pop(); if (seen.has(id)) continue; seen.add(id); group.push(id); pending.push(...neighbors.get(id)); }
    groups.push(group.sort());
  }
  return { groups, neighbors };
}
function direction(id, salt = 1) {
  const angle = unit(id, salt) * Math.PI * 2, z = unit(id, salt + 1) * 1.2 - .6, radius = Math.sqrt(1 - z * z);
  return [Math.cos(angle) * radius, Math.sin(angle) * radius, z];
}
function stableUniverseLayout(graph, previous = null) {
  const { ids, edges, signature } = universeTopology(graph), positions = Object.create(null);
  if (previous?.version === 1 && previous.positions && typeof previous.positions === 'object') {
    for (const [id, value] of Object.entries(previous.positions)) if (validPoint(value)) positions[id] = [...value];
    if (previous.signature === signature && ids.every(id => own(positions, id))) return { version: 1, signature, edges, positions: { ...positions } };
  }
  const existing = new Set(Object.keys(positions));
  const { groups, neighbors } = components(ids, edges);
  const occupied = Object.values(positions).map(value => [...value]);
  // New components take separate, non-overlapping regions. Existing components keep their anchors.
  for (const group of groups) {
    const connectedEdges = edges.filter(([a, b]) => group.includes(a) && group.includes(b));
    const oldIds = group.filter(id => existing.has(id));
    if (!oldIds.length) {
      const span = Math.max(6, Math.sqrt(group.length) * 4), candidates = [[0, 0, 0]];
      for (let i = 1; i < 10000; i++) {
        const angle = i * 2.399963229728653, radius = Math.sqrt(i) * (span + 13);
        candidates.push([Math.cos(angle) * radius, Math.sin(angle) * radius * .65, (unit(group[0], i) - .5) * 10]);
        if (candidates.length > 1 && occupied.every(point => distance(candidates.at(-1), point) > span + 10)) break;
      }
      const center = candidates.find(value => occupied.every(point => distance(value, point) > span + 10)) || candidates.at(-1);
      // Stable initialization followed by a bounded relaxation. Not a continuously running simulation.
      const ordered = [...group].sort((a, b) => neighbors.get(b).size - neighbors.get(a).size || a.localeCompare(b));
      ordered.forEach((id, index) => {
        const parent = [...neighbors.get(id)].find(other => own(positions, other));
        const anchor = parent ? positions[parent] : center, vector = direction(id, 3);
        positions[id] = index === 0 ? [...center] : anchor.map((value, axis) => value + vector[axis] * 5.5);
      });
      // ponytail: bounded pairwise repulsion is for moderate maps; profile larger real graphs before replacing it.
      for (let step = 0; step < 110; step++) {
        const force = new Map(group.map(id => [id, [0, 0, 0]]));
        for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) {
          const a = group[i], b = group[j], d = Math.max(.1, distance(positions[a], positions[b]));
          const strength = Math.min(.9, 11 / (d * d));
          const vector = d < .11 ? direction(a + b) : positions[a].map((value, axis) => (value - positions[b][axis]) / d);
          for (let axis = 0; axis < 3; axis++) { force.get(a)[axis] += vector[axis] * strength; force.get(b)[axis] -= vector[axis] * strength; }
        }
        for (const [a, b] of connectedEdges) {
          const d = Math.max(.1, distance(positions[a], positions[b])), strength = (d - 5.8) * .09;
          for (let axis = 0; axis < 3; axis++) { const shift = (positions[b][axis] - positions[a][axis]) / d * strength; force.get(a)[axis] += shift; force.get(b)[axis] -= shift; }
        }
        for (const id of group) positions[id] = positions[id].map((value, axis) => value + Math.max(-.55, Math.min(.55, force.get(id)[axis])));
      }
      const mean = [0, 1, 2].map(axis => group.reduce((sum, id) => sum + positions[id][axis], 0) / group.length);
      for (const id of group) { positions[id] = positions[id].map((value, axis) => value - mean[axis] + center[axis]); occupied.push(positions[id]); }
    } else {
      // Add words next to known neighbors; never reseed unrelated existing groups.
      const pending = group.filter(id => !own(positions, id));
      while (pending.length) {
        const index = Math.max(0, pending.findIndex(id => [...neighbors.get(id)].some(other => own(positions, other)))), id = pending.splice(index, 1)[0];
        const known = [...neighbors.get(id)].filter(other => own(positions, other)), anchor = known.length ? [0, 1, 2].map(axis => known.reduce((sum, other) => sum + positions[other][axis], 0) / known.length) : positions[oldIds[0]];
        let candidate;
        for (let trial = 0; trial < 150; trial++) {
          const vector = direction(id, trial + 5), radius = 5.8 + Math.floor(trial / 30) * 1.3;
          candidate = anchor.map((value, axis) => value + vector[axis] * radius);
          if (Object.values(positions).every(point => distance(candidate, point) > 3.5)) break;
        }
        positions[id] = candidate;
      }
    }
  }
  // Newly connecting a tiny detached component brings it close. Larger established clusters keep a bridge.
  const oldEdges = Array.isArray(previous?.edges) ? previous.edges.filter(edge => Array.isArray(edge) && edge.length === 2 && edge.every(id => existing.has(id))) : [];
  const oldKeys = new Set(oldEdges.map(edge => JSON.stringify([...edge].sort())));
  const oldComponents = components(ids.filter(id => existing.has(id)), oldEdges).groups;
  for (const [a, b] of edges) {
    if (!existing.has(a) || !existing.has(b) || oldKeys.has(JSON.stringify([a, b])) || distance(positions[a], positions[b]) < 12) continue;
    const left = oldComponents.find(group => group.includes(a)), right = oldComponents.find(group => group.includes(b));
    if (!left || !right || left === right) continue;
    const moving = left.length <= right.length ? left : right, movingId = moving === left ? a : b, fixedId = moving === left ? b : a;
    if (moving.length > 3) continue;
    const offset = direction(movingId + fixedId, 7).map(value => value * 6.5), shift = positions[fixedId].map((value, axis) => value + offset[axis] - positions[movingId][axis]);
    const affected = groups.find(group => group.includes(movingId)).filter(id => moving.includes(id) || !existing.has(id) && [...neighbors.get(id)].some(other => moving.includes(other)));
    for (const id of affected) positions[id] = positions[id].map((value, axis) => value + shift[axis]);
  }
  return { version: 1, signature, edges, positions: { ...positions } };
}
function universeBasePositions(graph, previous = null) { return stableUniverseLayout(graph, previous).positions; }
function universeFocus(graph, visibleLinks, selectedIds, basePositions = null) {
  const base = basePositions || universeBasePositions(graph), positions = structuredClone(base);
  const selected = [...new Set(selectedIds)].filter(id => graph.groups.some(group => group.id === id)).sort();
  const entryGroups = new Map(graph.entries.map(entry => [entry.id, entry.groupId]));
  const neighbors = new Set(), highlighted = [];
  for (const link of visibleLinks) {
    const from = entryGroups.get(link.fromId), to = entryGroups.get(link.toId);
    if (selected.includes(from) || selected.includes(to)) {
      highlighted.push(link.id);
      if (!selected.includes(from)) neighbors.add(from);
      if (!selected.includes(to)) neighbors.add(to);
    }
  }
  if (selected.length) {
    const radius = selected.length === 1 ? 0 : 2.2 + Math.sqrt(selected.length) * .7;
    selected.forEach((id, index) => { const angle = index * Math.PI * 2 / selected.length; positions[id] = [Math.cos(angle) * radius, 6, Math.sin(angle) * radius]; });
    [...neighbors].sort().forEach((id, index) => { const angle = index * 2.399963229728653, radius = 5.2 + Math.floor(index / 8) * 1.2 + Math.sqrt(selected.length) * .35; positions[id] = [Math.cos(angle) * radius, 2 + Math.sin(index * .7) * .8, Math.sin(angle) * radius]; });
  }
  return { base, positions, selected, neighbors: [...neighbors].sort(), highlighted };
}
export { universeBasePositions, universeFocus, stableUniverseLayout, universeTopology };
