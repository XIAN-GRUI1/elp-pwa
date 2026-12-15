const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
async function setup(t, width = 1280) {
 const server=http.createServer((req,res)=>{
  const name=new URL(req.url,'http://local').pathname.slice(1)||'index.html',file=path.resolve(root,name);
  if(!file.startsWith(root+path.sep))return res.writeHead(403).end();
  if(name.startsWith('data/')){res.setHeader('Content-Type','application/json');return res.end(name.endsWith('.jsonl')?'':name.includes('etymology')?'{"entries":{}}':JSON.stringify(name==='data/cet6-core.json'?[{word:'vigorous',translations:[{translation:'精力充沛的',type:'adj.'}]},{word:'energetic',translations:[{translation:'有活力的',type:'adj.'}]}]:[]));}
  try{res.setHeader('Content-Type',{'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'}[path.extname(file)]||'application/octet-stream');res.end(fs.readFileSync(file));}catch{res.writeHead(404).end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROME_PATH?{executablePath:process.env.PLAYWRIGHT_CHROME_PATH}:{})});
 const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block',acceptDownloads:true}),page=await context.newPage(),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 t.after(async()=>{await browser.close();await new Promise(resolve=>server.close(resolve));assert.deepEqual(errors,[]);});
 await page.goto('http://127.0.0.1:'+server.address().port+'/');await ready(page);return {page,context};
}
async function ready(page){await page.waitForFunction(()=>document.querySelector('#load-status').textContent==='词库已就绪');}
async function waitText(page,id,value){await page.waitForFunction(({id,value})=>document.querySelector(id).textContent.includes(value),{id,value});}
async function graph(page){return page.evaluate(async()=>{const store=await(await import('./src/star-map-store.mjs')).openStarMapStore();try{return await store.read();}finally{store.close();}});}
async function snapshot(page){return page.evaluate(()=>({...localStorage}));}
async function exportFull(page){const waiting=page.waitForEvent('download');await page.locator('#export-learning-data').click();const file=await waiting;return JSON.parse(fs.readFileSync(await file.path(),'utf8'));}
async function seed(page){
 await page.evaluate(async()=>{const model=await import('./src/star-map.mjs'),store=await(await import('./src/star-map-store.mjs')).openStarMapStore(),current=await store.read();await store.commit(current.headRevisionId,g=>model.addStarLink(g,{word:'vigorous',source:'cet6'},{word:'energetic',source:'cet6'},'type:synonym','link:base'));store.close();});
 return exportFull(page);
}
async function branch(page,base,action){return page.evaluate(async({base,action})=>{
 const model=await import('./src/star-map.mjs'),{graphChanges}=await import('./src/star-map-store.mjs');const payload=structuredClone(base),star=payload.records.starMap,previous=star.record.graph;let next=structuredClone(previous);
 if(action==='delete')next=model.deleteStarLink(next,'link:base');
 else if(action==='change')next=model.changeStarLinkType(next,'link:base','type:antonym');
 else if(action==='add-type')next=model.addStarType(next,'外部新增','type:remote');
 else if(action==='isolated'){next=model.deleteStarLink(next,'link:base');next=model.removeIsolatedStarGroup(next,'group:vigorous');}
 const id=crypto.randomUUID();star.history.push({id,graphId:star.record.graphId,parents:[star.record.headRevisionId],changes:graphChanges(previous,next),createdAt:Date.now(),details:{kind:'test',privateWordsAfter:payload.records.privateWords}});star.record={...star.record,headRevisionId:id,graph:next};payload.metadata.backupId='incoming-'+id;return payload;
},{base,action});}
async function importFull(page,payload,accept=true){page.once('dialog',dialog=>accept?dialog.accept():dialog.dismiss());const download=accept?page.waitForEvent('download'):null;await page.locator('#learning-data-file').setInputFiles({name:'unified.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(payload))});if(download)await download.catch(async error=>{throw Error(error.message+'; status: '+await page.locator('#data-backup-status').textContent());});}
async function openMerge(page,payload){await page.locator('#merge-learning-data-file').setInputFiles({name:'merge.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(payload))});await page.locator('#merge-dialog').waitFor({state:'visible'});}
async function confirmMerge(page){const download=page.waitForEvent('download');await page.locator('#merge-confirm').click();await download;await page.locator('#merge-dialog').waitFor({state:'hidden'});}
async function chooseAll(page,value='local'){
 for(let n=0;n<30;n++){const choices=page.locator('#merge-star-preview select[data-conflict-id]');let selected=false;for(let i=0;i<await choices.count();i++){if(!await choices.nth(i).inputValue()){const options=await choices.nth(i).locator('option').evaluateAll(nodes=>nodes.map(node=>node.value).filter(Boolean));await choices.nth(i).selectOption(options.includes(value)?value:options[0]);selected=true;break;}}if(!selected)return;}throw Error('Conflict choices did not settle');
}

test('unified v3 export, exact replacement, explicit empty map, damage and legacy retention', {timeout:60000}, async t=>{
 const {page}=await setup(t),base=await seed(page);assert.equal(base.version,3);assert.equal(base.records.starMap.record.graph.links[0].id,'link:base');assert.ok(base.records.starMap.history.some(row=>Array.isArray(row.details?.privateWordsAfter)));
 const modified=await branch(page,base,'change');await importFull(page,modified);await waitText(page,'#data-backup-status','已导入');assert.equal((await graph(page)).graph.links[0].typeId,'type:antonym');
 const before=await graph(page),storage=await snapshot(page),corrupt=structuredClone(base);corrupt.records.starMap.record.graph.links=[];
 await page.locator('#learning-data-file').setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(corrupt))});await waitText(page,'#data-backup-status','不一致');assert.deepEqual(await graph(page),before);assert.deepEqual(await snapshot(page),storage);
 const legacy={format:'elp-learning-data',version:2,records:{progress:{},events:[]}};await importFull(page,legacy);await waitText(page,'#data-backup-status','已导入');assert.deepEqual(await graph(page),before);
 const empty=await page.evaluate(async base=>{const graph=(await import('./src/star-map.mjs')).createStarMap(),id=crypto.randomUUID();return{...base,records:{...base.records,starMap:{format:'elp-star-map-backup',version:2,record:{format:'elp-star-map-state',version:1,graphId:id,headRevisionId:id,graph},history:[{id,graphId:id,parents:[],checkpoint:graph}]}}};},base);
 await importFull(page,empty);await waitText(page,'#data-backup-status','已导入');assert.equal((await graph(page)).graph.groups.length,0);
});

test('three-way preview propagates unilateral changes and retains merge ancestry after repeated imports', {timeout:60000}, async t=>{
 const {page}=await setup(t),base=await seed(page),incoming=await branch(page,base,'add-type');
 await page.evaluate(async()=>{const store=await(await import('./src/star-map-store.mjs')).openStarMapStore(),m=await import('./src/star-map.mjs'),current=await store.read();await store.commit(current.headRevisionId,g=>m.deleteStarLink(g,'link:base'));store.close();});
 await openMerge(page,incoming);assert.equal(await page.locator('#merge-confirm').isDisabled(),false);await confirmMerge(page);
 const merged=await exportFull(page);assert.equal(merged.records.starMap.record.graph.links.length,0);assert.ok(merged.records.starMap.record.graph.types.some(type=>type.id==='type:remote'));assert.ok(merged.records.starMap.history.some(revision=>revision.parents.length===2));
 await openMerge(page,incoming);await confirmMerge(page);assert.equal((await graph(page)).graph.links.length,0);
});

test('mobile conflict UI demands an explicit delete-modify decision and preserves both branches', {timeout:60000}, async t=>{
 const {page}=await setup(t,390),base=await seed(page),incoming=await branch(page,base,'change');
 await page.evaluate(async()=>{const store=await(await import('./src/star-map-store.mjs')).openStarMapStore(),m=await import('./src/star-map.mjs'),current=await store.read();await store.commit(current.headRevisionId,g=>m.deleteStarLink(g,'link:base'));store.close();});
 const before=await graph(page);await openMerge(page,incoming);assert.equal(await page.locator('#merge-confirm').isDisabled(),true);assert.deepEqual(await graph(page),before);
 if(process.env.STAR_SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.STAR_SCREENSHOT_DIR,'star-merge-mobile.png')});
 await chooseAll(page,'incoming');assert.equal(await page.locator('#merge-confirm').isDisabled(),false);assert.ok(await page.locator('#merge-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));await confirmMerge(page);
 const saved=await graph(page);assert.equal(saved.graph.links[0].id,'link:base');assert.equal(saved.graph.links[0].typeId,'type:antonym');
});

test('no shared history requires mode selection and cancellation or stale previews never write', {timeout:60000}, async t=>{
 const {page}=await setup(t),base=await seed(page),other=await page.evaluate(base=>{const next=structuredClone(base),id='unrelated-root';next.records.starMap.history=[{id,graphId:id,parents:[],checkpoint:next.records.starMap.record.graph}];next.records.starMap.record.graphId=id;next.records.starMap.record.headRevisionId=id;return next;},base);
 const before=await graph(page);await openMerge(page,other);assert.equal(await page.locator('#merge-confirm').isDisabled(),true);await page.locator('#merge-cancel').click();assert.deepEqual(await graph(page),before);
 await openMerge(page,other);await page.locator('#merge-star-mode').selectOption('additive');await page.locator('#merge-private-mode').selectOption('additive');await chooseAll(page);assert.equal(await page.locator('#merge-confirm').isDisabled(),false);
 await page.evaluate(()=>localStorage.setItem('elp-progress-v1','{"changed":{"seen":1}}'));await page.locator('#merge-confirm').click();await waitText(page,'#data-backup-status','预览期间变化');assert.equal(await page.locator('#merge-dialog').isVisible(),true);assert.deepEqual(await graph(page),before);
});

test('combined restore rolls back failures at every local key and graph commit', {timeout:90000}, async t=>{
 const {page}=await setup(t),base=await seed(page),incoming=await branch(page,base,'change');incoming.records.privateWords=[];
 const originalGraph=await graph(page),originalStorage=await snapshot(page);
 for(const key of ['elp-restore-journal-v1','elp-private-words-v1','elp-progress-v1','elp-events-v1','elp-quiz-mistakes-v1','elp-backup-lineage-v1','elp-daily-target-v1','elp-direction-v1','elp-direction-ratio-v1','elp-theme-v1','elp-library-weights-v1','elp-library-custom-weights-v1','idb']){
  await page.evaluate(key=>{window.oldSet=Storage.prototype.setItem;window.oldPut=IDBObjectStore.prototype.put;let failed=false;if(key==='idb')IDBObjectStore.prototype.put=function(...args){if(!failed&&this.name==='graphs'){failed=true;throw Error('fault-'+key);}return window.oldPut.apply(this,args);};else Storage.prototype.setItem=function(name,value){if(!failed&&name===key){failed=true;throw Error('fault-'+key);}return window.oldSet.call(this,name,value);};},key);
  // Ensure the target key actually changes so the recovery writer exercises it.
  const altered=structuredClone(incoming);altered.records.events=[{word:'vigorous',source:'cet6',timestamp:1700000000000,rating:'easy',mode:'learn',eventId:'new',deviceId:'test',localDay:'2023-11-15',timezoneOffsetMinutes:480}];altered.records.progress={'cet6:vigorous':{seen:2}};altered.records.quizMistakes={'cet6:vigorous':{word:'vigorous',source:'cet6',count:1}};altered.records.privateWords=[{word:'faultword',translations:[{translation:'测试'}]}];altered.settings={...altered.settings,dailyTarget:30,direction:'zh-en',directionRatio:10,theme:'night',weights:{cet6:3},customWeights:{cet6:3}};
  // Values can match defaults; inject on every write rather than optimizing away unchanged fields.
  page.once('dialog',dialog=>dialog.accept());
  await page.locator('#learning-data-file').setInputFiles({name:'fault.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(altered))});
  await waitText(page,'#data-backup-status','fault-'+key);
  assert.deepEqual(await graph(page),originalGraph,key);assert.deepEqual(await snapshot(page),originalStorage,key);
  await page.evaluate(()=>{Storage.prototype.setItem=window.oldSet;IDBObjectStore.prototype.put=window.oldPut;});
 }
});

test('startup completes or rolls back unified restore according to committed revision', {timeout:60000}, async t=>{
 const {page}=await setup(t);await seed(page);
 const before=await page.evaluate(()=>localStorage.getItem('elp-private-words-v1'));
 for(const committed of [false,true]){
  await page.evaluate(async({before,committed})=>{let revisionId='uncommitted';if(committed){const store=await(await import('./src/star-map-store.mjs')).openStarMapStore(),current=await store.read(),next=await store.commit(current.headRevisionId,g=>g);revisionId=next.headRevisionId;store.close();}const after=JSON.stringify([{word:'recovered',translations:[{translation:'恢复'}]}]),event={eventId:'recovery-event',timestamp:1700000000000,word:'vigorous',source:'cet6',rating:'easy',mode:'learn',localDay:'2023-11-15',timezoneOffsetMinutes:480,deviceId:'recovery'};localStorage.setItem('elp-restore-journal-v1',JSON.stringify({version:2,revisionId,before:[['elp-private-words-v1',before],['elp-events-v1',localStorage.getItem('elp-events-v1')]],after:[['elp-private-words-v1',after],['elp-events-v1',JSON.stringify([event])]]}));if(!committed)localStorage.setItem('elp-private-words-v1',after);},{before,committed});
  await page.reload();await ready(page);assert.equal(await page.evaluate(()=>localStorage.getItem('elp-restore-journal-v1')),null);if(committed)assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('elp-private-words-v1'))[0].word),'recovered');else assert.equal(await page.evaluate(()=>localStorage.getItem('elp-private-words-v1')),before);
  const exported=await exportFull(page);assert.equal(exported.records.events.length,committed?1:0);
 }
});

test('private rename conflicts are previewed without reviving the old spelling', {timeout:60000}, async t=>{
 const {page}=await setup(t);
 await page.locator('#manage-private-library').click();await page.locator('#private-word').fill('privatealpha');await page.locator('#private-meaning').fill('原释义');await page.locator('#private-word-save').click();await waitText(page,'#private-word-status','已保存');await page.locator('#private-library-close').click();
 const base=await exportFull(page);
 const incoming=await page.evaluate(async base=>{
  const payload=structuredClone(base),star=payload.records.starMap,id='incoming-private-edit',changed={...payload.records.privateWords[0],translations:[{translation:'另一设备编辑',type:''}],updatedAt:payload.records.privateWords[0].updatedAt+1};
  payload.records.privateWords=[changed];star.history.push({id,graphId:star.record.graphId,parents:[star.record.headRevisionId],changes:[],details:{kind:'private-words',privateWordsAfter:[changed]}});star.record.headRevisionId=id;return payload;
 },base);
 await page.locator('#manage-private-library').click();await page.locator('[data-private-edit="privatealpha"]').click();await page.locator('#private-word').fill('privatebeta');await page.locator('#private-word-save').click();await waitText(page,'#private-word-status','已保存');await page.locator('#private-library-close').click();
 await openMerge(page,incoming);assert.equal(await page.locator('#merge-confirm').isDisabled(),true);assert.match(await page.locator('#merge-star-preview').textContent(),/改名与编辑冲突/);await chooseAll(page,'local');await confirmMerge(page);
 assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('elp-private-words-v1')).map(word=>word.word)),['privatebeta']);
 const again=await exportFull(page);assert.ok(again.records.starMap.history.some(revision=>revision.parents.length===2));
});

