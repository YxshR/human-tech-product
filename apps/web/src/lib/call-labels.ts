import type { CallStatus } from '@humantech/contracts';

// Kept here (not imported from the contracts) so the browser does not download the validation library for one list.
// test/call-status.test.ts checks it matches CALL_STATUSES.
export const CALL_ORDER: readonly CallStatus[] = ['not_called', 'no_answer', 'busy', 'switched_off', 'call_back', 'interested', 'not_interested', 'wrong_number'];
export const CALL_LABEL: Record<CallStatus, string> = {
  not_called: 'Not called yet', no_answer: 'No answer', busy: 'Busy', switched_off: 'Switched off', call_back: 'Call back later',
  interested: 'Interested', not_interested: 'Not interested', wrong_number: 'Wrong number',
};
export const CALL_TONE: Partial<Record<CallStatus, 'ok' | 'warn' | 'bad'>> = { interested: 'ok', call_back: 'warn', no_answer: 'warn', busy: 'warn', switched_off: 'warn', not_interested: 'bad', wrong_number: 'bad' };
