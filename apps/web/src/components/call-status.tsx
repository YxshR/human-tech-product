'use client';
import type { CallStatus } from '@humantech/contracts';
import { submit } from '@/lib/actions';
import { CALL_LABEL, CALL_ORDER, CALL_TONE } from '@/lib/call-labels';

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
        {CALL_ORDER.filter((s) => s !== 'not_called').map((s) => <option key={s} value={s}>{CALL_LABEL[s]}</option>)}
      </select>
      <noscript><button className="btn sm">Save</button></noscript>
    </form>
  );
}
