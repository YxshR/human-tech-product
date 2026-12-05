import type { BankView, DocumentView, EmergencyContactView, EmployeeView, PersonalView, ProfessionalView, ProfileChangeView } from '@convoy/contracts';
import { MARITAL } from '@convoy/contracts';
import { can, load, myself, type PageProps } from '@/lib/data';
import { ActionButton, ActionForm, Callout, Card, Details, Empty, KV, NoAccess, Page, Pill, Table, Tabs, dash, fmtDate, fmtDateTime, humanize } from '@/components/ui';
import { AssetsCard, DocumentUpload, EducationCard, EmploymentCard, OwnDocumentsCard, ProfilePhoto } from '@/components/profile-sections';

export const metadata = { title: 'Profile' };

const TABS: Array<[string, string]> = [
  ['personal', 'Personal'], ['professional', 'Professional'], ['assets', 'Assets'], ['education', 'Education'], ['bank', 'Bank & cheque'],
  ['employment', 'Previous employment'], ['documents', 'Documents'], ['requests', 'Change requests'],
];
type Address = { line1?: string; line2?: string; city?: string; state?: string; postalCode?: string };
const addr = (a: Record<string, unknown> | undefined) => { const x = (a ?? {}) as Address; return [x.line1, x.line2, x.city, x.state, x.postalCode].filter(Boolean).join(', ') || '—'; };

export default async function Me({ searchParams }: PageProps) {
  const sp = await searchParams;
  const me = await myself();
  if (!me.employeeId) {
    return (
      <Page title="Profile" sub="Your own details in this company." sp={sp}>
        <Card><Empty icon="user" title="This sign-in has no employee profile">You can use the app with your role, but personal pages (profile, leave, attendance, payslips) need an employee record. If you are also an employee here, ask HR to link your sign-in on your employee page.</Empty></Card>
      </Page>
    );
  }
  const id = me.employeeId;
  const tab = TABS.some(([k]) => k === sp.tab) ? sp.tab! : 'personal';
  const back = `/me?tab=${tab}`;
  const [pro, docs] = await Promise.all([load<ProfessionalView>(`/employees/${id}/professional`), load<DocumentView[]>(`/employees/${id}/documents`)]);
  const [upload, background] = await Promise.all([can('document.upload_own'), can('profile.update_own_background')]);
  const name = pro?.name ?? 'You';
  return (
    <Page title="Profile" sub="Your details in this company. Some you can add yourself; for the rest, send HR a change request and they update your record." sp={sp}
      lead={<ProfilePhoto employeeId={id} name={name} docs={docs} />}>
      <Tabs base="/me" current={tab} items={TABS} />
      {tab === 'personal' && <Personal id={id} back={back} docs={docs} canUpload={upload} name={name} editable={background} />}
      {tab === 'professional' && <Professional p={pro} />}
      {tab === 'assets' && <AssetsCard employeeId={id} back={back} self />}
      {tab === 'education' && <EducationCard employeeId={id} back={back} editable={background} docs={docs} canUpload={upload} />}
      {tab === 'bank' && <Bank id={id} back={back} docs={docs} canUpload={upload} />}
      {tab === 'employment' && <EmploymentCard employeeId={id} back={back} editable={background} docs={docs} canUpload={upload} />}
      {tab === 'documents' && <OwnDocumentsCard employeeId={id} back={back} docs={docs} canUpload={upload} />}
      {tab === 'requests' && <Requests id={id} />}
    </Page>
  );
}

