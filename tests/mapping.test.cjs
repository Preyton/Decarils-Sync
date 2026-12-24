const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs'), vm=require('node:vm');
const repos=require('../app/repos'), merge=require('../app/merge');
const source=fs.readFileSync(require.resolve('../app/mapping.js'),'utf8');
const body='Test\n## Acceptance criteria\n- [ ] One';
const project = () => ({key:'TEST',extensionProperties:{verifiedGithubMap:''}});
const local = (p, key='TEST-1', o={}) => ({
  id:key,project:p,created:123,numberInProject:Number(key.split('-').pop()),
  isReported:true,summary:'Title',description:body,isVisibleTo:()=>true,
  permittedGroup:null,permittedGroups:{isNotEmpty:()=>false},permittedUsers:{isNotEmpty:()=>false},...o
});
const remote = (n=7, o={}) => ({number:n,id:n+100,title:'Title',body,...o});
const url = n => 'https://github.com/example/demo/issues/'+n;

function fixture(options={}) {
  const p=project(), existing=options.previous || '';
  p.extensionProperties.verifiedGithubMap=existing;
  const settings={repository:'example/demo',enabled:false,...options.settings};
  const items=options.items ? options.items(p) : {'TEST-1':local(p)};
  let report,code=200,reads=0;
  const exp={};
  vm.runInNewContext(source,{require:(id)=>id.includes('entities')?{Issue:{findById:k=>items[k]}}:
    id==='./repos'?repos:id==='./merge'?merge:id==='./journal'?{get(){return {last:null,problems:{}}}}:{listRepo:()=>{reads++;return options.remote===undefined?{7:remote()}:options.remote;}},
    exports:exp});
  const ctx={project:p,currentUser:{hasPermission:k=>options.admin!==false&&['UPDATE_PROJECT','READ_ISSUE'].includes(k)},
    settings,request:{json:()=>options.body||({rows:options.rows||[{key:'TEST-1',url:url(7)}]})},
    response:{set code(v){code=v;},json(v){report=v;}}};
  const handlers=exp.httpHandler.endpoints;
  handlers.find(e=>e.method===(options.method||'POST')&&(!options.path||e.path===options.path)).handle(ctx);
  return {code,report,reads,map:p.extensionProperties.verifiedGithubMap};
}
test('создаёт карту только совпадающих связанных задач',()=>{
  const x=fixture();assert.equal(x.code,200);assert.equal(x.report.mapped,1);
  assert.deepEqual(JSON.parse(x.map),{repo:'example/demo',rows:{'TEST-1':{
    url:url(7),githubId:107,issueIdentity:'TEST-1:123'}}});
});
test('GET status не читает и не перезаписывает ничего',()=>{
  const x=fixture({method:'GET',previous:'before'});
  assert.equal(x.reads,0);assert.equal(x.map,'before');
});
test('без права администрирования и при активной записи изменений нет',()=>{
  for(const x of [fixture({admin:false,previous:'before'}),fixture({settings:{enabled:true},previous:'before'})]){
    assert.notEqual(x.code,200);assert.equal(x.reads,0);assert.equal(x.map,'before');
  }
});
test('новая несовпадающая задача, PR, чужой URL, чужой проект, закрытая видимость — не связывать',()=>{
  const specimens = [
    {remote:{7:remote(7,{body:'different'})}},
    {remote:{7:remote(7,{pull_request:{}})}},
    {rows:[{key:'TEST-1',url:'https://github.com/example/other/issues/7'}]},
    {items:p=>({'TEST-1':local({key:'OTHER'})})},
    {items:p=>({'TEST-1':local(p,'TEST-1',{isVisibleTo:()=>false})})},
    {items:p=>({'TEST-1':local(p,'TEST-1',{permittedGroups:{isNotEmpty:()=>true}})})}
  ];
  for(const options of specimens){
    const x=fixture({...options,previous:'before'});
    assert.notEqual(x.code,200);assert.equal(x.map,'before');
  }
});
test('ранее доказанная связь допускает расхождение текста, но не переиспользованный ID',()=>{
  const previous=fixture().map;
  const altered=fixture({previous,remote:{7:remote(7,{body:'changed'})}});
  assert.equal(altered.report.mapped,1);
  const replaced=fixture({previous,remote:{7:remote(7,{id:808,body:'changed'})}});
  assert.equal(replaced.code,409);assert.equal(replaced.map,previous);
  const sameTextReplaced=fixture({previous,remote:{7:remote(7,{id:808})}});
  assert.equal(sameTextReplaced.code,409);assert.equal(sameTextReplaced.map,previous);
});
test('дубли и неполное чтение блокируют замену целиком',()=>{
  const previous=fixture().map;
  const duplicate=fixture({previous,items:p=>({'TEST-1':local(p),'TEST-2':local(p,'TEST-2')}),
    rows:[{key:'TEST-1',url:url(7)},{key:'TEST-2',url:url(7)}]});
  assert.equal(duplicate.code,409);assert.equal(duplicate.map,previous);
  const incomplete=fixture({previous,remote:null});
  assert.equal(incomplete.code,502);assert.equal(incomplete.map,previous);
});

test('очистка карты только при выключенной записи с явным подтверждением',()=>{
  const previous=fixture().map;
  for (const options of [{body:{confirm:false}},{body:{confirm:true},settings:{enabled:true}},{body:{confirm:true},admin:false}]) {
    const x=fixture({previous,path:'clear-map',...options});
    assert.notEqual(x.code,200);assert.equal(x.map,previous);assert.equal(x.reads,0);
  }
  const done=fixture({previous,path:'clear-map',body:{confirm:true}});
  assert.equal(done.code,200);assert.equal(done.map,'');assert.equal(done.reads,0);
});