test('group removal versus new association requires a structural choice before writing', {timeout:60000}, async t=>{
 const {page}=await setup(t),base=await seed(page);
 await page.evaluate(async()=>{const store=await(await import('./src/star-map-store.mjs')).openStarMapStore(),m=await import('./src/star-map.mjs'),current=await store.read();await store.commit(current.headRevisionId,g=>m.deleteStarLink(g,'link:base'));store.close();});
 const isolated=await exportFull(page),incoming=await page.evaluate(async base=>{
  const payload=structuredClone(base),star=payload.records.starMap,m=await import('./src/star-map.mjs'),{graphChanges}=await import('./src/star-map-store.mjs'),previous=star.record.graph,next=m.addStarLink(previous,{source:'cet6',word:'vigorous'},{source:'cet6',word:'energetic'},'type:antonym','link:new-related'),id='incoming-group-related';star.history.push({id,graphId:star.record.graphId,parents:[star.record.headRevisionId],changes:graphChanges(previous,next)});star.record={...star.record,headRevisionId:id,graph:next};return payload;
 },isolated);
 await page.evaluate(async()=>{const store=await(await import('./src/star-map-store.mjs')).openStarMapStore(),m=await import('./src/star-map.mjs'),current=await store.read();await store.commit(current.headRevisionId,g=>m.removeIsolatedStarGroup(g,'group:vigorous'));store.close();});
 const before=await graph(page);await openMerge(page,incoming);assert.match(await page.locator('#merge-star-preview').textContent(),/移除词群与关联变化冲突/);assert.equal(await page.locator('#merge-confirm').isDisabled(),true);assert.deepEqual(await graph(page),before);await chooseAll(page,'incoming');await confirmMerge(page);assert.equal((await graph(page)).graph.groups.length,2);assert.equal((await graph(page)).graph.links[0].id,'link:new-related');
});
