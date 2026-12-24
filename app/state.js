// SPDX-License-Identifier: Apache-2.0
'use strict';

// В YouTrack задача считается решённой только после закрытия ВСЕХ полей
// состояния. У импортированных Issues есть State и отдельный Kanban Stage.
// Нам нужен именно State; движение по доске не закрывает GitHub Issue.
function fieldName(ctx) {
  try {
    const p=ctx.issue.project, selected=String(ctx.settings.stateField || '').trim();
    const f=selected ? p.findFieldByName(selected) : (p.findFieldByName('State') || p.findFieldByName('Состояние'));
    if (!f || typeof f.name!=='string' || !/^state(?:\[1\])?$/i.test(f.typeName)) return null;
    return f.name;
  } catch(e) { return null; }
}
function status(value) {
  if (!value || typeof value.isResolved!=='boolean') return null;
  // Штатный импорт GitHub использует Open и Closed. Для кастомного набора
  // состояний опираемся на его свойство Resolved.
  return value.name==='Closed' ? 'closed' : value.name==='Open' ? 'open' : value.isResolved ? 'closed' : 'open';
}
function current(ctx) {
  const name=fieldName(ctx);
  try { return name ? status(ctx.issue.fields[name]) : null; }
  catch(e) { return null; }
}
function transition(ctx) {
  const name=fieldName(ctx);
  try {
    if (!name || !ctx.issue.fields.isChanged(name)) return '';
    const before=status(ctx.issue.fields.oldValue(name)), after=current(ctx);
    return before && after && before!==after ? after : '';
  } catch(e) { return ''; }
}
module.exports={fieldName,status,current,transition};
