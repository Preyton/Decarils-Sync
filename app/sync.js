// SPDX-License-Identifier: Apache-2.0
'use strict';

const entities = require('@jetbrains/youtrack-scripting-api/entities');
const gh = require('./github');
const repos = require('./repos');
const merge = require('./merge');

function warn(ctx, reason) {
  const text = 'Decarils Sync: ' + reason + '. Запись в GitHub остановлена; сверьте обе задачи.';
  console.warn(text);
  // Проблема видна прямо в задаче, а повтор одного и того же предупреждения
  // не создаёт лишние комментарии. Не вставляем в журнал секреты и описания.
  try {
    if (!ctx.issue.comments.find(c => c.text === text)) ctx.issue.addComment(text);
  } catch (error) { console.warn('Decarils Sync: notification unavailable'); }
}

function sameTarget(a, b) {
  return !!a && !!b && a.repo === b.repo && a.number === b.number && a.id === b.id;
}

exports.rule = entities.Issue.onChange({
  title: 'Decarils Sync — критерии, заголовок и текст',

  guard: ctx => gh.canSync(ctx) && (
    ctx.issue.isChanged('description') ||
    (ctx.settings.syncText === true && ctx.issue.isChanged('summary')) ||
    (ctx.settings.syncState === true && (ctx.issue.becomesResolved || ctx.issue.becomesUnresolved))
  ),

  action(ctx) {
    const issue = ctx.issue;
    // Во время транзакции только запоминаем изменение. Запись GitHub
    // выполняется после сохранения задачи, чтобы отменённое изменение
    // YouTrack никогда не попадало наружу.
    const ev = {
      actor: ctx.currentUser.login, target: repos.target(ctx),
      deltas: [], state: '', description: null, title: null
    };
    if (issue.isChanged('description')) {
      const before = issue.oldValue('description'), after = issue.description;
      const delta = merge.changes(before, after);
      if (delta !== null && merge.textOnlyDifference(before, after)) ev.deltas = delta;
      else if (ctx.settings.syncText === true) ev.description = { before, after };
      else console.log('Decarils Sync: изменение текста не передано (выключено)');
    }
    if (ctx.settings.syncText === true && issue.isChanged('summary'))
      ev.title = { before: issue.oldValue('summary'), after: issue.summary };
    if (ctx.settings.syncState === true)
      ev.state = issue.becomesResolved ? 'closed' : issue.becomesUnresolved ? 'open' : '';

    if (!ev.deltas.length && !ev.state && !ev.description && !ev.title) return;
    ctx.store('event', JSON.stringify(ev));
    ctx.invokeAsync('syncAfterCommit');
  },

  asyncFunctions: {
    syncAfterCommit(ctx) {
      // Повторно проверяем разрешения, цель и настройки. Если администратор
      // сменил репозиторий, отозвал права или выключил запись, старое событие
      // не должно попасть в другую задачу или под другой учётной записью.
      if (!gh.canSync(ctx)) return;
      let ev;
      try { ev = JSON.parse(ctx.load('event') || 'null'); } catch (error) { return; }
      if (!ev || ev.actor !== ctx.currentUser.login || !sameTarget(ev.target, repos.target(ctx))) return;
      if ((ev.description || ev.title) && ctx.settings.syncText !== true) return;
      if (ev.state && ctx.settings.syncState !== true) return;

      const local = ctx.issue.description, title = ctx.issue.summary, resolved = ctx.issue.isResolved;
      if ((ev.description && !merge.sameText(local, ev.description.after)) ||
          (ev.title && title !== ev.title.after)) {
        console.log('Decarils Sync: устаревшее событие пропущено');
        return;
      }

      const remote = gh.request(ctx);
      if (!remote) { warn(ctx, 'не удалось прочитать GitHub'); return; }
      const payload = {};

      if (ev.description) {
        const plan = merge.planText(remote.body, ev.description.before, ev.description.after);
        if (!plan.ok) { warn(ctx, 'конфликт описания'); return; }
        if (plan.changed) payload.body = plan.value;
      }

      if (ev.deltas.length) {
        const result = merge.merge(remote.body, local, ev.deltas);
        if (!result.ok) { warn(ctx, 'конфликт чеклиста'); return; }
        if (result.changed) payload.body = result.body;
      }

      if (ev.title) {
        const plan = merge.planText(remote.title, ev.title.before, ev.title.after);
        if (!plan.ok) { warn(ctx, 'конфликт заголовка'); return; }
        if (plan.changed) payload.title = plan.value;
      }

      if (ev.state && ev.state === (resolved ? 'closed' : 'open') && remote.state !== ev.state) {
        // Закрытие — необратимо для части автоматизаций GitHub. Оно допустимо
        // лишь по явному переходу YouTrack и при полном совпадении отмеченных
        // критериев в обеих системах. Без критериев закрытие не выполняем.
        const checks = merge.compare(payload.body || remote.body, local);
        if (ev.state === 'closed' && (!checks.ok || checks.local !== checks.total ||
            checks.remote !== checks.total || checks.different !== 0)) {
          warn(ctx, 'закрытие пропущено: критерии приёмки не выполнены в обеих задачах');
          return;
        }
        payload.state = ev.state;
        if (ev.state === 'closed') payload.state_reason = 'completed';
      }

      if (!Object.keys(payload).length) return; // включая отражённый GitHub-импорт

      // Читаем удалённую задачу ещё раз перед PATCH. Это уменьшает окно
      // гонки, но GitHub не обещает атомарный условный PATCH: одновременные
      // правки всё равно возможны. Не выполняем автоматических повторов.
      const current = gh.request(ctx);
      if (!current || current.updated_at !== remote.updated_at || current.body !== remote.body ||
          current.title !== remote.title || current.state !== remote.state ||
          ctx.issue.description !== local || ctx.issue.summary !== title || ctx.issue.isResolved !== resolved ||
          !sameTarget(ev.target, repos.target(ctx)) || !gh.canSync(ctx) ||
          ((ev.description || ev.title) && ctx.settings.syncText !== true) ||
          (ev.state && ctx.settings.syncState !== true)) {
        warn(ctx, 'обнаружено параллельное изменение');
        return;
      }

      if (!gh.update(ctx, payload)) warn(ctx, 'запись в GitHub не подтверждена');
    }
  }
});
