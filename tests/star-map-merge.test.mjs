import { test } from "node:test";
import assert from "node:assert/strict";
import * as model from "../src/star-map.mjs";
import { graphChanges, validateStarBackup } from "../src/star-map-store.mjs";
import { makeStarMergeContext, planStarMerge, completeStarMerge } from "../src/star-map-merge.mjs";
import { privateMergePlan } from "../src/private-word-merge.mjs";
const from = { source: "cet6", word: "vigorous" }, to = { source: "toefl", word: "energetic" };
function root(graph = model.addStarLink(model.createStarMap(), from, to, "type:synonym", "one")) {
 return { format:"elp-star-map-backup",version:2,record:{format:"elp-star-map-state",version:1,graphId:"root",headRevisionId:"root",graph},history:[{id:"root",graphId:"root",parents:[],checkpoint:graph,details:{privateWordsAfter:[]}}]};
}
function branch(payload, id, update, details={}) {
 const graph=update(structuredClone(payload.record.graph));
 return {...payload,record:{...payload.record,headRevisionId:id,graph},history:[...payload.history,{id,graphId:payload.record.graphId,parents:[payload.record.headRevisionId],changes:graphChanges(payload.record.graph,graph),details}]};
}
function resolve(context, choices={}) {
 for(let count=0;count<20;count++){const plan=planStarMerge(context,choices);if(plan.ready)return plan;const conflict=plan.conflicts.find(item=>!item.selected);if(!conflict)throw Error(plan.error);choices[conflict.id]=conflict.options[0].value;}throw Error('not converging');
}
test('one-sided delete and edits, independent additions and repeated DAG merges preserve causality',()=>{
 const base=root(),a=branch(base,'a',graph=>model.deleteStarLink(graph,'one')),b=branch(base,'b',graph=>model.addStarType(graph,'root hint','hint'));
 const context=makeStarMergeContext(a,b),plan=planStarMerge(context);assert.equal(plan.ready,true);assert.equal(plan.graph.links.length,0);assert.ok(plan.graph.types.some(type=>type.id==='hint'));
 const merged=completeStarMerge(context,plan.graph,'',[]);validateStarBackup(merged);assert.equal(merged.history.at(-1).parents.length,2);
 const again=planStarMerge(makeStarMergeContext(merged,b));assert.equal(again.ready,true);assert.equal(again.graph.links.length,0);
});
test('delete versus modification and divergent type rename require explicit choices',()=>{
 const base=root(),a=branch(base,'a',graph=>model.deleteStarLink(graph,'one')),b=branch(base,'b',graph=>model.changeStarLinkType(graph,'one','type:antonym'));
 const context=makeStarMergeContext(a,b),plan=planStarMerge(context);assert.equal(plan.ready,false);assert.equal(plan.conflicts.length,1);
 const chosen=planStarMerge(context,{[plan.conflicts[0].id]:'incoming'});assert.equal(chosen.graph.links[0].id,'one');assert.equal(chosen.graph.links[0].typeId,'type:antonym');
 const rename=makeStarMergeContext(branch(base,'ra',g=>model.renameStarType(g,'type:synonym','first')),branch(base,'rb',g=>model.renameStarType(g,'type:synonym','second')));assert.equal(planStarMerge(rename).ready,false);
});
test('group removal versus new related link shows structural conflict and both explicit outcomes validate',()=>{
 let graph=model.deleteStarLink(root().record.graph,'one');const base=root(graph);
 const a=branch(base,'a',g=>model.removeIsolatedStarGroup(g,'group:vigorous'));
 const b=branch(base,'b',g=>model.addStarLink(g,from,to,'type:antonym','new'));
 const ctx=makeStarMergeContext(a,b),plan=planStarMerge(ctx);const conflict=plan.conflicts.find(item=>item.id.includes('group-region'));assert.ok(conflict);assert.equal(plan.ready,false);
 const removed=planStarMerge(ctx,{[conflict.id]:'local'});assert.equal(removed.ready,true);assert.equal(removed.graph.links.length,0);assert.equal(removed.graph.groups.length,1);
 const retained=planStarMerge(ctx,{[conflict.id]:'incoming'});assert.equal(retained.ready,true);assert.equal(retained.graph.links[0].id,'new');assert.equal(retained.graph.groups.length,2);
});
test('concurrent duplicate semantics and type name collisions do not silently discard identities',()=>{
 const base=root(),a=branch(base,'a',g=>model.addStarType(g,'混淆','type:a')),b=branch(base,'b',g=>model.addStarType(g,'混淆','type:b'));
 const ctx=makeStarMergeContext(a,b);assert.equal(planStarMerge(ctx).ready,false);assert.ok(planStarMerge(ctx).conflicts.some(item=>item.id.includes('type-name')));validateStarBackup(completeStarMerge(ctx,resolve(ctx).graph,'',[]));
 const empty=root(model.createStarMap()),left=branch(empty,'l',g=>model.addStarLink(g,from,to,'type:synonym','link:a')),right=branch(empty,'r',g=>model.addStarLink(g,to,from,'type:synonym','link:b'));
 const duplicate=planStarMerge(makeStarMergeContext(left,right));assert.equal(duplicate.ready,false);assert.equal(duplicate.graph.links.length,1);assert.ok(duplicate.conflicts.some(item=>item.id.includes('duplicate-link')));
});
test('unrelated histories require a stated mode; common revision content mismatch aborts',()=>{
 const a=root(),b=root();b.record.graphId='other';b.record.headRevisionId='other';b.history[0].id='other';b.history[0].graphId='other';
 const ctx=makeStarMergeContext(a,b);assert.equal(planStarMerge(ctx).needsMode,true);assert.equal(planStarMerge(ctx,{},'local').ready,true);assert.equal(planStarMerge(ctx,{},'additive').ready,true);
 const mismatch=root();mismatch.history[0].createdAt=1;assert.throws(()=>makeStarMergeContext(a,mismatch),/正文不同/);
});
const privateWord=(word,meaning='释义')=>({word,translations:[{translation:meaning,type:'n.'}],phrases:[],sentences:[],phonetics:{us:'',uk:''},sourceBooks:['自建词库'],createdAt:1,updatedAt:1});
test('private word checkpoints propagate deletion and rename-edit conflicts as one component',()=>{
 const word=privateWord('alpha'),base=root();base.history[0].details.privateWordsAfter=[word];
 const a=branch(base,'a',g=>g,{kind:'private-rename',oldWord:'alpha',newWord:'beta',privateWordsAfter:[privateWord('beta')]});
 const b=branch(base,'b',g=>g,{kind:'private-words',privateWordsAfter:[privateWord('alpha','另一端编辑')]});
 const ctx=makeStarMergeContext(a,b),plan=privateMergePlan(ctx,[privateWord('beta')],[privateWord('alpha','另一端编辑')]);assert.equal(plan.ready,false);assert.equal(plan.conflicts.length,1);
 const selected=privateMergePlan(ctx,[privateWord('beta')],[privateWord('alpha','另一端编辑')],{[plan.conflicts[0].id]:'local'});assert.deepEqual(selected.words.map(word=>word.word),['beta']);
 const deleted=branch(base,'deleted',g=>g,{kind:'private-words',privateWordsAfter:[]});
 assert.equal(privateMergePlan(makeStarMergeContext(base,deleted),[word],[]).words.length,0);
 assert.equal(privateMergePlan(makeStarMergeContext(base,a),[word],[]).needsMode,true);
});
