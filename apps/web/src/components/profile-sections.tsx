import {
  ASSET_TYPES, EDUCATION_LEVELS, OWN_DOCUMENT_TYPES, DOCUMENT_TYPES,
  type AssetView, type DocumentView, type EducationView, type PreviousEmploymentView,
} from '@convoy/contracts';
import { uploadDocument } from '@/lib/actions';
import { can, load, today } from '@/lib/data';
import { ActionButton, ActionForm, Avatar, Callout, Card, Details, Empty, Fields, NoAccess, Pill, Table, fmtDate, fmtDateTime, humanize } from './ui';
import { SubmitButton } from './submit-button';

/** The person's photo when one was uploaded as a "photo" document, otherwise their initials. */
export function ProfilePhoto({ employeeId, name, docs }: { employeeId: string; name: string; docs: DocumentView[] | null }) {
  const photo = docs?.find((d) => d.documentType === 'photo' && d.status === 'clean' && d.contentType !== 'application/pdf');
  // The document id in the address makes a new photo show up straight away instead of the browser's cached one.
  return photo ? <img className="profile-photo" src={`/photo/${employeeId}?v=${photo.id}`} alt={`Photo of ${name}`} width={88} height={88} /> : <Avatar name={name} size="lg" />;
}

/** Upload one file to an employee's documents. `types` limits what can be chosen (an employee uploading their own). */
export function DocumentUpload({ employeeId, back, types, fixedType, educationId, previousEmploymentId, title, button = 'Upload' }: {
  employeeId: string; back: string; types?: readonly string[]; fixedType?: string; educationId?: string; previousEmploymentId?: string; title?: string; button?: string;
}) {
  return (
    <form action={uploadDocument} className="form">
      <input type="hidden" name="employeeId" value={employeeId} /><input type="hidden" name="_back" value={back} />
      {educationId && <input type="hidden" name="educationId" value={educationId} />}{previousEmploymentId && <input type="hidden" name="previousEmploymentId" value={previousEmploymentId} />}
      {fixedType ? <input type="hidden" name="documentType" value={fixedType} /> : <Fields fields={[{ name: 'documentType', label: 'What is it', kind: 'select', required: true, options: (types ?? DOCUMENT_TYPES).map((t) => [t, DOC_LABEL[t] ?? humanize(t)]) }]} />}
      {title !== undefined ? <input type="hidden" name="title" value={title} /> : <Fields fields={[{ name: 'title', label: 'Title', placeholder: 'Optional, e.g. Aadhaar card' }]} />}
      <label><span>File<span className="req" aria-hidden="true">*</span></span><input type="file" name="file" accept={fixedType === 'photo' ? 'image/jpeg,image/png' : 'application/pdf,image/jpeg,image/png'} required /><span className="hint">{fixedType === 'photo' ? 'JPG or PNG.' : 'PDF, JPG or PNG.'}</span></label>
      <SubmitButton tone="primary">{button}</SubmitButton>
    </form>
  );
}
export const DOC_LABEL: Record<string, string> = {
  photo: 'Photo', id_proof: 'ID proof (Aadhaar, passport…)', address_proof: 'Address proof', pan_card: 'PAN card', education: 'Education certificate', experience: 'Experience or relieving letter',
  offer_letter: 'Offer letter', contract: 'Contract', bank_proof: 'Bank proof (passbook or statement)', cancelled_cheque: 'Cancelled (blank) cheque', other: 'Other',
};

