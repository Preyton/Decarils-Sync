const assert=require('node:assert/strict');
const {test}=require('node:test');
const s=require('../app/state');
function fixture({changed='State',before='Open',after='Closed',config='',custom=false}={}) {
  const fields={State:{name:'State',typeName:'state[1]'},Stage:{name:'Stage',typeName:'state[1]'},Custom:{name:'Custom',typeName:'state[1]'}};
  const value=n=>({name:n,isResolved:n==='Closed'||n==='Done'});
  return {settings:{stateField:config},issue:{project:{findFieldByName:n=>fields[n]||null},
    fields:{State:value(after),Stage:value(after),Custom:value(after),isChanged:n=>n===changed,oldValue:()=>value(before)},isResolved:false}};
}
test('State меняется независимо от незавершённого Stage',()=>{
  assert.equal(s.transition(fixture()),'closed');assert.equal(s.transition(fixture({before:'Closed',after:'Open'})),'open');
  assert.equal(s.transition(fixture({changed:'Stage'})),'');
});
test('настраиваемое точное имя поля и отказ для отсутствующего поля',()=>{
  assert.equal(s.transition(fixture({changed:'Custom',config:'Custom',after:'Done'})),'closed');
  assert.equal(s.transition(fixture({changed:'Stage',config:'Не существует'})),'');
  assert.equal(s.transition(fixture({before:'Open',after:'Review'})),'');
});
