const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs'),vm=require('node:vm');
const repos=require('../app/repos'),merge=require('../app/merge'),journal=require('../app/journal');
const body='## Критерии приёмки\n- [ ] Выдры';
const updated=body.replace('[ ]','[x]');
const repo='example/demo', ghUrl='https://github.com/'+repo+'/issues/8';
function fixture() {
  const project={key:'TEST',extensionProperties:{verifiedGithubMap:'',syncJournal:''}};
  const notices=[],comments=[],requests=[];
  const issue={id:'TEST-2',project,numberInProject:2,created:123,isReported:true,
    url:'https://demo.youtrack.cloud/issue/TEST-2/Example',description:updated,summary:'Otters',
    permittedGroup:null,permittedGroups:{isNotEmpty:()=>false},permittedUsers:{isNotEmpty:()=>false},
    isVisibleTo:()=>true,isChanged:p=>p==='description',oldValue:()=>body,
    comments,addComment:text=>comments.push({text})};
  const ctx={issue,project,currentUser:{login:'user',hasPermission:()=>true,isInGroup:()=>true,
    notify:(...p)=>notices.push(p)},
    settings:{enabled:true,autoLink:true,repository:repo,writerGroup:'group',syncText:true,youTrackReadToken:'fake-yt',
      sharedGithubToken:'fake-gh',sharedGithubRepositories:'TEST=example/demo'},
    store:(k,v)=>ctx.saved=v,load:()=>ctx.saved,invokeAsync:()=>ctx.queued=true};
  return {ctx,notices,comments,requests};
}
const sourceCode=fs.readFileSync(require.resolve('../app/source.js'),'utf8');
function sourceFor(x, override) {
  const reply={id:'3-222',idReadable:'TEST-2',created:123,project:{shortName:'TEST'},externalIssue:{url:ghUrl},...override};
  const module={exports:{}};
  class Connection {
    constructor(url){ x.requests.push(['connect',url]); }
    bearerAuth(v){x.requests.push(['auth',v]);}
    addHeader(){}
    getSync(path){x.requests.push(['get',path]);return {code:200,response:JSON.stringify(reply)};}
  }
  vm.runInNewContext(sourceCode,{require:id=>id.includes('http')?{Connection}:repos,module,encodeURIComponent});
  return module.exports;
}
test('штатная ссылка читается только с собственного YouTrack и отдельным токеном',()=>{
  let x=fixture();let out=sourceFor(x).read(x.ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(out)),{ok:true, source:{repo,number:8}});
  assert.equal(x.requests[0][1],'https://demo.youtrack.cloud');
  assert.equal(x.requests[1][1],'fake-yt');
  assert.match(x.requests[2][1],/^\/api\/issues\/TEST-2\?fields=/);
  for(const override of [{idReadable:'TEST-3'},{created:124},{project:{shortName:'OTHER'}},
    {externalIssue:null},{externalIssue:{url:'https://github.com/example/other/issues/8'}},
    {externalIssue:{url:'https://github.com/example/demo/pull/8'}}]){
    x=fixture();assert.equal(sourceFor(x,override).read(x.ctx).ok,false);
  }
  x=fixture();x.ctx.issue.url='https://demo.youtrack.cloud@evil.invalid/issue/TEST-2';
  assert.equal(sourceFor(x).read(x.ctx).ok,false);assert.equal(x.requests.length,0);
});
test('общий GitHub-токен ограничен точной парой проект—репозиторий',()=>{
  const {ctx}=fixture();
  assert.equal(repos.sharedAllowed(ctx),true);
  ctx.settings.sharedGithubRepositories='OTHER=example/demo';assert.equal(repos.sharedAllowed(ctx),false);
  ctx.settings.sharedGithubRepositories='TEST=example/demo, TEST=example/other';assert.equal(repos.sharedAllowed(ctx),false);
  ctx.settings.sharedGithubRepositories='TEST=example/other';assert.equal(repos.sharedAllowed(ctx),false);
});
function run(x, override, remoteBody=body, mutate) {
  const payloads=[],exports={};
  const gh={canSync:c=>c.settings.enabled&&!!repos.target(c),
    lookup:()=>({number:8,id:88,html_url:ghUrl,title:'Otters',body:remoteBody,state:'open',updated_at:'a'}),
    request:()=>({number:8,id:88,title:'Otters',body:remoteBody,state:'open',updated_at:'a'}),
    update:(ctx,p)=>{payloads.push(p);return true;}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../app/sync.js'),'utf8'),{
    require:id=>id.includes('entities')?{Issue:{onChange:r=>r}}:
      id==='./github'?gh:id==='./repos'?repos:id==='./merge'?merge:id==='./journal'?journal:id==='./state'?require('../app/state'):sourceFor(x,override),
    exports,console:{log(){},warn(){}}});
  if(exports.rule.guard(x.ctx))exports.rule.action(x.ctx);
  if(mutate)mutate(x.ctx);
  if(x.ctx.queued)exports.rule.asyncFunctions.syncAfterCommit(x.ctx);
  return payloads;
}
test('новая задача при первой галочке автоматически связывается и пишет в GitHub',()=>{
  const x=fixture();
  assert.deepEqual(JSON.parse(JSON.stringify(run(x))),[{body:updated}]);
  assert.equal(repos.target(x.ctx).id,88);
  assert.equal(journal.get(x.ctx.project,repo).last.ok,true);
});
test('ошибка источника, конфликт текста и дубликат не создают связь и не пишут',()=>{
  for (const [override,remote] of [[{externalIssue:null},body],[undefined,'Другой текст']]){
    const x=fixture();assert.equal(run(x,override,remote).length,0);
    assert.equal(repos.target(x.ctx),null);assert.equal(x.notices.length,1);
    assert.equal(journal.get(x.ctx.project,repo).last.ok,false);
  }
  const x=fixture();
  x.ctx.project.extensionProperties.verifiedGithubMap=JSON.stringify({repo,rows:{'TEST-1':{url:ghUrl,githubId:88,issueIdentity:'TEST-1:456'}}});
  assert.equal(run(x).length,0);assert.equal(repos.target(x.ctx),null);
  assert.deepEqual(Object.keys(repos.readMap(x.ctx.project,repo)),['TEST-1']);
});
test('отключение, смена репозитория и отсутствие права отменяют отложенное событие',()=>{
  for(const mutate of [ctx=>{ctx.settings.enabled=false;},ctx=>{ctx.settings.repository='example/other';},ctx=>{ctx.currentUser.isInGroup=()=>false;}]){
    const x=fixture();assert.equal(run(x,undefined,body,mutate).length,0);assert.equal(x.requests.length,0);
  }
});
test('повтор одного предупреждения не дублирует уведомления; успех очищает список',()=>{
  const x=fixture(); journal.record(x.ctx,'Ошибка'); journal.record(x.ctx,'Ошибка');
  assert.equal(x.notices.length,1); assert.equal(Object.keys(journal.get(x.ctx.project,repo).problems).length,1);
  journal.record(x.ctx,null); assert.equal(Object.keys(journal.get(x.ctx.project,repo).problems).length,0);
});
