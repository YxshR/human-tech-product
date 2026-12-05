import { describe, expect, it } from 'vitest';
import { CANDIDATE_FIELDS, createCandidate, candidateListQuery, payEarning, recordEarning, setCandidateField } from '@convoy/contracts';
import { addDays, earningStatus } from '../src/recruitment/recruiter.service';

describe('how an earning reads', () => {
  it('pending becomes eligible on its date; the older "active" is approved; paid and void stay as they are', () => {
    expect(earningStatus('pending', '2026-06-10', '2026-06-09')).toBe('pending');
    expect(earningStatus('pending', '2026-06-10', '2026-06-10')).toBe('eligible');
    expect(earningStatus('pending', '2026-06-10', '2026-07-01')).toBe('eligible');
    expect(earningStatus('active', null, '2026-06-10')).toBe('approved');
    expect(earningStatus('active', '2099-01-01', '2026-06-10')).toBe('approved');
    expect(earningStatus('paid', '2026-01-01', '2026-06-10')).toBe('paid');
    expect(earningStatus('void', null, '2026-06-10')).toBe('void');
  });
  it('the eligibility date is whole days after joining, across months and leap years', () => {
    expect(addDays('2026-01-01', 90)).toBe('2026-04-01');
    expect(addDays('2026-12-05', 90)).toBe('2027-03-05');
    expect(addDays('2024-01-01', 90)).toBe('2024-03-31');   // leap year
    expect(addDays('2026-03-31', 0)).toBe('2026-03-31');
  });
});

describe('what the forms may send', () => {
  const base = { firstName: 'Asha', phone: '+919820012345' };
  it('a calling-sheet entry carries skills, the first call, a note and custom answers', () => {
    const v = createCandidate.parse({ ...base, skills: ['Java', 'Java', 'SQL'], qualification: 'B.Tech', callStatus: 'interested', note: 'Keen', custom: { visa_status: 'H1B', years_abroad: 2 } });
    expect(v.skills).toEqual(['Java', 'SQL']);
    expect(v).toMatchObject({ qualification: 'B.Tech', callStatus: 'interested', note: 'Keen', custom: { visa_status: 'H1B', years_abroad: 2 } });
    expect(createCandidate.safeParse({ ...base, callStatus: 'shouted' }).success).toBe(false);
    expect(createCandidate.safeParse({ ...base, custom: { 'Bad Key': 1 } }).success).toBe(false);
    expect(createCandidate.safeParse({ firstName: 'Asha' }).success).toBe(false);
  });
  it('the sheet filters take days and a follow-up window', () => {
    expect(candidateListQuery.parse({ calledFrom: '2026-12-01', calledTo: '2026-12-05', followUp: 'overdue' })).toMatchObject({ calledFrom: '2026-12-01', followUp: 'overdue' });
    expect(candidateListQuery.safeParse({ calledFrom: '05/12/2026' }).success).toBe(false);
    expect(candidateListQuery.safeParse({ followUp: 'soon' }).success).toBe(false);
  });
  it('an earning may name its placement and eligibility date; paying needs a date', () => {
    const e = { userId: '6f183a6b-9975-45b6-a2af-90a3c8167de8', kind: 'incentive', amount: '5000.00', earnedOn: '2026-12-05', title: 'Acme placement' };
    expect(recordEarning.safeParse({ ...e, candidateId: '6f183a6b-9975-45b6-a2af-90a3c8167de9', eligibleOn: '2027-03-05' }).success).toBe(true);
    expect(recordEarning.safeParse({ ...e, eligibleOn: 'soon' }).success).toBe(false);
    expect(payEarning.safeParse({}).success).toBe(false);
    expect(payEarning.safeParse({ paidOn: '2026-12-05' }).success).toBe(true);
  });
  it('a field setting changes a label, order, shown or required, and nothing else', () => {
    expect(setCandidateField.parse({ label: ' Position ' })).toEqual({ label: 'Position' });
    expect(setCandidateField.parse({ label: null, position: 15 })).toEqual({ label: null, position: 15 });
    expect(setCandidateField.safeParse({}).success).toBe(false);
    expect(setCandidateField.safeParse({ key: 'role' }).success).toBe(false);
    expect(setCandidateField.safeParse({ position: 1000 }).success).toBe(false);
  });
  it('built-in keys are unique and the name is the only locked one', () => {
    const keys = CANDIDATE_FIELDS.map((f) => f.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(CANDIDATE_FIELDS.filter((f) => 'locked' in f && f.locked).map((f) => f.key)).toEqual(['firstName']);
  });
});