// ---- assets -------------------------------------------------------------------------------------------------------------
export async function AssetsCard({ employeeId, back, self }: { employeeId: string; back: string; self: boolean }) {
  const rows = await load<AssetView[]>(`/employees/${employeeId}/assets`);
  if (rows === null) return <NoAccess what="assets" />;
  const manage = !self && (await can('asset.manage'));
  const pending = rows.filter((a) => !a.returnedOn && !a.acknowledgedAt);
  return (
    <>
      {self && pending.length > 0 && <Callout tone="warn" title={`Please confirm ${pending.length === 1 ? 'this asset' : `these ${pending.length} assets`}`}><p>Check the details, then press “I have received it”. That is your undertaking to look after company property and return it when asked.</p></Callout>}
      <Card wide title="Company assets" desc={self ? 'Laptops, phones, SIM cards and other company property in your hands.' : 'Company property issued to this person, and whether they have confirmed receiving it.'}>
        <Table rows={rows} cols={[
          { h: 'Asset', c: (a) => <div className="stack"><strong>{humanize(a.assetType)}{a.quantity > 1 ? ` × ${a.quantity}` : ''}</strong><span className="muted">{[a.description, a.serialNumber && `S/N ${a.serialNumber}`, a.assetTag && `Tag ${a.assetTag}`].filter(Boolean).join(' · ') || '—'}</span>{(a.imei || a.imei2 || a.simNumber || a.simCarrier || a.iccid) && <span className="muted">{[a.imei && `IMEI ${a.imei}`, a.imei2 && `IMEI 2 ${a.imei2}`, a.simNumber && `SIM ${a.simNumber}`, a.simCarrier, a.iccid && `ICCID ${a.iccid}`].filter(Boolean).join(' · ')}</span>}{a.accessories && <span className="muted">With: {a.accessories}</span>}{a.simDeactivatedOn && <span className="muted">SIM switched off on {fmtDate(a.simDeactivatedOn)}</span>}</div> },
          { h: 'Issued', c: (a) => <div className="stack"><span>{fmtDate(a.issuedOn)}</span>{a.conditionOnIssue && <span className="muted">{a.conditionOnIssue}</span>}</div> },
          { h: 'Undertaking', c: (a) => (a.acknowledgedAt ? <Pill tone="ok">{`Confirmed ${fmtDate(a.acknowledgedAt)}`}</Pill> : a.returnedOn ? '—' : <Pill tone="warn">Not confirmed yet</Pill>) },
          { h: 'Returned', c: (a) => (a.returnedOn ? <div className="stack"><span>{fmtDate(a.returnedOn)}</span>{a.conditionOnReturn && <span className="muted">{a.conditionOnReturn}</span>}</div> : <div className="stack">{a.overdue ? <Pill tone="bad">Overdue</Pill> : <Pill tone="info">With {self ? 'you' : 'them'}</Pill>}{a.dueBackOn && <span className="muted">Due back {fmtDate(a.dueBackOn)}</span>}</div>) },
          { h: '', c: (a) => (
            <>
              {self && !a.returnedOn && !a.acknowledgedAt && <ActionButton path={`/assets/${a.id}/acknowledge`} back={back} ok="Thank you: receipt confirmed" button="I have received it" tone="primary" confirm={`Confirm you have received this ${humanize(a.assetType).toLowerCase()} in the condition described, and will look after it and return it when asked?`} />}
              {manage && !a.returnedOn && (
                <Details summary="Mark returned">
                  <ActionForm path={`/assets/${a.id}/return`} back={back} ok="Asset marked as returned" button="Save" fields={[
                    { name: 'd:returnedOn', label: 'Returned on', kind: 'date', required: true, value: today() }, { name: 's:conditionOnReturn', label: 'Condition', placeholder: 'For example: good, screen scratched' },
                  ]} />
                </Details>
              )}
              {manage && !a.returnedOn && (
                <Details summary="Due date and SIM">
                  <ActionForm method="PATCH" path={`/assets/${a.id}`} back={back} ok="Asset updated" button="Save" fields={[
                    { name: 'z:dueBackOn', label: 'Due back on', kind: 'date', value: a.dueBackOn ?? '', hint: 'Optional. After this day the asset shows as overdue here and in the asset register.' },
                    ...(a.simNumber || a.iccid || a.assetType === 'sim_card' ? [{ name: 'z:simDeactivatedOn', label: 'SIM switched off on', kind: 'date' as const, value: a.simDeactivatedOn ?? '', max: today(), hint: 'The day the carrier deactivated the SIM. Leave empty while it is live.' }] : []),
                  ]} />
                </Details>
              )}
            </>
          ) },
        ]} empty={<Empty icon="laptop" title="No assets">{self ? 'When the company gives you a laptop, phone or other equipment, it is listed here for you to confirm.' : manage ? 'Issue an asset below.' : 'Nothing has been issued.'}</Empty>} />
      </Card>
      {manage && (
        <Card title="Issue an asset" desc="The employee is told and asked to confirm they received it.">
          <ActionForm path={`/employees/${employeeId}/assets`} back={back} ok="Asset issued" button="Issue asset" fields={[
            { name: 's:assetType', label: 'Asset', kind: 'select', required: true, options: ASSET_TYPES.map((t) => [t, humanize(t)]) },
            { name: 's:description', label: 'Brand and model', placeholder: 'For example: Dell Latitude 5440, 16 GB' }, { name: 's:serialNumber', label: 'Serial number' }, { name: 's:assetTag', label: 'Asset tag', hint: 'The company’s own label on the item.' },
            { name: 'n:quantity', label: 'How many', kind: 'number', min: 1, value: 1, hint: 'More than 1 for chargers, cables or cards.' },
            { name: 's:imei', label: 'IMEI', hint: 'Phones only: 15 digits.' }, { name: 's:imei2', label: 'IMEI 2', hint: 'Dual-SIM phones only: the second 15 digits.' }, { name: 's:simNumber', label: 'SIM mobile number', kind: 'tel' }, { name: 's:simCarrier', label: 'SIM carrier', placeholder: 'Airtel, Jio, Vi…' }, { name: 's:iccid', label: 'SIM ICCID', hint: 'The 19 or 20 digits printed on the SIM card.' }, { name: 's:accessories', label: 'Accessories handed over', placeholder: 'Charger, bag, mouse…' },
            { name: 'd:issuedOn', label: 'Issued on', kind: 'date', required: true, value: today() }, { name: 'd:dueBackOn', label: 'Due back on', kind: 'date', min: today(), hint: 'Optional. For something lent for a fixed time.' }, { name: 's:conditionOnIssue', label: 'Condition', placeholder: 'For example: new, with charger' },
          ]} />
        </Card>
      )}
    </>
  );
}

