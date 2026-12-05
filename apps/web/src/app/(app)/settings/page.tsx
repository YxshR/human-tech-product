import Link from 'next/link';
import {
  AUDIENCE_TYPES, CUSTOM_ENTITIES, CUSTOM_VALUE_TYPES, NOTIFICATION_EVENTS, SAFE_TYPE_CHANGES, VIEW_ENTITIES,
  type AccessUserView, type AudiencePreview, type BranchView, type BroadcastView, type CandidateFieldView, type CustomFieldView, type CustomValueType, type NotificationTemplateView, type OrgItemView, type RoleView, type ViewView,
} from '@convoy/contracts';
import { api } from '@/lib/api';
import { can, load, type PageProps, type Sp } from '@/lib/data';
import { EVENTS } from '@/lib/notification-events';
import { ActionButton, ActionForm, Callout, Card, Details, Empty, Page, Pill, Table, Tabs, fmtDateTime, humanize, NoAccess } from '@/components/ui';

export const metadata = { title: 'Settings' };

export default async function Settings({ searchParams }: PageProps) {
  const sp = await searchParams;
  const notify = await can('notification.manage_templates');
  const tab = sp.tab === 'views' ? 'views' : sp.tab === 'calling' ? 'calling' : sp.tab === 'notify' && notify ? 'notify' : 'fields';
  return (
    <Page title="Settings" sub={tab === 'notify' ? 'Put the automatic notifications in your company’s own words, and send a message to a person, a team, a branch or a role.' : tab === 'calling' ? 'Decide what recruiters fill in on the calling sheet: what each field is called, the order, which are shown, which must be filled and which are columns in the tables.' : tab === 'fields' ? 'Custom fields let you record extra information that Convoy does not have built in, such as blood group or T-shirt size.' : 'A saved view remembers which columns you like to see in a list or export.'} sp={sp}>
      <Tabs base="/settings" current={tab} items={[['fields', 'Custom fields'], ['calling', 'Calling sheet fields'], ['views', 'Saved views'], ...(notify ? [['notify', 'Notifications'] as [string, string]] : [])]} />
      {tab === 'fields' ? <Fields /> : tab === 'calling' ? <CallingFields /> : tab === 'notify' ? <Notify sp={sp} /> : <Views />}
    </Page>
  );
}

/**
 * The calling sheet's fields. Recruiters fill these in; only an administrator shapes them. A field keeps the same
 * internal key for ever, so renaming "Profile / role" to "Position" changes the word people see and nothing else.
 */
