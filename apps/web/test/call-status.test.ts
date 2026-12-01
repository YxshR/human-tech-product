import { describe, expect, it } from 'vitest';
import { CALL_STATUSES } from '@humantech/contracts';
import { CALL_LABEL, CALL_ORDER } from '../src/lib/call-labels';

describe('call status dropdown', () => {
  it('offers exactly the statuses the API accepts, each with a label', () => {
    expect([...CALL_ORDER]).toEqual([...CALL_STATUSES]);
    for (const s of CALL_STATUSES) expect(CALL_LABEL[s]).toBeTruthy();
  });
});
