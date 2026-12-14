import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as duplicate from './duplicate-check.mjs';
import * as merging from './duplicate-merge.mjs';
import * as areas from './areas.mjs';
import * as parser from './exam-parser.mjs';

function harness(){
  const elements = new Map();
  function element(id){
    if(!elements.has(id)) elements.set(id, {value:'',innerHTML:'',textContent:'',style:{},disabled:false,children:[],
      classList:{add(){},remove(){},toggle(){}}, addEventListener(type, fn){this[type]=fn;},
      querySelectorAll(){return this.children.filter(c=>c.onclick);},setAttribute(){},append(...nodes){this.children.push(...nodes);},replaceChildren(){this.children=[];}});
    return elements.get(id);
  }
  const state={rows:[],writes:[],failRead:false,failWriteAt:0};
  const fileReaders={ymd:d=>d.toISOString().slice(0,10),todayStr:()=>new Date().toISOString().slice(0,10),getFileModifiedDates:async()=>({saved:'',inner:''}),ocrPdfText:async()=>'',extractPdfText:async()=>'',extractDocxText:async()=>''};
  const context=vm.createContext({...duplicate, ...merging, ...areas, ...parser, ...fileReaders, console, window:{}, setTimeout(fn){fn();}, alert(){},confirm:()=>true,crypto:{randomUUID:()=> 'test-token'},
    firebaseConfig:{},initializeApp:()=>({}),getAuth:()=>({}),getFirestore:()=>({}),onAuthStateChanged(){},
    initDelivery:()=>({start(){},stop(){},show(){},newFromQuestions(){},confirmLeave:()=>true}),deleteDoc:async()=>{},updateDoc:async()=>{},onSnapshot:()=>()=>{},getDoc:async()=>({exists:()=>false}),
    collection:()=>({}),doc:(_db,_col,id)=>id,
    getDocsFromServer:async()=>{if(state.failRead) throw Error('offline'); return {docs:state.rows.map(q=>({id:q.id,data:()=>{const {id,...data}=q; return data;}}))};},
    setDoc:async(id,data)=>{if(state.failWriteAt && state.writes.length+1===state.failWriteAt) throw Error('write failed'); state.writes.push(data);state.rows.push(data);},
    runTransaction:async(_db,fn)=>{
      const writes=[];
      await fn({get:async id=>{const q=state.rows.find(x=>x.id===id);return {exists:()=>!!q,data:()=>q};},update:(id,patch)=>writes.push({id,patch})});
      if(state.failTransaction) throw Error('transaction failed');
      for(const {id,patch} of writes) Object.assign(state.rows.find(q=>q.id===id),patch);
    },
    document:{getElementById:element,querySelectorAll:()=>[],querySelector:()=>null,addEventListener(){},createElement:()=>element(Symbol())}
  });
  const source=fs.readFileSync(new URL('./app.js',import.meta.url),'utf8').replace(/\r\n/g,'\n').replace(/^import[\s\S]*?from\s+"[^"]+";\n/gm,'');
  vm.runInContext(source,context);
  vm.runInContext('renderTable = ()=>{};',context);
  return {state,element,run:code=>vm.runInContext(code,context)};
}
const item={domain:'의사소통능력',stem:'다음 설명에서 조직의 의사소통 방법으로 가장 적절한 것은?',passage:'',choices:['상대방의 의견을 끝까지 듣는다','상대방의 말을 중간에 끊는다'],answer:'1',difficulty:'중'};
test('single upload refuses to write when the existing collection cannot load',async()=>{
  const h=harness(); h.state.failRead=true;h.element('f_stem').value=item.stem;
  await h.element('checkAndUpload').click();
  assert.equal(h.state.writes.length,0);
  assert.match(h.element('checkResult').textContent,/중단/);
  assert.equal(h.element('checkAndUpload').disabled,false);
});
test('audit merge and persistent recovery preserve original content and usage',async()=>{
  const h=harness();
  h.state.rows=[{...item,id:'COM-0001',usageLog:[{institution:'학교A'}]},{...item,id:'COM-0002',usageLog:[{institution:'학교B'}]}];
  await h.element('scanDuplicates').click();
  const row=h.element('duplicateAudit').children[1];
  const actions=row.children.at(-2);
  await actions.children[0].onclick();
  assert.equal(h.state.rows[1].deleted,true);
  assert.equal(h.state.rows[0].usageLog.length,2);
  assert.equal(h.state.rows[1].stem,item.stem);
  await h.element('restoreDuplicates').click();
  const archive=h.element('duplicateAudit').children[1];
  await archive.children[1].onclick();
  assert.equal(h.state.rows[1].deleted,false);
  assert.equal(h.state.rows[0].usageLog.length,2);
});
test('failed transaction changes neither question',async()=>{
  const h=harness();
  h.state.rows=[{...item,id:'COM-0001',usageLog:[]},{...item,id:'COM-0002',usageLog:[{institution:'학교B'}]}];
  h.state.failTransaction=true;
  await h.element('scanDuplicates').click();
  await h.element('duplicateAudit').children[1].children.at(-2).children[0].onclick();
  assert.equal(h.state.rows[0].usageLog.length,0);
  assert.equal(h.state.rows[1].deleted,undefined);
});
test('content changed after audit is not merged using a stale comparison',async()=>{
  const h=harness();h.state.rows=[{...item,id:'COM-0001'},{...item,id:'COM-0002'}];
  await h.element('scanDuplicates').click();
  h.state.rows[1].stem='변경된 문제';
  await h.element('duplicateAudit').children[1].children.at(-2).children[0].onclick();
  assert.equal(h.state.rows[1].deleted,undefined);
});
test('archived question IDs are not reused by new uploads',async()=>{
  const h=harness();h.state.rows=[{...item,id:'COM-0010',deleted:true}];
  await h.run('refreshQuestions()');
  assert.equal(h.run('nextIdFor("의사소통능력")'),'COM-0011');
});
test('batch rechecks server data added after preview, including documents without an id field',async()=>{
  const h=harness();h.state.rows=[{...item,id:'COM-0088'}];
  h.run('batchParsed = '+JSON.stringify([{...item,_dup:false}]));
  await h.element('registerAllOk').click();
  assert.equal(h.state.writes.length,0);
  assert.match(h.element('batchResult').innerHTML,/중복 의심 1개/);
});
test('batch duplicates are skipped even before live snapshot delivery',async()=>{
  const h=harness(); h.run('batchParsed = '+JSON.stringify([item,item]));
  await h.element('registerAllOk').click();
  assert.equal(h.state.writes.length,1);
});
test('retry after partial failure does not register completed entries twice',async()=>{
  const h=harness();h.state.failWriteAt=2;
  const other={...item,stem:'직렬 회로에 흐르는 전류의 크기는 얼마인가?',choices:['3암페어','8암페어']};
  h.run('batchParsed = '+JSON.stringify([item,other]));
  await h.element('registerAllOk').click();
  assert.equal(h.state.writes.length,1);
  h.state.failWriteAt=0;
  await h.element('registerAllOk').click();
  assert.equal(h.state.writes.length,2);
  assert.notEqual(h.state.writes[0].id,h.state.writes[1].id);
});