async function CallingFields() {
  const rows = await load<CandidateFieldView[]>('/candidate-fields');
  if (rows === null) return <NoAccess what="the calling sheet fields" />;
  const manage = await can('custom_field.manage');
  const back = '/settings?tab=calling';
  return (
    <>
      {!manage && <Callout tone="info" title="Only an administrator can change these"><p>You can see how the calling sheet is set up. Ask a company administrator to rename, reorder, hide or require a field.</p></Callout>}
      <Card wide title="Fields on the calling sheet" desc="Shown in this order on the “Add a candidate” form. Hiding a field removes it from the form and from the column list; nothing already saved is lost, and showing it again brings the values back.">
        <Table sticky rows={rows} cols={[
          { h: 'Order', right: true, c: (f) => f.position },
          { h: 'Label people see', c: (f) => <div className="stack"><strong>{f.label}</strong>{!f.custom && f.label !== f.defaultLabel && <span className="muted">Built-in name: {f.defaultLabel}</span>}</div> },
          { h: 'Internal key', c: (f) => <code>{f.key}</code> },
          { h: 'Kind', c: (f) => (f.custom ? <Pill tag>{humanize(f.valueType ?? 'custom')}</Pill> : <span className="muted">Built in</span>) },
          { h: 'Shown', c: (f) => (f.visible ? <Pill tone="ok">Shown</Pill> : <Pill>Hidden</Pill>) },
          { h: 'Required', c: (f) => (f.required ? <Pill tone="warn">Required</Pill> : <span className="muted">Optional</span>) },
          { h: 'Calling table', c: (f) => where(f, f.inTable) },
          { h: 'My candidates', c: (f) => where(f, f.inPipeline) },
          { h: '', c: (f) => manage && (
            <div className="row">
              {f.column && f.visible && <ActionButton method="PUT" path={`/candidate-fields/${encodeURIComponent(f.key)}`} back={back} ok={f.inTable ? 'Taken out of the calling table' : 'Added to the calling table'} values={{ 'b:inTable': String(!f.inTable) }} button={f.inTable ? 'Out of calling table' : 'Into calling table'} />}
              {f.column && f.visible && <ActionButton method="PUT" path={`/candidate-fields/${encodeURIComponent(f.key)}`} back={back} ok={f.inPipeline ? 'Taken out of My candidates' : 'Added to My candidates'} values={{ 'b:inPipeline': String(!f.inPipeline) }} button={f.inPipeline ? 'Out of My candidates' : 'Into My candidates'} />}
              {!f.locked && <ActionButton method="PUT" path={`/candidate-fields/${encodeURIComponent(f.key)}`} back={back} ok={f.visible ? 'Field hidden' : 'Field shown'} values={{ 'b:visible': String(!f.visible) }} button={f.visible ? 'Hide' : 'Show'} />}
              {!f.locked && !f.custom && f.visible && <ActionButton method="PUT" path={`/candidate-fields/${encodeURIComponent(f.key)}`} back={back} ok="Saved" values={{ 'b:required': String(!f.required) }} button={f.required ? 'Make optional' : 'Make required'} />}
              <Details summary={f.custom ? 'Change order' : 'Rename or reorder'}>
                <ActionForm method="PUT" path={`/candidate-fields/${encodeURIComponent(f.key)}`} back={back} ok="Field saved" button="Save" fields={[
                  ...(f.custom ? [] : [{ name: 'z:label', label: 'Label people see', value: f.label === f.defaultLabel ? '' : f.label, placeholder: f.defaultLabel, maxLength: 60, hint: `Leave empty to use “${f.defaultLabel}”. The internal key never changes.` }]),
                  { name: 'n:position', label: 'Order', kind: 'number' as const, value: f.position, min: 0, max: 999, required: true, hint: 'Lower numbers come first.' },
                ]} />
              </Details>
            </div>
          ) },
        ]} />
      </Card>
      <Card title="Preview" desc="What recruiters see with the settings above. A recruiter who chose their own columns on the calling sheet keeps them; everyone else gets these.">
        <div className="stack" style={{ gap: 14 }}>
          <Preview title="“Add a candidate” form" items={rows.filter((f) => f.visible).map((f) => `${f.label}${f.required ? ' *' : ''}`)} />
          <Preview title="Daily calling table" items={['Name', ...rows.filter((f) => f.inTable).map((f) => f.label), 'Last called', 'Stage']} />
          <Preview title="My candidates table" items={['Candidate', 'Stage', ...rows.filter((f) => f.inPipeline).map((f) => f.label)]} />
        </div>
      </Card>
      <Callout tone="plain" title="Need a field that is not here?">
        <p>Add it under <Link href="/settings">Custom fields</Link> (choose “Candidate”): text, long text, number, phone, email, date, single choice, multiple choice or a tick box. It then appears in this list, on the form and as a column. To stop using one, press “Hide” on the Custom fields tab: its answers are kept.</p>
      </Callout>
    </>
  );
}

const where = (f: CandidateFieldView, on: boolean) => (!f.column ? <span className="muted">Form only</span> : on ? <Pill tone="ok">Column</Pill> : <span className="muted">Not shown</span>);
const Preview = ({ title, items }: { title: string; items: string[] }) => (
  <div><strong>{title}</strong><div className="row" style={{ flexWrap: 'wrap', marginTop: 6 }}>{items.map((x, i) => <Pill key={`${x}-${i}`} tag>{x}</Pill>)}</div></div>
);

