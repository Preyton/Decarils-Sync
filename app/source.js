// SPDX-License-Identifier: Apache-2.0
'use strict';
const http = require('@jetbrains/youtrack-scripting-api/http');
const repos = require('./repos');

// Берём адрес только из системного URL самой задачи, не из её текста,
// ссылки GitHub или произвольного параметра. Токен YouTrack никогда не
// передаётся GitHub. Разрешены HTTPS и обычный контекст установки.
function baseUrl(issue) {
  const match = typeof issue?.url === 'string' &&
    issue.url.match(/^(https:\/\/[A-Za-z0-9.-]+(?::[0-9]{1,5})?(?:\/[A-Za-z0-9_-]+)*)\/issue\/[A-Za-z0-9_-]+(?:\/[^?#]*)?$/);
  return match ? match[1] : null;
}

function read(ctx) {
  const { issue, settings } = ctx;
  const repo = repos.repository(settings);
  const base = baseUrl(issue), key = repos.projectKey(issue?.project);
  const readable = key + '-' + issue?.numberInProject;
  if (!repo || !base || !key || !/^[A-Za-z0-9_-]+$/.test(readable) ||
      !settings.youTrackReadToken || !repos.writer(ctx))
    return { ok:false, reason:'не настроено безопасное чтение источника YouTrack' };
  try {
    const c = new http.Connection(base, null, 10000);
    c.bearerAuth(settings.youTrackReadToken);
    c.addHeader('Accept','application/json');
    const r = c.getSync('/api/issues/' + encodeURIComponent(readable) +
      '?fields=id,idReadable,created,project(shortName),externalIssue(url)', []);
    if (!r || r.code !== 200) return {ok:false,reason:'YouTrack REST недоступен или нет права чтения'};
    const data = JSON.parse(r.response);
    if (!data || data.idReadable !== readable ||
        (issue.id !== data.id && issue.id !== data.idReadable) ||
        data.created !== issue.created || data.project?.shortName !== key)
      return {ok:false,reason:'идентификатор задачи YouTrack не совпал'};
    if (!data.externalIssue?.url) return {ok:false,reason:'нет исходной ссылки штатного импорта'};
    const source = repos.fromUrl(repo, data.externalIssue.url);
    return source ? {ok:true,source} : {ok:false,reason:'исходная ссылка относится к другому репозиторию'};
  } catch (error) {
    return {ok:false,reason:'не удалось прочитать исходную ссылку YouTrack'};
  }
}
module.exports = {baseUrl, read};
