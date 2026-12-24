const assert = require('node:assert/strict');
const { test } = require('node:test');
const vm = require('node:vm'), fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../app/sync.js'),'utf8');
const m = require('../app/merge'), repos = require('../app/repos');
const old = 'Тестовая задача\n## Критерии приёмки\n- [ ] One\n- [x] Two\n';
const checked = old.replace('[ ] One', '[x] One');

function run({oldBody=old,newBody=old,remoteBody=old,oldTitle='T',newTitle='T',
  remoteTitle='T',second=null,settings={},mutate=null,closed=false,reopened=false,remoteState='open'}={}) {
  const payloads=[],comments=[],remote={body:remoteBody,title:remoteTitle,state:remoteState,updated_at:'a'},store={};
  let reads=0;
  let target={repo:'example/demo',number:1,id:100};
  const user={login:'test-user'};
  const r={...repos,target:()=>target};
  const gh={canSync:ctx=>ctx.settings.enabled === true && !!target,
    request:()=>{reads++;return reads>1&&second?second:remote;},
    update:(ctx,p)=>{payloads.push(p);return true;}};
  const exp={};
  vm.runInNewContext(source,{require:(id)=>id.includes('entities')?{Issue:{onChange:r=>r}}:
    id==='./github'?gh:id==='./repos'?r:id==='./source'?{}:id==='./journal'?{record(){}}:id==='./state'?require('../app/state'):m,exports:exp,console:{warn(){},log(){}}});
  const fieldBefore={isResolved:reopened,name:reopened?'Closed':'Open'}, fieldAfter={isResolved:closed,name:closed?'Closed':'Open'};
  const issue={description:newBody,summary:newTitle,comments,project:{findFieldByName:n=>n==='State'?{name:'State',typeName:'state[1]'}:null},fields:{State:fieldAfter,isChanged:n=>n==='State'&&(closed||reopened),oldValue:()=>fieldBefore},addComment:t=>comments.push({text:t}),
    isChanged:n=>n==='description'?oldBody!==newBody:oldTitle!==newTitle,
    oldValue:n=>n==='description'?oldBody:oldTitle,becomesResolved:false,becomesUnresolved:false,isResolved:false};
  const ctx={issue,currentUser:user,settings:{enabled:true,syncText:true,syncState:false,...settings},
    store:(k,v)=>store[k]=v,load:k=>store[k],invokeAsync:n=>{ctx.scheduled=n;}};
  if(exp.rule.guard(ctx))exp.rule.action(ctx);
  if(mutate)mutate(ctx, x=>{target=x;});
  if(ctx.scheduled)exp.rule.asyncFunctions[ctx.scheduled](ctx);
  return {payloads,comments,reads};
}

test('галочка и повторный импорт — одна запись', () => {
  assert.equal(run({newBody:checked}).payloads[0].body,checked);
  assert.equal(run({newBody:checked,remoteBody:checked}).payloads.length,0);
});
test('текст и заголовок; конфликт; запрет текстового режима', () => {
  assert.equal(run({newBody:old.replace('Тестовая задача','Новый текст')}).payloads[0].body,
    old.replace('Тестовая задача','Новый текст'));
  assert.equal(run({newBody:'text changed',remoteBody:'remote changed'}).comments.length,1);
  assert.equal(run({newBody:'text changed',settings:{syncText:false}}).payloads.length,0);
  assert.equal(run({newTitle:'Title changed'}).payloads[0].title,'Title changed');
  assert.equal(run({newTitle:'Title changed',remoteTitle:'Concurrent title'}).comments.length,1);
});
test('параллельная правка и устаревшие локальные данные не отправляются', () => {
  assert.equal(run({newBody:checked,second:{body:old+'new remote',title:'T',state:'open',updated_at:'b'}}).payloads.length,0);
  assert.equal(run({newBody:checked.replace('Тестовая задача','Text'),
    mutate:ctx=>{ctx.issue.description+='later';}}).payloads.length,0);
});
test('старое событие не отправляется в новый репозиторий и под новым пользователем', () => {
  assert.equal(run({newBody:checked,mutate:(ctx,setTarget)=>setTarget({repo:'example/other',number:1,id:100})}).reads,0);
  assert.equal(run({newBody:checked,mutate:ctx=>{ctx.currentUser.login='another-user';}}).reads,0);
  assert.equal(run({newBody:checked,mutate:ctx=>{ctx.settings.enabled=false;}}).reads,0);
  assert.equal(run({newBody:checked,settings:{enabled:false}}).reads,0);
});
test('состояние: только явное закрытие со всеми критериями, затем открытие', () => {
  assert.equal(run({closed:true,settings:{syncState:true}}).payloads.length,0);
  assert.equal(run({closed:true,newBody:checked,settings:{syncState:true}}).payloads[0].state,'closed');
  assert.equal(run({oldBody:checked,newBody:checked,closed:true,remoteBody:old,settings:{syncState:true}}).payloads.length,0);
  assert.equal(run({oldBody:checked,newBody:checked,closed:true,remoteBody:checked,settings:{syncState:true}}).payloads[0].state,'closed');
  assert.equal(run({reopened:true,remoteState:'closed',settings:{syncState:true}}).payloads[0].state,'open');
  assert.equal(run({closed:true,newBody:checked}).payloads[0].state,undefined);
});