async function Fields() {
  const rows = await load<CustomFieldView[]>('/custom-fields');
  const manage = await can('custom_field.manage');
  const back = '/settings?tab=fields';
  if (rows === null) return <NoAccess what="this section" />;
  return (
    <>
      <Card wide>
        <Table rows={rows} cols={[
          { h: 'Field', c: (f) => <><strong>{f.label}</strong><div className="muted">{f.internalKey}</div></> }, { h: 'Appears on', c: (f) => humanize(f.entityType) }, { h: 'Kind of answer', c: (f) => humanize(f.valueType) }, { h: 'Choices', c: (f) => f.options.join(', ') || '—' },
          { h: 'Status', c: (f) => <Pill tone={f.active ? 'ok' : undefined}>{f.active ? 'In use' : 'Hidden'}</Pill> },
          { h: 'Must be filled', c: (f) => (f.required ? <Pill tone="warn">Required</Pill> : <span className="muted">Optional</span>) },
          { h: 'Search and filter', c: (f) => (f.entityType !== 'candidate' ? <span className="muted">—</span> : [f.searchable && 'Searched', f.filterable && 'Can be filtered'].filter(Boolean).join(' · ') || <span className="muted">Neither</span>) },
          { h: '', c: (f) => manage && (
            <div className="row">
              <ActionButton method="PATCH" path={`/custom-fields/${f.id}`} back={back} ok="Field updated" values={{ 'b:active': String(!f.active) }} button={f.active ? 'Hide' : 'Show'} />
              <Details summary="Edit">
                <ActionForm method="PATCH" path={`/custom-fields/${f.id}`} back={back} ok="Field saved" button="Save" fields={[
                  { name: 's:label', label: 'Label people see', required: true, value: f.label, maxLength: 80, hint: `The internal key “${f.internalKey}” never changes, so answers already saved stay with the field.` },
                  { name: 's:valueType', label: 'Kind of answer', kind: 'select', required: true, value: f.valueType, options: CUSTOM_VALUE_TYPES.map((t) => [t, humanize(t)]),
                    hint: `With answers already saved, ${humanize(f.valueType)} can only become ${(SAFE_TYPE_CHANGES[f.valueType as CustomValueType] ?? []).map(humanize).join(' or ') || 'nothing else'}. Any other change is refused: hide this field and add a new one instead. A field nobody has filled in can become anything.` },
                  ...(f.valueType === 'single_select' || f.valueType === 'multi_select' ? [{ name: 'l:options', label: 'Choices', kind: 'textarea' as const, value: f.options.join('\n'), hint: 'One choice per line. Removing a choice does not remove it from answers already saved.' }] : [{ name: 'l:options', label: 'Choices', kind: 'textarea' as const, hint: 'Only needed if you change the kind of answer to single select or multi select. One per line.' }]),
                  { name: 'b:required', label: 'This field must be filled in', kind: 'checkbox', value: f.required },
                  ...(f.entityType === 'candidate' ? [
                    { name: 'b:searchable', label: 'Include its answers when someone searches the calling sheet', kind: 'checkbox' as const, value: f.searchable },
                    { name: 'b:filterable', label: 'Offer it as a filter above the calling sheet', kind: 'checkbox' as const, value: f.filterable },
                  ] : []),
                ]} />
              </Details>
            </div>
          ) },
        ]} empty={<Empty icon="sliders" title="No custom fields yet">{manage ? 'Add one below and it appears on every employee or candidate.' : 'An administrator can add them.'}</Empty>} />
        <p className="muted" style={{ marginTop: 12 }}>Hiding a field removes it from forms but keeps the answers already saved. Fields are never deleted, so nothing recorded is lost. Every change is kept in the audit log.</p>
      </Card>
      {manage && (
        <Card title="Add a custom field" desc="The new field appears on the “Custom fields” tab of every employee or candidate.">
          <ActionForm path="/custom-fields" back={back} ok="Field added" button="Add field" fields={[
            { name: 's:entityType', label: 'Appears on', kind: 'select', required: true, options: CUSTOM_ENTITIES.map((e) => [e, humanize(e)]) }, { name: 's:label', label: 'Label people see', required: true, placeholder: 'e.g. Blood group' },
            { name: 's:internalKey', label: 'Internal key', required: true, hint: 'Lowercase letters, digits and _ only, e.g. blood_group. Cannot be changed later.' }, { name: 's:valueType', label: 'Kind of answer', kind: 'select', required: true, options: CUSTOM_VALUE_TYPES.map((t) => [t, humanize(t)]) },
            { name: 'l:options', label: 'Choices', kind: 'textarea', hint: 'Only for single select and multi select. One choice per line.' }, { name: 'b:required', label: 'This field must be filled in', kind: 'checkbox', value: false },
            { name: 'b:searchable', label: 'Search its answers on the calling sheet (candidate fields only)', kind: 'checkbox', value: false },
            { name: 'b:filterable', label: 'Offer it as a filter on the calling sheet (candidate fields only)', kind: 'checkbox', value: false },
          ]} />
        </Card>
      )}
    </>
  );
}

