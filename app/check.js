// SPDX-License-Identifier: Apache-2.0
'use strict';

const entities = require('@jetbrains/youtrack-scripting-api/entities');
const workflow = require('@jetbrains/youtrack-scripting-api/workflow');
const gh = require('./github');
const repos = require('./repos');
const merge = require('./merge');

// Ручная диагностика нужна перед включением записи либо при конфликте.
// Она не изменяет ни локальную, ни удалённую задачу.
exports.rule = entities.Issue.action({
  title: 'Decarils Sync: проверить соответствие',
  command: 'decarils-sync-check',
  guard: ctx => !!repos.target(ctx),
  action(ctx) {
    const remote = gh.request(ctx);
    if (!remote) {
      workflow.message('GitHub недоступен. Проверьте токен, сопоставление и журнал приложения.');
      return;
    }
    const checks = merge.compare(remote.body, ctx.issue.description);
    const text = 'GitHub доступен. Текст: ' +
      (merge.sameText(remote.body, ctx.issue.description) ? 'совпадает' : 'различается') +
      '. Заголовок: ' + (remote.title === ctx.issue.summary ? 'совпадает' : 'различается') +
      '. Состояние GitHub: ' + remote.state + '. ' +
      (checks.ok ? 'Критерии: ' + checks.total + ', YouTrack ' + checks.local +
        ', GitHub ' + checks.remote + ', различий ' + checks.different + '.' : 'Нет сопоставимого чеклиста.');
    workflow.message(text + ' Запись не выполнялась.');
  }
});
