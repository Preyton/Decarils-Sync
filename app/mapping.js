// SPDX-License-Identifier: Apache-2.0
'use strict';

const entities = require('@jetbrains/youtrack-scripting-api/entities');
const repos = require('./repos');
const gh = require('./github');
const merge = require('./merge');
const journal = require('./journal');

function deny(ctx, code, message) {
  ctx.response.code = code;
  ctx.response.json({ ok: false, message });
}

const statusEndpoint = {
  scope: 'project', method: 'GET', path: 'status', permissions: ['UPDATE_PROJECT'],
  handle(ctx) {
    if (!repos.mappingAdmin(ctx)) return deny(ctx, 403, 'Нет доступа');
    const repo = repos.repository(ctx.settings);
    ctx.response.json({
      ok: true, project: repos.projectKey(ctx.project), repo,
      mapped: repo ? Object.keys(repos.readMap(ctx.project, repo)).length : 0,
      enabled: ctx.settings.enabled === true,
      automatic: ctx.settings.autoLink === true,
      journal: journal.get(ctx.project, repo)
    });
  }
};

const verifyEndpoint = {
  scope: 'project', method: 'POST', path: 'verify-map', permissions: ['UPDATE_PROJECT'],
  handle(ctx) {
    if (!repos.mappingAdmin(ctx)) return deny(ctx, 403, 'Нет доступа');
    const repo = repos.repository(ctx.settings), code = repos.projectKey(ctx.project);
    if (!repo || !code) return deny(ctx, 400, 'Сначала укажите репозиторий проекта');
    // Сопоставление меняет карту адресов, поэтому пока оно выполняется,
    // правило записи должно быть отключено. GET статус ничего не меняет.
    if (ctx.settings.enabled === true) return deny(ctx, 409, 'Сначала выключите запись в GitHub');
    let input;
    try { input = ctx.request.json(); } catch (error) { return deny(ctx, 400, 'Неверный JSON'); }
    if (!input || !Array.isArray(input.rows) || input.rows.length > 750 || !input.rows.length)
      return deny(ctx, 400, 'Нет корректного списка источников (1–750 задач)');

    let remote;
    try { remote = gh.listRepo(ctx, repo); }
    catch (error) { return deny(ctx, 502, 'Не удалось прочитать GitHub. Проверьте токен и доступ.'); }
    if (!remote) return deny(ctx, 502, 'Не получен полный список GitHub Issues');

    const verified = Object.create(null), skipped = [], seenKeys = new Set(), seenIds = new Set();
    const previous = repos.readMap(ctx.project, repo);
    for (const row of input.rows) {
      const key = row?.key;
      if (typeof key !== 'string' || !key.startsWith(code + '-') ||
          !/^[1-9]\d*$/.test(key.slice(code.length + 1))) {
        return deny(ctx, 400, 'Обнаружен некорректный идентификатор задачи');
      }
      if (seenKeys.has(key)) return deny(ctx, 409, 'Дублируется идентификатор задачи');
      seenKeys.add(key);
      const source = repos.fromUrl(repo, row.url);
      if (!source) {
        skipped.push({ key, reason: 'Исходная ссылка не относится к выбранному репозиторию' });
        continue;
      }

      // Виджет получает externalIssue.url из штатного REST API YouTrack.
      // Сервер доверяет только администратору проекта, но независимо проверяет
      // проект, видимость задачи, ID GitHub и совпадение исходного содержания.
      const issue = entities.Issue.findById(key);
      if (!repos.validKey(ctx.project, issue, key) || !repos.visible(issue, ctx.currentUser) ||
          !repos.unrestricted(issue) || !repos.issueIdentity(issue)) {
        skipped.push({ key, reason: 'Задача недоступна, ограничена или не относится к проекту' });
        continue;
      }
      const item = remote[source.number], identity = repos.issueIdentity(issue);
      if (!item || item.pull_request || item.number !== source.number ||
          !Number.isSafeInteger(item.id) || item.id <= 0) {
        skipped.push({ key, reason: 'Не найдена задача GitHub' });
        continue;
      }

      // Новое соответствие требует одинакового описания и заголовка.
      // Уже подтверждённая связь может иметь расхождения: это не повод
      // перезаписывать задачу либо автоматически выбирать одну версию.
      const prev = previous[key];
      const sameSource = prev && repos.fromUrl(repo, prev.url)?.number === source.number;
      const proven = sameSource && prev.githubId === item.id && prev.issueIdentity === identity;
      if (prev && !proven) {
        skipped.push({ key, reason: 'Ранее подтверждённая связь изменилась — проверьте источник вручную' });
        continue;
      }
      if (!proven && (item.title !== issue.summary || !merge.sameText(issue.description, item.body))) {
        skipped.push({ key, reason: 'Разные версии названия или текста — проверьте вручную' });
        continue;
      }
      if (seenIds.has(item.id)) return deny(ctx, 409, 'Две задачи указывают на один GitHub Issue');
      seenIds.add(item.id);
      verified[key] = { url: 'https://github.com/' + repo + '/issues/' + source.number, githubId: item.id, issueIdentity: identity };
    }

    if (!Object.keys(verified).length) return deny(ctx, 409, 'Нет подтверждённых связей. Старая карта сохранена.');
    if (ctx.settings.enabled === true || repos.repository(ctx.settings) !== repo)
      return deny(ctx, 409, 'Настройки изменились. Повторите сверку.');

    // Только данные маршрутизации: никаких описаний задач, токенов или
    // пользовательских идентификаторов. Внешние и локальные задачи не меняем.
    ctx.project.extensionProperties.verifiedGithubMap = JSON.stringify({ repo, rows: verified });
    ctx.response.json({ ok: true, repo, mapped: Object.keys(verified).length, skipped,
      examples: Object.keys(verified).slice(0, 8) });
  }
};

const clearEndpoint = {
  scope: 'project', method: 'POST', path: 'clear-map', permissions: ['UPDATE_PROJECT'],
  handle(ctx) {
    if (!repos.mappingAdmin(ctx)) return deny(ctx, 403, 'Нет доступа');
    if (ctx.settings.enabled === true) return deny(ctx, 409, 'Сначала выключите запись в GitHub');
    let body;
    try { body = ctx.request.json(); } catch (error) { return deny(ctx, 400, 'Неверный JSON'); }
    // Явное действие администратора: удаляем только карту приложения.
    // Это не удаляет задачи, импорт или настройки токена.
    if (!body || body.confirm !== true) return deny(ctx, 400, 'Очистку нужно подтвердить');
    ctx.project.extensionProperties.verifiedGithubMap = '';
    ctx.response.json({ ok: true, mapped: 0 });
  }
};

exports.httpHandler = { endpoints: [statusEndpoint, verifyEndpoint, clearEndpoint] };