async function Views() {
  const rows = await load<ViewView[]>('/views');
  const share = await can('view.manage_shared');
  const back = '/settings?tab=views';
  if (rows === null) return <NoAccess what="this section" />;
  return (
    <>
      <Card wide>
        <Table rows={rows} cols={[
          { h: 'View', c: (v) => <strong>{v.name}</strong> }, { h: 'List', c: (v) => humanize(v.entityType) }, { h: 'Columns', c: (v) => v.config.columns?.map(humanize).join(', ') ?? 'All columns' }, { h: 'Who sees it', c: (v) => (v.shared ? 'Everyone' : 'Only me') },
          { h: '', c: (v) => (v.mine || share) && <ActionButton method="DELETE" path={`/views/${v.id}`} back={back} ok="View deleted" button="Delete" tone="danger" confirm={`Delete the view “${v.name}”?`} /> },
        ]} empty={<Empty icon="layers" title="No saved views yet">Save one below.</Empty>} />
      </Card>
      <Card title="Save a view" desc="A view only remembers columns. It never shows anything you are not allowed to see.">
        <ActionForm path="/views" back={back} ok="View saved" button="Save view" fields={[
          { name: 's:entityType', label: 'List', kind: 'select', required: true, options: Object.keys(VIEW_ENTITIES).map((e) => [e, humanize(e)]) }, { name: 's:name', label: 'Name', required: true, placeholder: 'e.g. Contact sheet' },
          { name: 'l:config.columns', label: 'Columns, one per line', kind: 'textarea', hint: Object.entries(VIEW_ENTITIES).map(([k, v]) => `${humanize(k)}: ${v.columns.join(', ')}`).join(' · ') },
          ...(share ? [{ name: 'b:shared', label: 'Share with everyone', kind: 'checkbox' as const, value: false }] : []),
        ]} />
      </Card>
    </>
  );
}

const AUDIENCE_LABEL: Record<(typeof AUDIENCE_TYPES)[number], string> = { user: 'One person', department: 'A team', branch: 'A branch', role: 'A role' };

/**
 * Notifications an administrator shapes: the wording of the automatic ones, messages saved to send again, and sending one
 * to a person, a team (department), a branch or a role. Who receives it is counted and shown before anything is sent.
 */
