// SPDX-License-Identifier: Apache-2.0
'use strict';

const http = require('@jetbrains/youtrack-scripting-api/http');
const repos = require('./repos');

function canSync(ctx) { return ctx.settings?.enabled === true && !!repos.target(ctx); }

function connection(ctx) {
  // Локальный токен имеет приоритет; общий доступ ограничен списком,
  // которым управляет только глобальный администратор.
  const token = ctx.settings.githubToken || (repos.sharedAllowed(ctx) ? ctx.settings.sharedGithubToken : null);
  if (!token) throw Error('GitHub token not configured');
  const c = new http.Connection('https://api.github.com');
  c.bearerAuth(token);
  c.addHeader('Accept', 'application/vnd.github+json');
  c.addHeader('Content-Type', 'application/json');
  c.addHeader('User-Agent', 'Decarils-YouTrack-Sync');
  return c;
}

function route(target) {
  return '/repos/' + target.repo + '/issues/' + target.number;
}

function parseResponse(response) {
  // Не выводим тело ошибки и токен. Журнал доступен администраторам YouTrack,
  // но даже там нельзя сохранять секреты и чужие описания.
  if (!response || response.code !== 200) {
    console.warn('Decarils Sync: GitHub HTTP ' + (response ? response.code : 'unavailable'));
    return null;
  }
  try { return JSON.parse(response.response); }
  catch (error) { return null; }
}

function identity(remote, target) {
  return !!remote && remote.id === target.id && remote.number === target.number && !remote.pull_request;
}

function request(ctx) {
  const target = repos.target(ctx);
  if (!target) return null;
  let remote;
  try { remote = parseResponse(connection(ctx).getSync(route(target), [])); }
  catch (error) { return null; }
  return identity(remote, target) ? remote : null;
}

// Поиск доступен только для исходной ссылки, полученной из REST YouTrack.
function lookup(ctx, source) {
  if (!source || source.repo !== repos.repository(ctx.settings) || !repos.writer(ctx)) return null;
  try {
    const item=parseResponse(connection(ctx).getSync(route(source), []));
    return item && Number.isSafeInteger(item.id) && item.id>0 &&
      item.number===source.number && !item.pull_request &&
      repos.fromUrl(source.repo,item.html_url)?.number===source.number ? item : null;
  } catch(e) { return null; }
}

function update(ctx, payload) {
  const target = repos.target(ctx);
  if (!target || ctx.settings.enabled !== true) return false;
  const keys = Object.keys(payload);
  // Защита от случайного расширения области записи через PATCH.
  if (!keys.length || keys.some(key => !['body', 'title', 'state', 'state_reason'].includes(key))) return false;
  if (('title' in payload && ctx.settings.syncText !== true) ||
      (('state' in payload || 'state_reason' in payload) && ctx.settings.syncState !== true)) return false;
  let remote;
  try { remote = parseResponse(connection(ctx).patchSync(route(target), [], JSON.stringify(payload))); }
  catch (error) { return false; }
  if (!identity(remote, target) ||
      ['body', 'title', 'state', 'state_reason'].some(key => key in payload && remote[key] !== payload[key])) {
    console.warn('Decarils Sync: GitHub write not confirmed');
    return false;
  }
  console.log('Decarils Sync: GitHub write confirmed');
  return true;
}

function listRepo(ctx, repo) {
  if (!repos.mappingAdmin(ctx) || repo !== repos.repository(ctx.settings)) return null;
  const out = Object.create(null);
  const c = connection(ctx);
  // GitHub выдаёт страницы Issues, включая PR; PR отфильтровываем.
  // Ограничиваем число страниц (при превышении не сохраняем неполную карту).
  for (let page = 1; page <= 40; page++) {
    const r = c.getSync('/repos/' + repo + '/issues?state=all&per_page=30&page=' + page, []);
    if (!r || r.code !== 200) throw Error('GitHub list HTTP ' + (r ? r.code : 'unavailable'));
    const rows = parseResponse(r);
    if (!Array.isArray(rows)) throw Error('GitHub list invalid');
    for (const i of rows) {
      if (!i.pull_request && Number.isSafeInteger(i.number) && i.number > 0 &&
          Number.isSafeInteger(i.id) && i.id > 0) out[i.number] = i;
    }
    if (rows.length < 30) return out;
  }
  return null;
}

module.exports = { canSync, request, update, listRepo, lookup };
