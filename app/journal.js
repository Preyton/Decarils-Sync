// SPDX-License-Identifier: Apache-2.0
'use strict';
const repos = require('./repos');

// Храним только понятную причину, номер задачи и время. Никогда не сохраняем
// тело HTTP-ответа, токен, заголовок или содержание задачи.
function get(project, repo) {
  try {
    const data=JSON.parse(project.extensionProperties.syncJournal || '{}');
    if (data.repo === repo && data.problems && typeof data.problems === 'object' && !Array.isArray(data.problems))
      return data;
  } catch (e) {}
  return {repo, last:null, problems:{}};
}

function record(ctx, reason) {
  try {
    const project=ctx.issue.project, repo=repos.repository(ctx.settings);
    if (!project || !repo) return;
    const key=repos.projectKey(project)+'-'+ctx.issue.numberInProject;
    const data=get(project,repo), now=Date.now(), prior=data.problems[key];
    data.last={key,time:now,ok:!reason};
    if (!reason) delete data.problems[key];
    else {
      const first=prior?.reason===reason ? prior.first : now;
      const escalated=prior?.reason===reason && prior.escalated===true;
      data.problems[key]={reason,first,time:now,escalated};
      const message='Decarils Sync: '+reason+'. Запись в GitHub остановлена; сверьте обе задачи.';
      // Первое предупреждение пользователю, повтор не засоряет уведомления.
      if (!prior || prior.reason!==reason) {
        try { ctx.currentUser.notify('Decarils Sync: '+key, message+' '+ctx.issue.url); } catch (e) {}
      }
      // При повторной ошибке спустя 10 минут уведомляем руководителя, только
      // если он администратор проекта, и не более одного раза до устранения.
      if (!escalated && now-first>=600000) {
        try {
          const leader=project.leader;
          if (leader && leader.login!==ctx.currentUser.login && repos.permitted(leader,'UPDATE_PROJECT',project))
            leader.notify('Decarils Sync: '+key, message+' '+ctx.issue.url);
        } catch(e) {}
        data.problems[key].escalated=true;
      }
    }
    const keys=Object.keys(data.problems).sort((a,b)=>data.problems[b].time-data.problems[a].time);
    for(const k of keys.slice(100)) delete data.problems[k];
    project.extensionProperties.syncJournal=JSON.stringify(data);
  } catch (e) { console.warn('Decarils Sync: status unavailable'); }
}
module.exports={get,record};