async function Personal({ id, back, docs, canUpload, name, editable }: { id: string; back: string; docs: DocumentView[] | null; canUpload: boolean; name: string; editable: boolean }) {
  const [p, contacts, mine, e] = await Promise.all([
    load<PersonalView>(`/employees/${id}/personal`), load<EmergencyContactView[]>(`/employees/${id}/emergency-contacts`), load<ProfileChangeView[]>('/profile-changes'),
    load<EmployeeView>(`/employees/${id}`),
  ]);
  if (p === null) return <NoAccess what="your personal details" />;
  const pending = (mine ?? []).some((c) => c.employeeId === id && c.status === 'pending');
  const hasPhoto = !!docs?.some((d) => d.documentType === 'photo');
  return (
    <>
      <Card title="About you">
        <KV items={[
          ['Name', name], ['Your phone', dash(e?.phone)], ['Personal e-mail', dash(e?.personalEmail)], ['Date of birth', fmtDate(p.dateOfBirth)], ['Gender', humanize(p.gender) || '—'], ['Marital status', humanize(p.maritalStatus) || '—'], ['Nationality', dash(p.nationality)],
          ["Father's name", dash(p.fatherName)], ["Father's phone", dash(p.fatherPhone)], ["Mother's name", dash(p.motherName)], ["Mother's phone", dash(p.motherPhone)],
          ['Current address', addr(p.currentAddress)], ['Permanent address', addr(p.permanentAddress)],
        ]} />
      </Card>
      <Card title="Emergency contacts" desc={editable ? 'Who the company calls if something happens to you at work. Keep at least one, and up to five.' : 'Who the company calls if something happens to you at work. HR keeps this list: ask them to add or change someone.'} wide>
        {contacts === null ? <NoAccess what="this section" /> : (
          <>
            <Table rows={contacts} cols={[
              { h: 'Name', c: (c) => c.name }, { h: 'Relationship', c: (c) => c.relationship }, { h: 'Phone', c: (c) => c.phone },
              { h: '', c: (c) => editable && <ActionButton method="DELETE" path={`/employees/${id}/emergency-contacts/${c.id}`} back={back} ok="Contact removed" button="Remove" tone="danger" confirm={`Remove ${c.name} as your emergency contact?`} /> },
            ]} empty={<Empty icon="phone" title="No emergency contact yet">{editable ? 'Add a family member or friend who can be reached quickly.' : 'Ask HR to add one: a family member or friend who can be reached quickly.'}</Empty>} />
            {editable && contacts.length < 5 && (
              <Details summary="Add an emergency contact">
                <ActionForm cols path={`/employees/${id}/emergency-contacts`} back={back} ok="Contact added" button="Add contact" fields={[
                  { name: 's:name', label: 'Name', required: true }, { name: 's:relationship', label: 'Relationship', required: true, placeholder: 'e.g. Father, Spouse, Friend' },
                  { name: 's:phone', label: 'Phone', kind: 'tel', required: true },
                ]} />
              </Details>
            )}
          </>
        )}
      </Card>
      {canUpload && (
        <Card title={hasPhoto ? 'Change your photo' : 'Add your photo'} desc="A clear, recent photo of your face. It appears on your profile.">
          <DocumentUpload employeeId={id} back={back} fixedType="photo" title="Profile photo" button="Upload photo" />
        </Card>
      )}
      <Card title="Ask HR for a change" desc="Fill in only what should change and leave the rest empty. HR reviews every request before your record is updated.">
        {pending ? <Callout tone="warn" title="You already have a request waiting"><p>You can send another once HR has reviewed it, or cancel it under Change requests.</p></Callout> : (
          <ActionForm cols path="/profile-changes" back={back} ok="Sent to HR for review" button="Send for review" fields={[
            { name: 's:changes.phone', label: 'Your phone', kind: 'tel' }, { name: 's:changes.personalEmail', label: 'Personal email', kind: 'email' },
            { name: 's:changes.maritalStatus', label: 'Marital status', kind: 'select', options: MARITAL.map((m) => [m, humanize(m)]) },
            { name: 's:changes.fatherName', label: "Father's name" }, { name: 's:changes.fatherPhone', label: "Father's phone", kind: 'tel' },
            { name: 's:changes.motherName', label: "Mother's name" }, { name: 's:changes.motherPhone', label: "Mother's phone", kind: 'tel' },
            { name: 's:changes.currentAddress.line1', label: 'New address: house, street' }, { name: 's:changes.currentAddress.city', label: 'City' }, { name: 's:changes.currentAddress.state', label: 'State' }, { name: 's:changes.currentAddress.postalCode', label: 'PIN code' },
          ]} />
        )}
      </Card>
    </>
  );
}

function Professional({ p }: { p: ProfessionalView | null }) {
  if (p === null) return <NoAccess what="your work details" />;
  return (
    <Card title="Your work details" desc="Kept by HR. If something here is wrong, tell HR.">
      <KV items={[
        ['Employee ID', p.employeeNumber], ['Name', p.name], ['Branch', dash(p.branch)], ['Team (department)', dash(p.department)], ['Designation', dash(p.designation)],
        ['Reports to', p.manager ? `${p.manager}${p.managerEmail ? ` · ${p.managerEmail}` : ''}` : '—'], ['Official e-mail', dash(p.workEmail)], ['Office number', dash(p.officePhone)],
        ['Employment', humanize(p.employmentType)], ['Status', <Pill key="s">{p.employmentStatus}</Pill>], ['Joined', fmtDate(p.joinedAt)],
      ]} />
    </Card>
  );
}

