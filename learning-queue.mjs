function shuffle(items) { const result = [...items]; for (let index = result.length - 1; index > 0; index -= 1) { const randomIndex = Math.floor(Math.random() * (index + 1)); [result[index], result[randomIndex]] = [result[randomIndex], result[index]]; } return result; }
function queueDirectionList(words, direction, directionRatio) {
  if (direction !== "random") return words.map(() => direction);
  const zhToEnCount = Math.round(words.length * directionRatio / 100);
  return shuffle([...Array(zhToEnCount).fill("zh-en"), ...Array(words.length - zhToEnCount).fill("en-zh")]);
}
function preserveQueueDirections(words, directions, position, preserveCompleted, direction, directionRatio) {
  const prefix = preserveCompleted ? directions.slice(0, Math.min(position, words.length)) : [];
  return [...prefix, ...queueDirectionList(words.slice(prefix.length), direction, directionRatio)];
}
function weightedSample(items, count, weights) {
  const groups = new Map();
  items.forEach(item => { if (!groups.has(item.source)) groups.set(item.source, []); groups.get(item.source).push(item); });
  const result = [];
  while (result.length < count && groups.size) {
    const available = [...groups.entries()].filter(([, group]) => group.length);
    const weighted = available.map(([source, group]) => ({ source, group, weight: Number(weights[source]) || 0 }));
    const totalWeight = weighted.reduce((sum, item) => sum + item.weight, 0);
    const target = Math.random() * (totalWeight || weighted.length);
    let cursor = 0;
    let selected = weighted[weighted.length - 1];
    for (const item of weighted) { cursor += totalWeight ? item.weight : 1; if (target < cursor) { selected = item; break; } }
    const index = Math.floor(Math.random() * selected.group.length);
    result.push(selected.group.splice(index, 1)[0]);
    if (!selected.group.length) groups.delete(selected.source);
  }
  return result;
}

export { shuffle, weightedSample, queueDirectionList, preserveQueueDirections };
