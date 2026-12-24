const assert = require('node:assert/strict');
const { test } = require('node:test');
const m = require('../app/merge.js');

const old = 'Описание\n## Критерии приёмки\n\n- [ ] First\n- [x] Second\n## Later\n- [ ] ignored\n';
const next = old.replace('- [ ] First', '- [x] First');
const d = m.changes(old, next);

test('только изменившаяся галочка', () => {
  assert.equal(d.length, 1);
  assert.deepEqual(m.merge(old, next, d), {ok:true, body:next, changed:true, allChecked:true});
  assert.equal(m.merge(next, next, d).changed, false);
  assert.equal(m.changes(next, old)[0].after, false);
});
test('изменения вне чеклиста GitHub сохраняются', () => {
  assert.equal(m.merge(old.replace('Описание', 'remote elsewhere'), next, d).body,
    next.replace('Описание', 'remote elsewhere'));
  assert.equal(m.merge(old.replaceAll('\n', '\r\n'), next, d).body,
    next.replaceAll('\n', '\r\n'));
});
test('неоднозначные и переименованные критерии останавливают запись', () => {
  assert.equal(m.merge(old, old, d).ok, false);
  assert.equal(m.merge(old.replace('First','Other'), next, d).ok, false);
  assert.equal(m.changes(old, next.replace('Second','Third')), null);
  assert.equal(m.changes(old.replace('- [x] Second','- [x] First'), next), null);
  assert.equal(m.changes(old + '\n## Acceptance criteria\n- [ ] one', next), null);
});
test('английский заголовок; игнорирование fenced-кода', () => {
  const prior = '~~~md\n## Критерии приёмки\n- [ ] Not a task\n~~~\n'
    + old.replace('Критерии приёмки', 'Acceptance criteria');
  const current = prior.replace('[ ] First', '[x] First');
  assert.equal(m.changes(prior, current).length, 1);
  assert.equal(m.merge(prior, current, m.changes(prior, current)).body, current);
  assert.equal(m.compare(prior, current).total, 2);
});
test('сравнение и сохранение структуры', () => {
  assert.equal(m.compare(old, next).different, 1);
  assert.equal(m.compare(next, next).different, 0);
  assert.equal(m.textOnlyDifference(old, next), true);
  assert.equal(m.textOnlyDifference(old, next.replace('Описание', 'updated')), false);
});
test('полный текст требует совпадающую базу', () => {
  assert.deepEqual(m.planText(old, old, next), {ok:true,changed:true,value:next});
  assert.deepEqual(m.planText(next, old, next), {ok:true,changed:false});
  assert.equal(m.planText(old.replace('Описание','other'), old, next).ok, false);
  assert.equal(m.planText(old, old, '').ok, false);
  assert.equal(m.sameText(old, old.replaceAll('\n','\r\n')), true);
  assert.equal(m.sameText(null, ''), false);
});
