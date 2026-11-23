import {createCalendarCommandJournal} from './calendar-command-journal.js';

// Explicit recovery only: unknown and legacy never replay a mutation, and a
// committed fact requires a fresh authorized singleton before acknowledgement.
export function createCalendarCommandRecovery({client, getContext, getStorage, current, canRead, canWrite, captureAuthority, checkAuthority, onChange = () => {}, onError = () => {}, onResolved = async () => {}}) {
  const journal = createCalendarCommandJournal({getContext, getStorage, isCurrent: current});
  let epoch = 0, busy = false, message = '', error = '';
  const own = token => current() && epoch === token;
  const api = {
    reset() { epoch++; busy = false; message = ''; error = ''; },
    view() {
      const s = journal.read(), readable = current() && canRead();
      return {pending: Boolean(s.marker), storageError: Boolean(s.error), busy,
        canRecover: readable && !s.error && Boolean(s.marker) && !busy,
        canFence: readable && canWrite() && !s.error && Boolean(s.marker) && !busy,
        message: readable ? message : '', error: readable ? error : ''};
    },
    async recover({cancel = false} = {}) {
      if (typeof cancel !== 'boolean' || !api.view()[cancel ? 'canFence' : 'canRecover']) return false;
      const s = journal.read(), marker = s.marker, token = ++epoch;
      let proof, resolved = false;
      const active = () => own(token) && s.current?.() && canRead() && (!cancel || canWrite());
      const guard = async () => {
        if (!active() || !proof || !await checkAuthority(proof, {write: cancel}) || !active() || !journal.matches(marker)) throw Object.assign(Error('Calendar command context changed.'), {code: 'changed'});
      };
      busy = true; message = ''; error = ''; onChange();
      try {
        proof = captureAuthority();
        await guard();
        const input = {kind: marker.kind, version: marker.version};
        const result = await client[cancel ? 'cancelCalendarWriteIntent' : 'readCalendarWriteIntent'](marker.claimId, marker.eventId, input, marker.key, active);
        await guard();
        if (!result || ['eventId', 'claimId', 'kind', 'version'].some(name => result[name] !== marker[name]) || !['unknown', 'legacy', 'committed', 'cancelled'].includes(result.state) || result.recordId !== (result.state === 'committed' ? marker.eventId : null)) throw Object.assign(Error('Invalid command result.'), {code: 'invalidResult'});
        if (['unknown', 'legacy'].includes(result.state)) { message = result.state; return false; }
        let record = null;
        if (result.state === 'committed') {
          record = await client.readCalendarEvent(marker.claimId, marker.eventId);
          await guard();
          if (!record || record.id !== marker.eventId || record.claimId !== marker.claimId || !Number.isSafeInteger(record.version) || record.version < 1) throw Object.assign(Error('Current source changed.'), {code: 'invalidResult'});
        }
        try { journal.retire(marker); } catch { throw Object.assign(Error('Confirmed command correlation could not be retired.'), {code: result.state === 'committed' ? 'confirmedStorage' : 'storage'}); }
        if (!active()) return false;
        resolved = true; message = result.state;
        // The source may have advanced since this command; do not infer its
        // present status from the command kind or its original expected version.
        if (record) await onResolved(record);
        return true;
      } catch (err) {
        if (own(token)) {
          error = resolved ? 'confirmedRefresh' : err.code === 'confirmedStorage' ? 'confirmedStorage' : err.code === 'changed' ? 'changed' : err.code === 'invalidResult' ? 'invalidResult' : 'unconfirmed';
          onError(err);
        }
        return false;
      } finally { if (own(token)) { busy = false; onChange(); } }
    }
  };
  return Object.freeze(api);
}
