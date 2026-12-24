const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const html = fs.readFileSync(require.resolve('../app/widgets/mapping/index.html'), 'utf8');
const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;

async function widget({enabled=false, repo='example/demo', issueCount=0}={}) {
  const elements={},calls=[];
  for(const name of ['status','health','mode','run','result','reset','clear','confirm']) {
    elements[name]={disabled:true,hidden:true,textContent:'',checked:false,handlers:{},
      addEventListener(event,fn){this.handlers[event]=fn;}};
  }
  const host={
    async fetchApp(endpoint, input){
      calls.push({endpoint,input});
      if(endpoint==='mapping/status')return {ok:true,project:'DEMO',repo,enabled,mapped:0};
      if(endpoint==='mapping/verify-map')return {ok:true,mapped:input.body.rows.length,examples:[],skipped:[]};
      if(endpoint==='mapping/clear-map')return {ok:true,mapped:0};
      throw Error('unexpected endpoint');
    },
    async fetchYouTrack(endpoint,{query}){
      calls.push({endpoint,query});
      const start=query.$skip,end=Math.min(issueCount,start+query.$top);
      return Array.from({length:Math.max(0,end-start)},(_,k)=>({
        id:'id-'+(start+k+1),idReadable:'DEMO-'+(start+k+1),
        externalIssue:{url:'https://github.com/example/demo/issues/'+(start+k+1)}
      }));
    }
  };
  await new AsyncFunction('document','YTApp',script)({getElementById:name=>elements[name]}, {register:async()=>host});
  return {elements,calls};
}
test('виджет только читает статус при открытии; с активной записью сверка недоступна',async()=>{
  const a=await widget({enabled:true});
  assert.equal(a.calls.length,1);assert.equal(a.elements.run.disabled,true);
  assert.equal(a.elements.reset.hidden,true);
});
test('постраничная сверка, включая ровно 750 элементов',async()=>{
  const a=await widget({issueCount:750});
  await a.elements.run.handlers.click();
  const post=a.calls.find(c=>c.endpoint==='mapping/verify-map');
  assert.equal(post.input.body.rows.length,750);
  assert.match(a.elements.result.textContent,/Подтверждено: 750/);
  const pages=a.calls.filter(c=>c.endpoint==='issues');
  assert.match(pages[0].query.query,/project: \{DEMO\}/);
  assert.equal(pages.at(-1).query.$skip+pages.at(-1).query.$top,751);
});
test('751 задача не отправляется для записи карты',async()=>{
  const a=await widget({issueCount:751});
  await a.elements.run.handlers.click();
  assert.equal(a.calls.some(c=>c.endpoint==='mapping/verify-map'),false);
  assert.match(a.elements.result.textContent,/Более 750 задач/);
});
test('сброс требует подтверждения и не выполняется при открытии виджета',async()=>{
  const a=await widget();
  assert.equal(a.elements.clear.disabled,true);
  await a.elements.clear.handlers.click();
  assert.equal(a.calls.some(c=>c.endpoint==='mapping/clear-map'),false);
  a.elements.confirm.checked=true;a.elements.confirm.handlers.change();
  assert.equal(a.elements.clear.disabled,false);
  await a.elements.clear.handlers.click();
  assert.equal(a.calls.find(c=>c.endpoint==='mapping/clear-map').input.body.confirm,true);
  assert.match(a.elements.result.textContent,/Карта очищена/);
});
