// SPDX-License-Identifier: Apache-2.0
'use strict';

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

// Один проект YouTrack связан строго с одним репозиторием. Не берём адрес
// из текста задачи и не принимаем GitHub Enterprise или произвольные сайты.
function repository(settings) {
  const value = typeof settings?.repository === 'string' ? settings.repository.trim() : '';
  return /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(value) &&
    !['.', '..'].includes(value.split('/')[1]) ? value : null;
}

function fromUrl(repo, url) {
  if (!repo || typeof url !== 'string') return null;
  const match = url.match(/^https:\/\/github\.com\/([A-Za-z0-9-]+\/[A-Za-z0-9_.-]+)\/issues\/([1-9]\d*)\/?$/i);
  if (!match || match[1].toLowerCase() !== repo.toLowerCase()) return null;
  const number = Number(match[2]);
  return Number.isSafeInteger(number) ? { repo, number } : null;
}

// Номер задачи не является достаточным доказательством её происхождения.
// Храним карту отдельно для проекта и сверяем репозиторий, исходный URL,
// неизменяемые идентификаторы обеих задач и их принадлежность проекту.
function readMap(project, repo) {
  try {
    const value = JSON.parse(project.extensionProperties.verifiedGithubMap || '{}');
    return value && typeof value.repo === 'string' && value.repo.toLowerCase() === repo?.toLowerCase() &&
      value.rows && !Array.isArray(value.rows) && typeof value.rows === 'object'
      ? value.rows : {};
  } catch (error) {
    return {};
  }
}

function projectKey(project) { return project?.key || project?.shortName || ''; }

function validKey(project, issue, key) {
  const code = projectKey(project);
  return !!code && !!issue && projectKey(issue.project) === code &&
    issue.isReported === true && key === code + '-' + issue.numberInProject;
}

// Scripting API предоставляет ID и дату создания. Дата — дополнительная защита,
// если отображаемый ID был переназначен или задача была создана заново.
function issueIdentity(issue) {
  return typeof issue?.id === 'string' && issue.id && Number.isFinite(issue.created)
    ? issue.id + ':' + issue.created : null;
}

function permitted(user, permission, project) {
  try { return !!user && user.hasPermission(permission, project) === true; }
  catch (error) { return false; }
}

function mappingAdmin(ctx) {
  return !!ctx.project && permitted(ctx.currentUser, 'UPDATE_PROJECT', ctx.project) &&
    permitted(ctx.currentUser, 'READ_ISSUE', ctx.project);
}

function visible(issue, user) {
  try { return issue.isVisibleTo(user) === true; }
  catch (error) { return false; }
}

// Поля закрытых/ограниченных задач могут содержать данные, которых не должно
// быть даже в уже связанном репозитории. При сомнении отказываем в отправке.
function unrestricted(issue) {
  try {
    return issue.permittedGroup == null && issue.permittedGroups.isNotEmpty() === false &&
      issue.permittedUsers.isNotEmpty() === false;
  } catch (error) { return false; }
}

function writer(ctx) {
  const issue = ctx.issue, user = ctx.currentUser;
  const group = typeof ctx.settings?.writerGroup === 'string' ? ctx.settings.writerGroup.trim() : '';
  if (!issue || typeof user?.login !== 'string' || !user.login || !group || !visible(issue, user) || !unrestricted(issue) ||
      !permitted(user, 'UPDATE_ISSUE', issue.project)) return false;
  try { return user.isInGroup(group) === true; }
  catch (error) { return false; }
}

// Чтение диагностики разрешено только участникам доверенной группы.
// Чтение само по себе не требует включения синхронизации: приложение
// должно позволять проверить конфигурацию до первой записи.
function target(ctx) {
  const issue = ctx.issue, repo = repository(ctx.settings);
  if (!repo || !issue || !issue.isReported || !writer(ctx)) return null;
  const project = issue.project, key = projectKey(project) + '-' + issue.numberInProject;
  const map = readMap(project, repo);
  if (!hasOwn(map, key)) return null;
  const row = map[key], source = row && fromUrl(repo, row.url);
  if (!source || !Number.isSafeInteger(row.githubId) || row.githubId <= 0 ||
      !issueIdentity(issue) || row.issueIdentity !== issueIdentity(issue)) return null;
  return { repo: source.repo, number: source.number, id: row.githubId };
}

// Добавляем только новую подтверждённую связь, не заменяя существующую карту.
function addTarget(ctx, source, remote) {
  const issue=ctx.issue, repo=repository(ctx.settings);
  if (!writer(ctx) || ctx.settings.enabled !== true || !repo || !source || source.repo !== repo ||
      !remote || remote.number !== source.number || !Number.isSafeInteger(remote.id) ||
      remote.id <= 0 || remote.pull_request || !issueIdentity(issue)) return null;
  const project=issue.project, key=projectKey(project)+'-'+issue.numberInProject;
  if (!validKey(project, issue, key)) return null;
  const rows=readMap(project,repo);
  // Не заменяем повреждённую карту или карту от другого репозитория.
  const raw=project.extensionProperties.verifiedGithubMap;
  if (raw) {
    try {
      const current=JSON.parse(raw);
      if (current.repo?.toLowerCase() !== repo.toLowerCase() ||
          !current.rows || Array.isArray(current.rows) || typeof current.rows!=='object') return null;
    } catch (e) { return null; }
  }
  if (hasOwn(rows,key)) {
    const existing=target(ctx);
    return existing && existing.number===source.number && existing.id===remote.id ? existing : null;
  }
  if (Object.values(rows).some(row=>row.githubId===remote.id || fromUrl(repo,row.url)?.number===source.number)) return null;
  rows[key]={url:'https://github.com/'+repo+'/issues/'+source.number,githubId:remote.id,issueIdentity:issueIdentity(issue)};
  project.extensionProperties.verifiedGithubMap=JSON.stringify({repo,rows});
  return target(ctx);
}
function sharedAllowed(ctx) {
  const settings=ctx.settings, repo=repository(settings);
  const project=projectKey(ctx.issue?.project || ctx.project);
  const allow=typeof settings?.sharedGithubRepositories==='string' ?
    settings.sharedGithubRepositories.split(/[\s,;]+/).filter(Boolean) : [];
  // Глобальный администратор разрешает конкретному проекту конкретный
  // репозиторий; администратор проекта не может выбрать чужой репозиторий.
  if (!repo || !project) return false;
  const entries=allow.filter(item=>item.split('=')[0]===project);
  return entries.length===1 && entries[0].split('=').length===2 &&
    entries[0].split('=')[1].toLowerCase()===repo.toLowerCase();
}

module.exports = { repository, fromUrl, readMap, validKey, projectKey, issueIdentity, permitted, mappingAdmin, visible, unrestricted, writer, target, addTarget, sharedAllowed };
