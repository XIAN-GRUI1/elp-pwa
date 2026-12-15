import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stableUniverseLayout, universeFocus } from '../src/star-universe-layout.mjs';
import { createStarMap, addStarLink, deleteStarLink, removeIsolatedStarGroup } from '../src/star-map.mjs';
const word = value => ({ word: value, source: 'cet6' });
const dist = (a, b) => Math.hypot(...a.map((value, i) => value - b[i]));
function graphFixture() {
 let graph = createStarMap();
 for (const value of ['gain', 'acquire', 'reach', 'accomplish']) graph = addStarLink(graph, word('attain'), word(value), 'type:synonym', 'link:' + value);
 return addStarLink(graph, word('languid'), word('languish'), 'type:antonym', 'link:other');
}
test('actual links form compact clusters; unrelated components are separated in 3D', () => {
 const graph = graphFixture(), before = JSON.stringify(graph), layout = stableUniverseLayout(graph), p = layout.positions;
 for (const value of ['gain','acquire','reach','accomplish']) assert.ok(dist(p['group:attain'],p['group:'+value]) < 11);
 assert.ok(dist(p['group:attain'],p['group:languid']) > 20);
 for (const a of graph.groups) for (const b of graph.groups) if(a.id !== b.id) assert.ok(dist(p[a.id],p[b.id]) > 3);
 assert.ok(Object.values(p).every(value=>value.every(Number.isFinite))); assert.equal(JSON.stringify(graph),before);
 const reversed = {...graph, groups:[...graph.groups].reverse(),links:[...graph.links].reverse()};
 assert.deepEqual(stableUniverseLayout(reversed),layout);
});
test('new words join existing neighbors without moving existing clusters or view-only changes', () => {
 const graph=graphFixture(), first=stableUniverseLayout(graph), next=addStarLink(graph,word('gain'),word('profit'),'type:synonym','new');
 const second=stableUniverseLayout(next,first);
 for(const id of Object.keys(first.positions)) assert.deepEqual(second.positions[id],first.positions[id]);
 assert.ok(dist(second.positions['group:gain'],second.positions['group:profit'])<12);
 assert.deepEqual(stableUniverseLayout(next,second),second);
 const focus=universeFocus(next,[],['group:attain'],second.positions); assert.deepEqual(focus.base,second.positions);assert.deepEqual(focus.neighbors,[]);
});
test('connecting small detached groups brings them near, without moving unrelated words', () => {
 let graph=addStarLink(createStarMap(),word('alpha'),word('beta'),'type:synonym','one');
 graph=addStarLink(graph,word('quiet'),word('calm'),'type:synonym','two');
 const first=stableUniverseLayout(graph),linked=addStarLink(graph,word('beta'),word('quiet'),'type:synonym','bridge'),next=stableUniverseLayout(linked,first);
 assert.ok(dist(next.positions['group:beta'],next.positions['group:quiet'])<10);
 assert.equal(Object.keys(next.positions).length,4);
});
test('a bridge between established clusters does not collapse their internal layouts', () => {
 let graph=graphFixture();for(const value of ['quiet','calm','silent','still'])graph=addStarLink(graph,word('languid'),word(value),'type:antonym');
 const first=stableUniverseLayout(graph),next=stableUniverseLayout(addStarLink(graph,word('attain'),word('languid'),'type:synonym','bridge'),first);
 for(const id of Object.keys(first.positions))assert.deepEqual(next.positions[id],first.positions[id]);
});
test('deleted and removed groups keep recoverable positions and invalid saved points are ignored', () => {
 const graph=graphFixture(),first=stableUniverseLayout(graph),detached=deleteStarLink(graph,'link:gain'),removed=removeIsolatedStarGroup(detached,'group:gain');
 const next=stableUniverseLayout(removed,first);assert.deepEqual(next.positions['group:gain'],first.positions['group:gain']);
 assert.deepEqual(stableUniverseLayout(graph,next).positions,first.positions);
 const invalid={version:1,positions:{'group:attain':[NaN,0,0]},edges:[]};assert.ok(stableUniverseLayout(graph,invalid).positions['group:attain'].every(Number.isFinite));
});
test('focus still lifts only visible one-hop neighbors and restores the clustered base', () => {
 let graph=addStarLink(createStarMap(),word('alpha'),word('beta'),'type:synonym','one');graph=addStarLink(graph,word('beta'),word('gamma'),'type:antonym','two');
 const layout=stableUniverseLayout(graph),focus=universeFocus(graph,graph.links,['group:alpha'],layout.positions);
 assert.deepEqual(focus.neighbors,['group:beta']);assert.deepEqual(focus.highlighted,['one']);assert.deepEqual(focus.positions['group:gamma'],layout.positions['group:gamma']);
 assert.deepEqual(universeFocus(graph,[],[],layout.positions).positions,layout.positions);
 assert.deepEqual(universeFocus(graph,graph.links,['group:gamma','group:alpha'],layout.positions),universeFocus(graph,graph.links,['group:alpha','group:gamma'],layout.positions));
});