async function Notify({ sp }: { sp: Sp }) {
  const templates = await load<NotificationTemplateView[]>('/notification-templates');
  if (templates === null) return <NoAccess what="notification settings" />;
  const [users, roles, branches, departments, sent] = await Promise.all([
    load<AccessUserView[]>('/access/users'), load<RoleView[]>('/access/roles'), load<BranchView[]>('/branches'), load<OrgItemView[]>('/org/departments'), load<BroadcastView[]>('/notifications/sent'),
  ]);
  const back = '/settings?tab=notify';
  const kind = AUDIENCE_TYPES.find((t) => t === sp.to) ?? 'department';
  const choices: Array<[string, string]> = kind === 'user' ? (users ?? []).filter((u) => u.status === 'active').map((u) => [u.userId, `${u.displayName} (${u.email})`])
    : kind === 'role' ? (roles ?? []).filter((r) => r.isSystem).map((r) => [r.key, r.name])
    : kind === 'branch' ? (branches ?? []).map((b) => [b.id, b.name])
    : (departments ?? []).filter((d) => d.status === 'active').map((d) => [d.id, d.name]);
  const chosen = choices.find(([id]) => id === sp.aud)?.[0];
  // Counted by the API with the same rules it sends by, so the number shown is the number who get it.
  const preview = chosen ? await api<{ data: AudiencePreview }>('/notifications/preview', { method: 'POST', body: { audience: { type: kind, id: chosen } } }).then((r) => r.data).catch(() => null) : null;
  const saved = templates.filter((t) => !t.eventKey);
  const use = saved.find((t) => t.id === sp.use);
  const here = (extra: Record<string, string | undefined>) => `/settings?${new URLSearchParams(Object.entries({ tab: 'notify', to: kind, aud: chosen, use: use?.id, ...extra }).filter(([, v]) => v) as Array<[string, string]>).toString()}`;
  return (
    <>
      <Card title="Send a message" desc="It arrives in each person’s Notifications in the app, and by email as well if you tick that. You can send it now or set a time. First choose who it is for and check how many people that is; then write it. There is no “everyone in the company” option on purpose: send to a branch or a role instead.">
        <nav className="period-tabs" aria-label="Send to">
          {AUDIENCE_TYPES.map((t) => <Link key={t} href={`/settings?tab=notify&to=${t}${use ? `&use=${use.id}` : ''}`} aria-current={kind === t ? 'page' : undefined}>{AUDIENCE_LABEL[t]}</Link>)}
        </nav>
        {choices.length === 0 ? <Empty icon="users" title={`No ${AUDIENCE_LABEL[kind].toLowerCase().replace(/^(a|one) /, '')} to choose`}>Add one first, or send to a different group.</Empty> : (
          <form className="row" style={{ marginBottom: 14 }}>
            <input type="hidden" name="tab" value="notify" /><input type="hidden" name="to" value={kind} />{use && <input type="hidden" name="use" value={use.id} />}
            <label>{AUDIENCE_LABEL[kind]}<select name="aud" defaultValue={chosen ?? ''} required><option value="" disabled>Choose…</option>{choices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
            <button className="btn">Check who receives it</button>
          </form>
        )}
        {chosen && !preview && <Callout tone="warn" title="Could not count the recipients"><p>You may not be allowed to reach this group. Choose another.</p></Callout>}
        {chosen && preview && preview.recipients === 0 && <Callout tone="warn" title="Nobody would receive this"><p>{preview.label} has no people who can sign in (you are not counted yourself). Choose another group.</p></Callout>}
        {chosen && preview && preview.recipients > 0 && (
          <>
            <Callout tone="info" title={`${preview.recipients} ${preview.recipients === 1 ? 'person' : 'people'} will receive this`}><p>{preview.label}. You do not receive your own message unless you send it to yourself.</p></Callout>
            {saved.length > 0 && <p className="muted">Start from a saved message: {saved.map((t, i) => <span key={t.id}>{i > 0 && ' · '}<Link href={here({ use: t.id })}>{t.name}</Link></span>)}{use && <> · <Link href={here({ use: undefined })}>start empty</Link></>}</p>}
            <ActionForm key={use?.id ?? 'empty'} path="/notifications/send" back={back} ok={`Sent to ${preview.recipients} ${preview.recipients === 1 ? 'person' : 'people'}`} button={`Send to ${preview.recipients} ${preview.recipients === 1 ? 'person' : 'people'}`}
              confirm={`Send this to ${preview.label} (${preview.recipients})? A message sent now cannot be taken back. One with a later time can be cancelled until then.`} values={{ 's:audience.type': kind, 's:audience.id': chosen }} fields={[
                { name: 's:title', label: 'Title', required: true, maxLength: 120, value: use?.title ?? '' },
                { name: 's:body', label: 'Message', kind: 'textarea', maxLength: 1000, value: use?.body ?? '' },
                { name: 'b:email', label: 'Also send it by email', kind: 'checkbox', value: false },
                { name: 't:sendAt', label: 'Send later, at', kind: 'datetime-local', hint: 'Optional. India time, up to 60 days ahead. Leave empty to send now. The people who are in the group when you press Send are the ones who get it.' },
              ]} />
          </>
        )}
      </Card>
      <Card wide title="Sent and scheduled messages" desc="Every message sent from here, who it went to and how many people received it. A message waiting for its time can be cancelled; one already sent cannot be changed.">
        <Table rows={sent ?? []} cols={[
          { h: 'When', c: (b) => (b.status === 'sent' ? fmtDateTime(b.sendAt ?? b.createdAt) : <div className="stack"><span>{b.sendAt ? fmtDateTime(b.sendAt) : '—'}</span><span className="muted">Written {fmtDateTime(b.createdAt)}</span></div>) },
          { h: 'Message', c: (b) => <div className="stack"><strong>{b.title}</strong>{b.body && <span className="muted">{b.body}</span>}</div> },
          { h: 'To', c: (b) => b.audienceLabel }, { h: 'People', right: true, c: (b) => b.recipientCount },
          { h: 'How', c: (b) => (b.email ? 'In the app and by email' : 'In the app') },
          { h: 'Status', c: (b) => (b.status === 'sent' ? <Pill tone="ok">Sent</Pill> : b.status === 'scheduled' ? <Pill tone="warn">Waiting for its time</Pill> : <Pill>Cancelled</Pill>) },
          { h: 'Sent by', c: (b) => b.sentBy },
          { h: '', c: (b) => b.status === 'scheduled' && <ActionButton path={`/notifications/sent/${b.id}/cancel`} back={back} ok="Message cancelled. Nobody received it." button="Cancel" tone="danger" confirm={`Cancel “${b.title}”? Nobody will receive it.`} /> },
        ]} empty={<Empty icon="bell" title="Nothing sent yet">Messages you send above are listed here.</Empty>} />
      </Card>
      <Card wide title="Saved messages" desc="Messages you send often, kept ready. Saving one sends nothing.">
        <Table rows={saved} cols={[
          { h: 'Name', c: (t) => <strong>{t.name}</strong> }, { h: 'Title', c: (t) => t.title }, { h: 'Message', c: (t) => t.body ?? '—' },
          { h: '', c: (t) => <div className="row"><Link className="btn sm" href={`/settings?tab=notify&use=${t.id}`}>Use</Link><ActionButton method="DELETE" path={`/notification-templates/${t.id}`} back={back} ok="Saved message deleted" button="Delete" tone="danger" confirm={`Delete the saved message “${t.name}”? Messages already sent are not affected.`} /></div> },
        ]} empty={<Empty icon="bell" title="No saved messages">Save one below.</Empty>} />
        <Details summary="Save a new message">
          <ActionForm path="/notification-templates" back={back} ok="Message saved" button="Save message" fields={[
            { name: 's:name', label: 'Name (only you see this)', required: true, maxLength: 80, placeholder: 'For example: Monthly target reminder' },
            { name: 's:title', label: 'Title', required: true, maxLength: 120 }, { name: 's:body', label: 'Message', kind: 'textarea', maxLength: 1000 },
          ]} />
        </Details>
      </Card>
      <Card wide title="Wording of automatic notifications" desc="Convoy sends these by itself when something happens. You can put each one in your own words. Write {title} where our own title should go and {details} for our own details, for example “HR update: {title}”. Turn your wording off to go back to ours. Tick “also by email” and the person gets that notification in their mailbox too.">
        <Table rows={NOTIFICATION_EVENTS.filter((k) => k !== 'announcement').map((key) => ({ key, t: templates.find((x) => x.eventKey === key) }))} cols={[
          { h: 'Notification', c: (r) => <div className="stack"><strong>{EVENTS[r.key]?.[0] ?? humanize(r.key)}</strong><span className="muted">{EVENTS[r.key]?.[1]}</span></div> },
          { h: 'Wording', c: (r) => (r.t ? <div className="stack"><span>{r.t.title}</span>{r.t.body && <span className="muted">{r.t.body}</span>}</div> : <span className="muted">Convoy’s own</span>) },
          { h: 'Status', c: (r) => (r.t ? (r.t.active ? <Pill tone="ok">Your wording</Pill> : <Pill>Yours, turned off</Pill>) : <span className="muted">Standard</span>) },
          { h: 'Email', c: (r) => (r.t?.email ? <Pill tone="info">Also by email</Pill> : <span className="muted">App only</span>) },
          { h: '', c: (r) => (
            <Details summary={r.t ? 'Change' : 'Use my own words'}>
              <ActionForm method="PUT" path={`/notification-templates/events/${r.key}`} back={back} ok="Wording saved" button="Save" fields={[
                { name: 's:title', label: 'Title', required: true, maxLength: 120, value: r.t?.title ?? '{title}', hint: '{title} is replaced by Convoy’s own title.' },
                { name: 'z:body', label: 'Message', kind: 'textarea', maxLength: 1000, value: r.t?.body ?? '{details}', hint: 'Leave empty to keep Convoy’s own details.' },
                { name: 'b:active', label: 'Use this wording', kind: 'checkbox', value: r.t?.active ?? true },
                { name: 'b:email', label: 'Also send this notification by email', kind: 'checkbox', value: r.t?.email ?? false },
              ]} />
            </Details>
          ) },
        ]} />
      </Card>
    </>
  );
}