// ---- education ----------------------------------------------------------------------------------------------------------
export async function EducationCard({ employeeId, back, editable, docs, canUpload }: { employeeId: string; back: string; editable: boolean; docs: DocumentView[] | null; canUpload: boolean }) {
  const rows = await load<EducationView[]>(`/employees/${employeeId}/education`);
  if (rows === null) return <NoAccess what="education" />;
  const certs = (id: string) => (docs ?? []).filter((d) => d.educationId === id);
  return (
    <>
      <Card wide title="Education" desc="From class 10 onwards: school, college and any higher studies, with the certificates.">
        <Table rows={rows} cols={[
          { h: 'Level', c: (e) => <Pill tag>{humanize(e.level)}</Pill> },
          { h: 'Qualification', c: (e) => <div className="stack"><strong>{e.qualification}</strong><span className="muted">{[e.institution, e.boardUniversity].filter(Boolean).join(' · ')}</span></div> },
          { h: 'Year', c: (e) => e.yearOfPassing ?? '—' }, { h: 'Score', c: (e) => e.score ?? '—' },
          { h: 'Certificate', c: (e) => { const d = certs(e.id); return d.length ? <div className="stack">{d.map((x) => <a key={x.id} href={`/dl/doc/${x.id}`}>{x.filename ?? 'Download'}</a>)}</div> : <span className="muted">Not uploaded</span>; } },
          { h: '', c: (e) => (
            <>
              {canUpload && <Details summary="Upload certificate"><DocumentUpload employeeId={employeeId} back={back} fixedType="education" educationId={e.id} title={`${e.qualification} certificate`} button="Upload certificate" /></Details>}
              {editable && certs(e.id).length === 0 && <ActionButton method="DELETE" path={`/education/${e.id}`} back={back} ok="Removed" button="Remove" tone="danger" confirm={`Remove ${e.qualification}?`} />}
            </>
          ) },
        ]} empty={<Empty icon="school" title="No education added">{editable ? 'Add your qualifications below, starting with class 10.' : 'Nothing recorded yet.'}</Empty>} />
      </Card>
      {editable && (
        <Card title="Add a qualification">
          <ActionForm path={`/employees/${employeeId}/education`} back={back} ok="Qualification added" button="Add" fields={[
            { name: 's:level', label: 'Level', kind: 'select', required: true, options: EDUCATION_LEVELS.map((l) => [l, humanize(l)]) },
            { name: 's:qualification', label: 'Qualification', required: true, placeholder: 'For example: B.Tech, Computer Science' },
            { name: 's:institution', label: 'School or college', required: true }, { name: 's:boardUniversity', label: 'Board or university', placeholder: 'For example: CBSE, Mumbai University' },
            { name: 'n:yearOfPassing', label: 'Year of passing', kind: 'number', min: 1950, max: 2100 }, { name: 's:score', label: 'Marks or grade', placeholder: 'For example: 82% or 8.4 CGPA' },
          ]} />
        </Card>
      )}
    </>
  );
}

