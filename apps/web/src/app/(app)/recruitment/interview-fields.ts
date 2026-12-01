import { INTERVIEW_MODES, type CandidateView } from '@humantech/contracts';
import { humanize, type FieldSpec } from '@/components/ui';

/** The schedule form, shared with the candidate page (which leaves out the candidate). */
export function interviewFields(candidates?: CandidateView[]): FieldSpec[] {
  return [
    ...(candidates ? [{ name: 's:candidateId', label: 'Candidate', kind: 'select' as const, required: true, options: candidates.map((c) => [c.id, `${`${c.firstName} ${c.lastName ?? ''}`.trim()} (${c.candidateCode})`] as [string, string]) }] : []),
    { name: 's:roundName', label: 'Round', required: true, placeholder: 'For example: Technical round 1' },
    { name: 't:scheduledAt', label: 'Date and time', kind: 'datetime-local' as const, required: true, hint: 'India time.' },
    { name: 'n:durationMinutes', label: 'Length (minutes)', kind: 'number' as const, value: 60, min: 5, max: 600 },
    { name: 's:mode', label: 'How', kind: 'select' as const, required: true, value: 'video', options: INTERVIEW_MODES.map((m) => [m, humanize(m)] as [string, string]) },
    { name: 's:location', label: 'Meeting link or address' }, { name: 's:interviewer', label: 'Interviewer' },
  ];
}

