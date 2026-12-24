const assert = require('node:assert/strict');
const { test } = require('node:test');
const r = require('../app/repos');

function fixture() {
  const p = {key:'DEMO',extensionProperties:{verifiedGithubMap:JSON.stringify({
    repo:'example/demo', rows:{'DEMO-15':{
      url:'https://github.com/example/demo/issues/72',githubId:100,issueIdentity:'DEMO-15:1000'
    }}
  })}};
  return {
    settings:{repository:'example/demo',enabled:true,writerGroup:'Sync writers'},
    currentUser:{login:'test-user',hasPermission:p=>['UPDATE_PROJECT','READ_ISSUE','UPDATE_ISSUE'].includes(p),
      isInGroup:g=>g==='Sync writers'},
    issue:{id:'DEMO-15',created:1000,numberInProject:15,isReported:true,project:p,
      permittedGroup:null,permittedGroups:{isNotEmpty:()=>false},permittedUsers:{isNotEmpty:()=>false},
      isVisibleTo:()=>true},
    project:p
  };
}

test('корректный маршрутизатор работает без частных настроек', () => {
  const ctx=fixture();
  assert.deepEqual(r.target(ctx),{repo:'example/demo',number:72,id:100});
  assert.deepEqual(r.fromUrl('EXAMPLE/DEMO','https://github.com/example/demo/issues/72/'),
    {repo:'EXAMPLE/DEMO',number:72});
});

test('другой репозиторий, PR и сторонний домен запрещены', () => {
  const repo='example/demo';
  for (const url of [
    'https://github.com/example/other/issues/72',
    'https://github.com/example/demo/pull/72',
    'https://github.com.evil.invalid/example/demo/issues/72',
    'http://github.com/example/demo/issues/72',
    'https://github.com/example/demo/issues/72?x=1',
    'https://github.com/example/demo/issues/9007199254740992'
  ]) assert.equal(r.fromUrl(repo,url),null,url);
  for (const bad of ['', 'https://github.com/example/demo','example/..','../repo','org/repo#x','org/repo/path'])
    assert.equal(r.repository({repository:bad}),null);
});

test('связь не переживает подмену задачи и смену проекта', () => {
  let ctx=fixture(); ctx.issue.id='DEMO-16'; assert.equal(r.target(ctx),null);
  ctx=fixture(); ctx.issue.created++; assert.equal(r.target(ctx),null);
  ctx=fixture(); ctx.settings.repository='example/other'; assert.equal(r.target(ctx),null);
  ctx=fixture(); ctx.issue.numberInProject=16; assert.equal(r.target(ctx),null);
  ctx=fixture(); ctx.issue.isReported=false; assert.equal(r.target(ctx),null);
});
test('право YouTrack и доверенная группа обязательны', () => {
  let ctx=fixture(); ctx.currentUser.isInGroup=()=>false;
  assert.equal(r.target(ctx),null);
  ctx=fixture(); ctx.currentUser.hasPermission=()=>false;
  assert.equal(r.target(ctx),null); assert.equal(r.mappingAdmin(ctx),false);
  ctx=fixture(); ctx.settings.writerGroup=''; assert.equal(r.target(ctx),null);
  ctx=fixture(); ctx.issue.isVisibleTo=()=>false; assert.equal(r.target(ctx),null);
});
test('ограниченная видимость запрещает отправку', () => {
  let ctx=fixture(); ctx.issue.permittedGroup={name:'restricted'}; assert.equal(r.target(ctx),null);
  ctx=fixture(); ctx.issue.permittedGroups.isNotEmpty=()=>true; assert.equal(r.target(ctx),null);
  ctx=fixture(); ctx.issue.permittedUsers.isNotEmpty=()=>true; assert.equal(r.target(ctx),null);
  ctx=fixture(); delete ctx.issue.permittedUsers; assert.equal(r.target(ctx),null);
});
test('повреждённая или отсутствующая карта означает отказ', () => {
  let ctx=fixture(); ctx.project.extensionProperties.verifiedGithubMap='invalid';
  assert.equal(r.target(ctx),null);
  ctx=fixture(); ctx.project.extensionProperties.verifiedGithubMap=JSON.stringify({'DEMO-15':{}});
  assert.equal(r.target(ctx),null);
});
module.exports = { fixture };