// ---- previous employment ------------------------------------------------------------------------------------------------
export async function EmploymentCard({ employeeId, back, editable, docs, canUpload }: { employeeId: string; back: string; editable: boolean; docs: DocumentView[] | null; canUpload: boolean }) {
  const rows = await load<PreviousEmploymentView[]>(`/employees/${employeeId}/previous-employment`);
  if (rows === null) return <NoAccess what="previous employment" />;
  const files = (id: string) => (docs ?? []).filter((d) => d.previousEmploymentId === id);
  return (
    <>
      <Card wide title="Previous employment" desc="Earlier employers, with the experience or relieving letters.">
        <Table rows={rows} cols={[
          { h: 'Employer', c: (j) => <div className="stack"><strong>{j.employerName}</strong><span className="muted">{j.designation ?? ''}</span></div> },
          { h: 'From – to', c: (j) => `${fmtDate(j.fromDate)} – ${fmtDate(j.toDate)}` },
          { h: 'Why they left', c: (j) => j.reasonForLeaving ?? '—' },
          { h: 'Reference', c: (j) => (j.referenceName ? `${j.referenceName}${j.referencePhone ? ` · ${j.referencePhone}` : ''}` : '—') },
          { h: 'Documents', c: (j) => { const d = files(j.id); return d.length ? <div className="stack">{d.map((x) => <a key={x.id} href={`/dl/doc/${x.id}`}>{x.filename ?? 'Download'}</a>)}</div> : <span className="muted">None</span>; } },
          { h: '', c: (j) => (
            <>
              {canUpload && <Details summary="Upload letter"><DocumentUpload employeeId={employeeId} back={back} fixedType="experience" previousEmploymentId={j.id} title={`${j.employerName} letter`} button="Upload" /></Details>}
              {editable && files(j.id).length === 0 && <ActionButton method="DELETE" path={`/previous-employment/${j.id}`} back={back} ok="Removed" button="Remove" tone="danger" confirm={`Remove ${j.employerName}?`} />}
            </>
          ) },
        ]} empty={<Empty icon="briefcase" title="No previous employment">{editable ? 'Add earlier employers below. Leave this empty if this is a first job.' : 'Nothing recorded.'}</Empty>} />
      </Card>
      {editable && (
        <Card title="Add an employer">
          <ActionForm path={`/employees/${employeeId}/previous-employment`} back={back} ok="Employer added" button="Add" fields={[
            { name: 's:employerName', label: 'Company', required: true }, { name: 's:designation', label: 'Your designation there' },
            { name: 'd:fromDate', label: 'From', kind: 'date', required: true }, { name: 'd:toDate', label: 'To', kind: 'date', required: true },
            { name: 's:reasonForLeaving', label: 'Reason for leaving' }, { name: 's:referenceName', label: 'Reference person' }, { name: 's:referencePhone', label: 'Reference phone', kind: 'tel' },
          ]} />
        </Card>
      )}
    </>
  );
}

/** Documents list for someone looking at their own profile: download, and upload the papers an employee brings. */
/** The company's own notice about the papers an employee uploads. Nothing is shown until the company writes one. */
async function DocumentNotice() {
  const n = await load<{ documentNotice: string | null }>('/privacy-notices');
  return n?.documentNotice ? <Callout tone="plain">{n.documentNotice}</Callout> : null;
}

export function OwnDocumentsCard({ employeeId, back, docs, canUpload }: { employeeId: string; back: string; docs: DocumentView[] | null; canUpload: boolean }) {
  if (docs === null) return <NoAccess what="documents" />;
  return (
    <>
      <Card wide title="My documents" desc="Your company keeps these on file. Offer letters and contracts are added by HR.">
        <Table rows={docs} cols={[
          { h: 'Document', c: (d) => <div className="stack"><strong>{d.title ?? DOC_LABEL[d.documentType] ?? humanize(d.documentType)}</strong><span className="muted">{d.filename}</span></div> },
          { h: 'Type', c: (d) => DOC_LABEL[d.documentType] ?? humanize(d.documentType) },
          { h: 'Checked by HR', c: (d) => (d.review === 'verified' ? <Pill tone="ok">Verified</Pill> : d.review === 'rejected' ? <div className="stack"><Pill tone="bad">Turned down</Pill>{d.reviewNote && <span className="muted">{d.reviewNote}</span>}<span className="muted">Please upload another.</span></div> : <Pill>Not yet</Pill>) },
          { h: 'Added', c: (d) => fmtDateTime(d.createdAt) },
          { h: '', c: (d) => d.status === 'clean' && <a className="btn sm" href={`/dl/doc/${d.id}`}>Download</a> },
        ]} empty={<Empty icon="upload" title="No documents yet">{canUpload ? 'Upload your ID proof, PAN, photo and cheque below.' : 'Documents HR adds for you appear here.'}</Empty>} />
      </Card>
      {canUpload && (
        <Card title="Upload a document" desc="HR checks each document. You cannot delete a document once it is uploaded: ask HR if something is wrong.">
          <DocumentNotice />
          <DocumentUpload employeeId={employeeId} back={back} types={OWN_DOCUMENT_TYPES} />
        </Card>
      )}
    </>
  );
}
