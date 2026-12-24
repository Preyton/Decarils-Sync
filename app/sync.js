// SPDX-License-Identifier: Apache-2.0
'use strict';

const entities = require('@jetbrains/youtrack-scripting-api/entities');
const gh = require('./github');
const repos = require('./repos');
const merge = require('./merge');
const source = require('./source');
const journal = require('./journal');
const state = require('./state');

function warn(ctx, reason) {
  const text = 'Decarils Sync: ' + reason + '. Запись в GitHub остановлена; сверьте обе задачи.';
  console.warn(text);
  journal.record(ctx,reason);
  // Проблема видна прямо в задаче, а повтор одного и того же предупреждения
  // не создаёт лишние комментарии. Не вставляем в журнал секреты и описания.
  try {
    if (!ctx.issue.comments.find(c => c.text === text)) ctx.issue.addComment(text);
  } catch (error) { console.warn('Decarils Sync: notification unavailable'); }
}

function canAttempt(ctx) {
  return gh.canSync(ctx) || (ctx.settings?.enabled === true &&
    !!repos.repository(ctx.settings) && repos.writer(ctx) && !!repos.issueIdentity(ctx.issue));
}

function sameTarget(a, b) {
  return !!a && !!b && a.repo === b.repo && a.number === b.number && a.id === b.id;
}

exports.rule = entities.Issue.onChange({
  title: 'Decarils Sync — критерии, заголовок и текст',

  guard: ctx => canAttempt(ctx) && (
    ctx.issue.isChanged('description') ||
    (ctx.settings.syncText === true && ctx.issue.isChanged('summary')) ||
    (ctx.settings.syncState === true && !!state.transition(ctx))
  ),

  action(ctx) {
    const issue = ctx.issue;
    // Во время транзакции только запоминаем изменение. Запись GitHub
    // выполняется после сохранения задачи, чтобы отменённое изменение
    // YouTrack никогда не попадало наружу.
    const ev = {
      actor: ctx.currentUser.login, target: repos.target(ctx),
      repo: repos.repository(ctx.settings), identity: repos.issueIdentity(issue),
      beforeTitle: issue.isChanged('summary') ? issue.oldValue('summary') : issue.summary,
      beforeBody: issue.isChanged('description') ? issue.oldValue('description') : issue.description,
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
      ev.state = state.transition(ctx);
    if (ev.state) ev.stateField = state.fieldName(ctx);

    if (!ev.deltas.length && !ev.state && !ev.description && !ev.title) return;
    ctx.store('event', JSON.stringify(ev));
    ctx.invokeAsync('syncAfterCommit');
  },

  asyncFunctions: {
    syncAfterCommit(ctx) {
      // Повторно проверяем разрешения, цель и настройки. Если администратор
      // сменил репозиторий, отозвал права или выключил запись, старое событие
      // не должно попасть в другую задачу или под другой учётной записью.
      if (!canAttempt(ctx)) return;
      let ev;
      try { ev = JSON.parse(ctx.load('event') || 'null'); } catch (error) { return; }
      if (!ev || ev.actor !== ctx.currentUser.login || ev.repo !== repos.repository(ctx.settings) ||
          ev.identity !== repos.issueIdentity(ctx.issue)) return;
      if (ev.target && !sameTarget(ev.target, repos.target(ctx))) return;
      if ((ev.description || ev.title) && ctx.settings.syncText !== true) return;
      if (ev.state && (ctx.settings.syncState !== true || ev.stateField !== state.fieldName(ctx))) return;

      const local = ctx.issue.description, title = ctx.issue.summary, currentState = ev.state ? state.current(ctx) : null;
      if (ev.state && ev.state !== currentState) return;
      if ((ev.description && !merge.sameText(local, ev.description.after)) ||
          (ev.title && title !== ev.title.after)) {
        console.log('Decarils Sync: устаревшее событие пропущено');
        return;
      }

      // Тупанул, не подумал, что новые задачи тоже должны связываться сами.
      // Первая правка новой импортированной задачи: подтверждаем штатный источник
      // после сохранения, читаем GitHub и проверяем исходное содержание. Не ищем
      // совпадения по похожим названиям и не перезаписываем старую связь.
      if (!ev.target) {
        if (ev.deltas.length && !merge.merge(local,local,ev.deltas).ok) return;
        if (ctx.settings.autoLink !== true || !ctx.settings.youTrackReadToken) {
          warn(ctx,'связь не подтверждена: включите автоматическую привязку или выполните сверку'); return;
        }
        const found=source.read(ctx);
        if (!found.ok) { warn(ctx,found.reason); return; }
        const item=gh.lookup(ctx,found.source);
        if (!item) { warn(ctx,'не удалось подтвердить GitHub Issue'); return; }
        if (!(item.title===ev.beforeTitle || item.title===title) ||
            !(merge.sameText(item.body,ev.beforeBody) || merge.sameText(item.body,local))) {
          warn(ctx,'первичная связь: заголовок или текст уже различается'); return;
        }
        ev.target=repos.addTarget(ctx,found.source,item);
        if (!ev.target) { warn(ctx,'исходная связь изменилась или уже занята'); return; }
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

      if (ev.state && ev.state === currentState && remote.state !== ev.state) {
        // Закрытие — необратимо для части автоматизаций GitHub. Оно допустимо
        // лишь по явному переходу YouTrack и при полном совпадении отмеченных
        // критериев в обеих системах. Без критериев закрытие не выполняем.
        const checks = merge.compare(payload.body || remote.body, local);
        if (ev.state === 'closed' && (!merge.sameText(payload.body || remote.body, local) ||
            (payload.title || remote.title) !== title || !checks.ok || checks.local !== checks.total ||
            checks.remote !== checks.total || checks.different !== 0)) {
          warn(ctx, 'закрытие пропущено: критерии приёмки не выполнены в обеих задачах');
          return;
        }
        payload.state = ev.state;
        if (ev.state === 'closed') payload.state_reason = 'completed';
      }

      if (!Object.keys(payload).length) { journal.record(ctx,null); return; } // отражённый импорт

      // Читаем удалённую задачу ещё раз перед PATCH. Это уменьшает окно
      // гонки, но GitHub не обещает атомарный условный PATCH: одновременные
      // правки всё равно возможны. Не выполняем автоматических повторов.
      const current = gh.request(ctx);
      if (!current || current.updated_at !== remote.updated_at || current.body !== remote.body ||
          current.title !== remote.title || current.state !== remote.state ||
          ctx.issue.description !== local || ctx.issue.summary !== title || (ev.state && (state.current(ctx) !== currentState || state.fieldName(ctx) !== ev.stateField)) ||
          !sameTarget(ev.target, repos.target(ctx)) || !gh.canSync(ctx) ||
          ((ev.description || ev.title) && ctx.settings.syncText !== true) ||
          (ev.state && ctx.settings.syncState !== true)) {
        warn(ctx, 'обнаружено параллельное изменение');
        return;
      }

      if (!gh.update(ctx, payload)) warn(ctx, 'запись в GitHub не подтверждена');
      else journal.record(ctx,null);
    }
  }
});