async function Bank({ id, back, docs, canUpload }: { id: string; back: string; docs: DocumentView[] | null; canUpload: boolean }) {
  const accounts = await load<BankView[]>(`/employees/${id}/bank`);
  const cheques = (docs ?? []).filter((d) => d.documentType === 'cancelled_cheque' || d.documentType === 'bank_proof');
  return (
    <>
      <Card wide title="Salary account" desc="For your safety only the last 4 digits are ever shown. To add or change the account, send HR a cancelled cheque below: finance enters it and someone else verifies it.">
        {accounts === null ? <NoAccess what="bank details" /> : (
          <Table rows={accounts} cols={[
            { h: 'Account', c: (b) => <div className="stack"><strong>{b.accountNumberMasked}</strong><span className="muted">{b.accountHolderName}</span></div> },
            { h: 'Bank', c: (b) => <div className="stack"><span>{b.bankName ?? '—'}</span><span className="muted">{b.ifsc ?? ''}</span></div> },
            { h: 'Contact number', c: (b) => b.contactPhone ?? '—' },
            { h: 'From', c: (b) => fmtDate(b.effectiveFrom) },
            { h: 'Status', c: (b) => <Pill tone={b.status === 'verified' ? 'ok' : b.status === 'rejected' ? 'bad' : b.status === 'pending_verification' ? 'warn' : undefined}>{b.status === 'pending_verification' ? 'Waiting for verification' : humanize(b.status)}</Pill> },
          ]} empty={<Empty icon="card" title="No salary account yet">Upload a cancelled cheque below so finance can add it.</Empty>} />
        )}
      </Card>
      <Card wide title="Cancelled cheque and bank proof">
        <Table rows={cheques} cols={[
          { h: 'Document', c: (d) => d.title ?? humanize(d.documentType) }, { h: 'Added', c: (d) => fmtDateTime(d.createdAt) },
          { h: 'Checked by HR', c: (d) => (d.review === 'verified' ? <Pill tone="ok">Verified</Pill> : d.review === 'rejected' ? <div className="stack"><Pill tone="bad">Turned down</Pill>{d.reviewNote && <span className="muted">{d.reviewNote}</span>}<span className="muted">Please upload another.</span></div> : <Pill>Not yet</Pill>) },
          { h: '', c: (d) => d.status === 'clean' && <a className="btn sm" href={`/dl/doc/${d.id}`}>Download</a> },
        ]} empty={<Empty icon="upload" title="Nothing uploaded">A cancelled (blank) cheque shows your name, account number and IFSC in one place.</Empty>} />
      </Card>
      {canUpload && (
        <Card title="Upload a cancelled cheque" desc="Write CANCELLED across a blank cheque from your salary account, then take a clear photo or scan.">
          <DocumentUpload employeeId={id} back={back} fixedType="cancelled_cheque" title="Cancelled cheque" button="Upload cheque" />
        </Card>
      )}
    </>
  );
}

async function Requests({ id }: { id: string }) {
  const mine = (await load<ProfileChangeView[]>('/profile-changes')) ?? [];
  return (
    <Card title="Your change requests" wide desc="Requests you sent to HR and what happened to them.">
      <Table rows={mine.filter((c) => c.employeeId === id)} cols={[
        { h: 'Sent', c: (c) => fmtDateTime(c.createdAt) }, { h: 'What you asked to change', c: (c) => Object.keys(c.changes).map(humanize).join(', ') },
        { h: 'Status', c: (c) => <Pill>{c.status === 'pending' ? 'Waiting' : c.status}</Pill> }, { h: 'HR comment', c: (c) => c.reviewComment ?? '' },
        { h: '', c: (c) => c.status === 'pending' && <ActionButton path={`/profile-changes/${c.id}/cancel`} back="/me?tab=requests" ok="Request cancelled" button="Cancel request" confirm="Cancel this change request?" /> },
      ]} empty={<Empty icon="edit" title="No requests yet">Requests you send to HR appear here with their status.</Empty>} />
    </Card>
  );
}
