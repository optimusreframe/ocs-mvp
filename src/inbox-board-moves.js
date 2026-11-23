import {taskCompletionReadiness} from './task-completion-readiness.js';

const parents = task => JSON.stringify([task?.claimId ?? null, task?.clientId ?? null]);
const filters = state => JSON.stringify([state.status, state.query, state.sort]);

// A board action selects the existing detail reader and mutation/review flow.
// It has no transport, business payload journal or writer of its own.
export function createInboxBoardMoves({state, collectionReader, detailReader, taskMutations,
  transitions, blocked, writeBlocked, render, onFocus}) {
  let token = null;
  const readable = () => state.capabilities.includes('tasks.read');
  const writable = () => readable() && state.capabilities.includes('tasks.write');
  function reset() {
    token = null;
    state.boardPreparing = false;
    state.boardError = '';
  }
  function allowed(task, status) {
    return state.layout === 'board' && writable() && !state.boardPreparing &&
      !state.detailReadBusy && !blocked() && !writeBlocked() &&
      Boolean(transitions[task?.status]?.includes(status));
  }
  function usableDetail(task) {
    const detail = state.detail;
    return detailReader.visible(detail) && !detail.loading && !detail.error && !detail.readBlocked &&
      detail.task?.id === task.id && detail.task.version === task.version &&
      detail.task.status === task.status && parents(detail.task) === parents(task) &&
      detail.checklist?.taskVersion === detail.task.version && !detail.checklist.loading;
  }
  async function move(task, status, originCurrent) {
    if (!originCurrent?.() || !allowed(task, status)) return;
    const own = collectionReader.identity(), rowCurrent = collectionReader.action({row:task});
    if (!own() || !rowCurrent()) return;
    const page = state.page, epoch = state.layoutEpoch, query = filters(state);
    const version = task.version, from = task.status, parent = parents(task), operation = Symbol('Board preparation');
    token = operation;
    state.boardPreparing = true;
    state.boardError = '';
    onFocus('prepare');
    render();
    const owned = () => token === operation && own() && state.layout === 'board' && state.layoutEpoch === epoch;
    const current = () => owned() && readable() && writable() && !writeBlocked() && !blocked() &&
      state.page === page && rowCurrent() && filters(state) === query &&
      task.version === version && task.status === from && parents(task) === parent;
    try {
      if (!usableDetail(task)) await detailReader.open(task.id);
      if (!current()) return;
      const detail = state.detail, record = detail?.task;
      if (!detailReader.visible(detail) || detail.loading || detail.error || detail.readBlocked || !record) {
        state.boardError = 'read';
        return;
      }
      if (record.id !== task.id || record.version !== version || record.status !== from || parents(record) !== parent) {
        state.boardError = 'changed';
        return;
      }
      if (status === 'done' && record.checklistRequired &&
        (detail.checklist?.nextCursor || !taskCompletionReadiness(record, detail.checklist).ready)) {
        state.boardError = 'checklist';
        return;
      }
      const action = taskMutations.action(record, 'status');
      if (current() && action()) await taskMutations.update(record, {status}, action);
    } finally {
      if (token === operation) {
        token = null;
        state.boardPreparing = false;
        if (own()) {
          onFocus('finish');
          render();
        }
      }
    }
  }
  return Object.freeze({allowed, move, reset});
}
