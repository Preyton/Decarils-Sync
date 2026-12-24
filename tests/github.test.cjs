const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs=require('node:fs'), vm=require('node:vm');
const repos=require('../app/repos');
const code=fs.readFileSync(require.resolve('../app/github.js'),'utf8');

function fake({reply={id:100,number:4,title:'T',body:'body',state:'open'},status=200,settings={},target={id:100,repo:'example/demo',number:4}}={}) {
  const calls=[];
  class Connection {
    constructor(url){ calls.push(['connect',url]); }
    bearerAuth(value){ calls.push(['auth',value==='SYNTHETIC_TEST_VALUE']); }
    addHeader(){}
    getSync(path){ calls.push(['get',path]);return {code:status,response:JSON.stringify(reply)};}
    patchSync(path,opts,payload){ calls.push(['patch',path,JSON.parse(payload)]);return {code:status,response:JSON.stringify(reply)};}
  }
  const box={exports:{}};
  vm.runInNewContext(code,{require:id=>id.includes('http')?{Connection}:
    {...repos,target:()=>target,mappingAdmin:()=>true},module:box,console:{log(){},warn(){}}});
  return {api:box.exports,ctx:{settings:{repository:'example/demo',githubToken:'SYNTHETIC_TEST_VALUE',enabled:true,syncText:true,syncState:true,...settings}},calls};
}
test('внешний клиент обращается только к GitHub API и правильной задаче',()=>{
  let x=fake(); assert.equal(x.api.request(x.ctx).id,100);
  assert.deepEqual(x.calls,[['connect','https://api.github.com'],['auth',true],['get','/repos/example/demo/issues/4']]);
  x=fake({reply:{id:99,number:4}});assert.equal(x.api.request(x.ctx),null);
  x=fake({reply:{id:100,number:5}});assert.equal(x.api.request(x.ctx),null);
  x=fake({reply:{id:100,number:4,pull_request:{}}});assert.equal(x.api.request(x.ctx),null);
});
test('ошибка, неправильный ответ и отсутствие разрешения не считаются успехом',()=>{
  let x=fake({status:403});assert.equal(x.api.request(x.ctx),null);
  x=fake({settings:{enabled:false}});assert.equal(x.api.update(x.ctx,{body:'body'}),false);assert.equal(x.calls.length,0);
  x=fake({settings:{syncText:false}});assert.equal(x.api.update(x.ctx,{title:'T'}),false);
  x=fake({settings:{syncState:false}});assert.equal(x.api.update(x.ctx,{state:'open'}),false);
  x=fake();assert.equal(x.api.update(x.ctx,{labels:['new']}),false);
  assert.equal(x.api.update(x.ctx,{body:'unexpected'}),false);
  assert.equal(x.api.update(x.ctx,{body:'body'}),true);
});
test('карту читаем только по настроенному репозиторию',()=>{
  const x=fake({reply:[{id:100,number:4},{id:101,number:5,pull_request:{}}]});
  assert.equal(x.api.listRepo(x.ctx,'example/other'),null);
  const result=x.api.listRepo(x.ctx,'example/demo');
  assert.equal(result[4].id,100);assert.equal(result[5],undefined);
});
