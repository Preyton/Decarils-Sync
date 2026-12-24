// SPDX-License-Identifier: Apache-2.0
'use strict';

// Распознаём только явно обозначенный блок критериев, а не все галочки
// в описании. В русском интерфейсе поддерживаются «е» и «ё»; в английском —
// Acceptance criteria. Если заголовок повторяется, связь неоднозначна.
const HEAD = /^\s*#{2,3}\s+(Критерии при[её]мки|Acceptance criteria)\s*$/i;
const TASK = /^(\s*[-*+]\s+\[)([ xX])(\]\s+)(.+)$/;

// Нормализация нужна для поиска одной строки в двух форматах Markdown.
// Текст GitHub остаётся исходным: не заменяем его нормализованной строкой.
function normalize(s) { return s.normalize('NFC').trim().replace(/\s+/g, ' '); }

// Пропускаем содержимое fenced-кода, включая примеры Markdown.
function outsideFence(lines) {
  let fence = null;
  return lines.map(line => {
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
      return false;
    }
    if (marker) { fence = marker[1]; return false; }
    return true;
  });
}

function parse(body) {
  if (typeof body !== 'string') return null;
  const lines = body.split(/\r?\n/), outside = outsideFence(lines);
  const headers = lines.map((line, i) => outside[i] && HEAD.test(line) ? i : -1).filter(i => i >= 0);
  if (headers.length !== 1) return null;
  const items = Object.create(null);
  for (let i = headers[0] + 1; i < lines.length; i++) {
    if (!outside[i]) continue;
    const line = lines[i];
    if (/^\s*#{1,3}\s+/.test(line)) break;
    const match = line.match(TASK);
    if (!match) continue;
    const key = normalize(match[4]);
    if (!key || items[key]) return null; // одинаковые подписи не различить
    items[key] = { index: i, checked: match[2].toLowerCase() === 'x', prefix: match[1], suffix: match[3] + match[4] };
  }
  return Object.keys(items).length ? { items, lines, sep: body.includes('\r\n') ? '\r\n' : '\n' } : null;
}

function sameKeys(a, b) {
  return !!a && !!b && Object.keys(a.items).length === Object.keys(b.items).length &&
    Object.keys(a.items).every(key => Object.prototype.hasOwnProperty.call(b.items, key));
}

function changes(oldBody, newBody) {
  const a = parse(oldBody), b = parse(newBody);
  if (!sameKeys(a, b)) return null;
  return Object.keys(a.items).filter(k => a.items[k].checked !== b.items[k].checked)
    .map(k => ({ key: k, before: a.items[k].checked, after: b.items[k].checked }));
}

// Переносим только конкретные изменившиеся отметки, сохраняя остальные
// строки GitHub, даже если описание там успели отредактировать.
function merge(remoteBody, localBody, deltas) {
  const r = parse(remoteBody), l = parse(localBody);
  if (!sameKeys(r, l) || !Array.isArray(deltas)) return { ok: false, reason: 'checklist structure mismatch' };
  for (const d of deltas) {
    const ri = r.items[d.key], li = l.items[d.key];
    if (!ri || !li || li.checked !== d.after) return { ok: false, reason: 'stale or unmatched checklist event' };
    if (ri.checked !== d.before && ri.checked !== d.after) return { ok: false, reason: 'remote state conflict' };
    if (ri.checked !== d.after) r.lines[ri.index] = ri.prefix + (d.after ? 'x' : ' ') + ri.suffix;
  }
  const b = r.lines.join(r.sep);
  return { ok: true, body: b, changed: b !== remoteBody, allChecked: Object.keys(l.items).every(k => l.items[k].checked) };
}

function compare(remoteBody, localBody) {
  const r = parse(remoteBody), l = parse(localBody);
  if (!sameKeys(r, l)) return { ok: false };
  const keys = Object.keys(l.items);
  return {
    ok: true, total: keys.length,
    local: keys.filter(k => l.items[k].checked).length,
    remote: keys.filter(k => r.items[k].checked).length,
    different: keys.filter(k => l.items[k].checked !== r.items[k].checked).length
  };
}

// LF/CRLF и конечные переводы строк не считаем смысловым изменением.
function canonical(s) { return typeof s === 'string' ? s.replace(/\r\n/g, '\n').replace(/\n+$/, '') : null; }
function sameText(a, b) { return canonical(a) !== null && canonical(a) === canonical(b); }
function textOnlyDifference(a, b) {
  const aa = parse(a), bb = parse(b);
  if (!sameKeys(aa, bb)) return false;
  function mask(p) {
    const lines = p.lines.slice();
    for (const k of Object.keys(p.items)) {
      const i = p.items[k];
      lines[i.index] = i.prefix + ' ' + i.suffix;
    }
    return canonical(lines.join(p.sep));
  }
  return mask(aa) === mask(bb);
}

// Для полного текста используем прежнюю локальную редакцию как базу.
// Если удалённая версия уже равна новой — запись не нужна (нет петли).
// Если удалённая сторона отличается от обеих редакций — останавливаемся.
function planText(remote, before, after) {
  if (typeof after !== 'string' || !after.trim() || typeof before !== 'string' || typeof remote !== 'string')
    return { ok: false, reason: 'invalid text' };
  if (sameText(remote, after)) return { ok: true, changed: false };
  if (!sameText(remote, before)) return { ok: false, reason: 'remote text differs from baseline' };
  return { ok: true, changed: true, value: after };
}

module.exports = { changes, merge, compare, sameText, textOnlyDifference, planText };
