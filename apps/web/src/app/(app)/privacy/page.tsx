import { PRIVACY_REQUEST_TYPES, PRIVACY_TRANSITIONS, RETENTION_ENTITIES, type PrivacyNoticesView, type PrivacyRequestView, type RetentionView } from '@convoy/contracts';
import { can, employeeOptions, load, type PageProps } from '@/lib/data';
import { ActionForm, Card, Page, Pill, Table, Tabs, fmtDate, humanize, NoAccess } from '@/components/ui';

export const metadata = { title: 'Privacy' };

export default async function Privacy({ searchParams }: PageProps) {
  const sp = await searchParams;
  const manage = await can('privacy.manage');
  const tab = manage && sp.tab === 'retention' ? 'retention' : manage && sp.tab === 'notices' ? 'notices' : 'requests';
  return (
    <Page title="Privacy requests" sub={manage ? 'Requests from people to see, correct or delete their personal data, and the rules for how long data is kept.' : 'Ask your company to show you, correct or delete the personal data it holds about you.'} sp={sp}>
      {manage && <Tabs base="/privacy" current={tab} items={[['requests', 'Requests'], ['retention', 'Retention'], ['notices', 'Notices']]} />}
      {tab === 'requests' ? <Requests manage={manage} /> : tab === 'retention' ? <Retention /> : <Notices />}
    </Page>
  );
}

async function Requests({ manage }: { manage: boolean }) {
  const rows = await load<PrivacyRequestView[]>('/privacy-requests');
  const people = manage ? await employeeOptions() : [];
  const back = '/privacy';
  if (rows === null) return <NoAccess what="this section" />;
  return (
    <>
      <Card wide>
        <Table rows={rows} cols={[
          { h: 'Received', c: (r) => fmtDate(r.createdAt) }, { h: 'Type', c: (r) => humanize(r.requestType) }, { h: 'Details', c: (r) => r.details ?? '—' }, { h: 'Due', c: (r) => fmtDate(r.dueAt) },
          { h: 'Status', c: (r) => <><Pill tone={r.status === 'completed' ? 'ok' : r.status === 'rejected' ? 'bad' : 'warn'}>{humanize(r.status)}</Pill>{r.resolutionNote ? <div className="muted">{r.resolutionNote}</div> : null}</> },
          { h: '', c: (r) => manage && (PRIVACY_TRANSITIONS[r.status] ?? []).length > 0 && (
            <ActionForm inline path={`/privacy-requests/${r.id}/status`} back={back} ok="Request updated" button="Update" fields={[
              { name: 's:status', label: 'Move to', kind: 'select', required: true, options: (PRIVACY_TRANSITIONS[r.status] ?? []).map((s) => [s, humanize(s)]) }, { name: 's:resolutionNote', label: 'Note (needed to complete or reject)' },
            ]} />
          ) },
        ]} empty="No requests." />
        <p className="muted">Requests must be answered within 30 days. Completing an erasure request records the decision; removing data itself is done by the Convoy team.</p>
      </Card>
      <Card title={manage ? 'Log a request' : 'Make a request'}>
        <ActionForm path="/privacy-requests" back={back} ok="Request recorded" button="Submit" fields={[
          { name: 's:requestType', label: 'Type', kind: 'select', required: true, options: PRIVACY_REQUEST_TYPES.map((t) => [t, humanize(t)]) },
          ...(manage ? [{ name: 's:subjectEmployeeId', label: 'About employee (optional)', kind: 'select' as const, options: people }] : []),
          { name: 's:details', label: 'Details', kind: 'textarea' },
        ]} />
      </Card>
    </>
  );
}

async function Notices() {
  const n = (await load<PrivacyNoticesView>('/privacy-notices')) ?? { candidateNotice: null, documentNotice: null };
  return (
    <Card title="Notices about personal data" desc="Your company’s own wording, shown where the details are entered. Convoy does not supply legal text: write what your company has agreed with its adviser. Leave a box empty to show nothing.">
      <ActionForm method="PUT" path="/privacy-notices" back="/privacy?tab=notices" ok="Notices saved" button="Save" fields={[
        { name: 'z:candidateNotice', label: 'For candidates', kind: 'textarea', maxLength: 2000, value: n.candidateNotice ?? '', placeholder: 'For example: what details you keep about a candidate, why, and who they can ask to see or remove them.',
          hint: 'Recruiters see this when they add a candidate and tick a box once the candidate has been told and agreed. The time and the recruiter are recorded.' },
        { name: 'z:documentNotice', label: 'For employees uploading documents', kind: 'textarea', maxLength: 2000, value: n.documentNotice ?? '', placeholder: 'For example: why the company keeps these documents and who can see them.',
          hint: 'Shown to an employee above the upload form for their own papers.' },
      ]} />
    </Card>
  );
}

async function Retention() {
  const rows = (await load<RetentionView[]>('/retention-policies')) ?? [];
  return (
    <>
      <Card wide>
        <Table rows={rows} cols={[{ h: 'Data', c: (r) => humanize(r.entityType) }, { h: 'Keep for (months)', right: true, c: (r) => r.retainMonths }, { h: 'Then', c: (r) => humanize(r.actionAfter) }, { h: 'Legal basis', c: (r) => r.legalBasis ?? '—' }]} empty="No retention rules set." />
        <p className="muted">Rules are recorded here. Applying them is a deliberate, reviewed step by the Convoy team; nothing is deleted automatically.</p>
      </Card>
      <Card title="Set a rule">
        <ActionForm method="PUT" path="/retention-policies" back="/privacy?tab=retention" ok="Retention rule saved" button="Save" fields={[
          { name: 's:entityType', label: 'Data', kind: 'select', required: true, options: RETENTION_ENTITIES.map((e) => [e, humanize(e)]) }, { name: 'n:retainMonths', label: 'Keep for (months)', kind: 'number', required: true, min: 1 },
          { name: 's:actionAfter', label: 'Then', kind: 'select', required: true, options: [['anonymise', 'Anonymise'], ['delete', 'Delete'], ['archive', 'Archive']] }, { name: 's:legalBasis', label: 'Legal basis' },
        ]} />
      </Card>
    </>
  );
}
