'use client';
import { CALL_STATUSES, type CallStatus } from '@humantech/contracts';
import { submit } from '@/lib/actions';

export const CALL_LABEL: Record<CallStatus, string> = {
  not_called: 'Not called yet', no_answer: 'No answer', busy: 'Busy', switched_off: 'Switched off', call_back: 'Call back later',
  interested: 'Interested', not_interested: 'Not interested', wrong_number: 'Wrong number',
};
export const CALL_TONE: Partial<Record<CallStatus, 'ok' | 'warn' | 'bad'>> = { interested: 'ok', call_back: 'warn', no_answer: 'warn', busy: 'warn', switched_off: 'warn', not_interested: 'bad', wrong_number: 'bad' };

/**
 * The status column of the calling sheet. Choosing how the call went saves at once and logs the call on the
 * candidate's timeline. "Interested" moves the candidate into My candidates.
 */
export function CallStatusSelect({ candidateId, value, back, label }: { candidateId: string; value: CallStatus; back: string; label: string }) {
  return (
    <form action={submit}>
      <input type="hidden" name="_path" value={`/candidates/${candidateId}/call`} /><input type="hidden" name="_method" value="POST" />
      <input type="hidden" name="_back" value={back} /><input type="hidden" name="_ok" value={`Call logged for ${label}`} />
      <select className="call-select" name="s:callStatus" defaultValue={value} data-tone={CALL_TONE[value] ?? ''} aria-label={`How did the call with ${label} go?`}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}>
        {value === 'not_called' && <option value="not_called" disabled>{CALL_LABEL.not_called}</option>}
        {CALL_STATUSES.filter((s) => s !== 'not_called').map((s) => <option key={s} value={s}>{CALL_LABEL[s]}</option>)}
      </select>
      <noscript><button className="btn sm">Save</button></noscript>
    </form>
  );
}
