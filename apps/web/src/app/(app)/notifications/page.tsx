import Link from 'next/link';
import { NOTIFICATION_EVENTS, type NotificationView, type PreferenceView } from '@convoy/contracts';
import { api } from '@/lib/api';
import { submit } from '@/lib/actions';
import { load, type Paged, type PageProps } from '@/lib/data';
import {
  ActionButton,
  Card,
  Empty,
  Page,
  Pager,
  Pill,
  fmtDateTime,
  humanize,
} from '@/components/ui';
import { SubmitButton } from '@/components/submit-button';
import { Icon } from '@/components/icons';
import { EVENTS } from '@/lib/notification-events';

export const metadata = { title: 'Notifications' };

/** Where each kind of notification belongs and where it takes you. The category is the part of the event name before the dot. */
const CATEGORY: Record<string, string> = {
  leave: 'Leave',
  profile_change: 'Profile',
  bank: 'Bank',
  payslip: 'Payslip',
  interview: 'Interview',
  recruiter: 'Performance',
  asset: 'Assets',
  task: 'Tasks',
  announcement: 'Company',
};
const categoryOf = (eventKey: string) =>
  CATEGORY[eventKey.split('.')[0] ?? ''] ?? humanize(eventKey.split('.')[0] ?? 'update');
const uuidOf = (v: unknown) => (typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
/** The page a notification is about. Ids come from the notification's own data and are checked before they reach a link. */
function linkOf(n: NotificationView): string | null {
  const candidate = uuidOf(n.data.candidateId);
  switch (n.eventKey) {
    case 'leave.approved':
    case 'leave.rejected':
      return '/leave';
    case 'profile_change.approved':
    case 'profile_change.rejected':
      return '/me?tab=requests';
    case 'bank.verified':
    case 'bank.rejected':
      return '/me?tab=bank';
    case 'payslip.ready':
      return '/payslips';
    case 'interview.scheduled':
      return candidate
        ? `/recruitment/candidates/${candidate}?tab=interviews`
        : '/recruitment?tab=interviews';
    case 'recruiter.target_set':
      return '/dashboard';
    case 'recruiter.earning_recorded':
    case 'recruiter.earning_eligible':
      return '/recruitment?tab=earnings';
    case 'asset.issued':
      return '/me?tab=assets';
    case 'task.assigned':
    case 'task.changed':
      return '/tasks';
    case 'task.completed':
      return '/tasks?show=given';
    case 'export.requested':
    case 'export.approved':
    case 'export.rejected':
      return '/export-requests';
    default:
      return null;
  }
}

export default async function Notifications({ searchParams }: PageProps) {
  const sp = await searchParams;
  const unread = sp.unread === 'true' ? 'true' : undefined;
  const res = await api<Paged<NotificationView> & { unread: number }>('/me/notifications', {
    query: { unread, cursor: sp.cursor, limit: '25' },
  }).catch(() => null);
  const prefs = (await load<PreferenceView[]>('/me/notification-preferences')) ?? [];
  const back = `/notifications${unread ? '?unread=true' : ''}`;
  return (
    <Page
      title="Notifications"
      sub={
        res
          ? res.unread
            ? `You have ${res.unread} unread. Updates about your requests, bank details and payslips arrive here.`
            : 'You are all caught up. Updates about your requests, bank details and payslips arrive here.'
          : undefined
      }
      sp={sp}
      actions={
        <>
          <nav className="chips" aria-label="Show">
            <Link href="/notifications" aria-current={unread ? undefined : 'true'}>
              All
            </Link>
            <Link href="/notifications?unread=true" aria-current={unread ? 'true' : undefined}>
              Unread
            </Link>
          </nav>
          {res && res.unread > 0 && (
            <ActionButton
              path="/me/notifications/read-all"
              back={back}
              ok="All marked as read"
              button="Mark all as read"
            />
          )}
        </>
      }
    >
      <Card wide>
        {res === null ? (
          <Empty icon="bell" title="Notifications could not be loaded">
            Please refresh the page in a moment.
          </Empty>
        ) : res.data.length === 0 ? (
          <Empty icon="bell" title={unread ? 'Nothing unread' : 'No notifications yet'}>
            {unread
              ? 'You have read everything.'
              : 'When a request of yours is decided or a payslip is ready, you will see it here.'}
          </Empty>
        ) : (
          <ul className="feed">
            {res.data.map((n) => (
              <li key={n.id} className={n.readAt ? '' : 'unread'}>
                <span className="ico">
                  <Icon name="bell" size={16} />
                </span>
                <div>
                  <strong>{linkOf(n) ? <Link href={linkOf(n)!}>{n.title}</Link> : n.title}</strong>
                  {n.body && <div>{n.body}</div>}
                  <div className="when">
                    <Pill tag>{categoryOf(n.eventKey)}</Pill> {fmtDateTime(n.createdAt)} ·{' '}
                    {n.readAt ? 'Read' : <b>Unread</b>}
                  </div>
                </div>
                {linkOf(n) && (
                  <Link className="btn sm" href={linkOf(n)!}>
                    Open
                  </Link>
                )}
                {!n.readAt && (
                  <ActionButton
                    path={`/me/notifications/${n.id}/read`}
                    back={back}
                    ok="Marked as read"
                    button="Mark as read"
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        {res && (
          <Pager
            base="/notifications"
            query={{ unread }}
            nextCursor={res.page?.nextCursor ?? null}
            started={!!sp.cursor}
          />
        )}
      </Card>
      <div id="preferences">
        <Card
          title="What you are told about"
          desc="Choose where each kind of update reaches you. Press Save on a row after changing it."
        >
          <div>
            {NOTIFICATION_EVENTS.map((key) => {
              const p = prefs.find((x) => x.eventKey === key) ?? {
                eventKey: key,
                inAppEnabled: true,
                emailEnabled: false,
              };
              const [title, when] = EVENTS[key] ?? [humanize(key), ''];
              return (
                <div className="pref" key={key}>
                  <div>
                    <b>{title}</b>
                    {when && <div className="hint">{when}</div>}
                  </div>
                  <form action={submit}>
                    <input
                      type="hidden"
                      name="_path"
                      value={`/me/notification-preferences/${key}`}
                    />
                    <input type="hidden" name="_method" value="PUT" />
                    <input type="hidden" name="_back" value="/notifications" />
                    <input type="hidden" name="_ok" value={`Saved: ${title}`} />
                    <label className="check">
                      <input type="hidden" name="b:inAppEnabled" value="false" />
                      <input
                        type="checkbox"
                        name="b:inAppEnabled"
                        value="true"
                        defaultChecked={p.inAppEnabled}
                      />
                      <span>In the app</span>
                    </label>
                    <label className="check">
                      <input type="hidden" name="b:emailEnabled" value="false" />
                      <input
                        type="checkbox"
                        name="b:emailEnabled"
                        value="true"
                        defaultChecked={p.emailEnabled}
                      />
                      <span>By email</span>
                    </label>
                    <SubmitButton>Save</SubmitButton>
                  </form>
                </div>
              );
            })}
          </div>
        </Card>
      </div>
    </Page>
  );
}
