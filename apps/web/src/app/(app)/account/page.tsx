import Link from 'next/link';
import { PASSWORD_RULE } from '@humantech/contracts';
import { api } from '@/lib/api';
import { getAccessToken } from '@/lib/session';
import { can, type PageProps } from '@/lib/data';
import { ActionForm, Card, KV, Page } from '@/components/ui';
import { ThemePicker } from '@/components/theme-picker';
import { Icon } from '@/components/icons';

export const metadata = { title: 'Settings' };

/** Which way this person signs in, read from their own session token (display only: the API checks everything). */
async function signInKind(): Promise<'password' | 'work_account'> {
  const token = await getAccessToken();
  try {
    const payload = JSON.parse(Buffer.from((token ?? '').split('.')[1] ?? '', 'base64url').toString('utf8')) as { sub?: string };
    return payload.sub?.startsWith('local:') ? 'password' : 'work_account';
  } catch { return 'work_account'; }
}

export default async function AccountSettings({ searchParams }: PageProps) {
  const sp = await searchParams;
  const me = await api<{ data: { email: string; companies: Array<{ id: string; name: string }> } }>('/me', { tenant: false });
  const kind = await signInKind();
  const notes = await can('profile.read_own');
  return (
    <Page title="Settings" sub="Your own preferences: how the app looks, your password and what you are told about. Company settings are kept by your administrator." sp={sp}>
      <Card title="Your account">
        <KV items={[
          ['Signed in as', me.data.email],
          ['Signs in with', kind === 'password' ? 'E-mail and password' : 'A work account (such as Google)'],
          ['Companies', me.data.companies.map((c) => c.name).join(', ') || '—'],
        ]} />
      </Card>
      <Card title="Look and feel">
        <ThemePicker />
      </Card>
      {kind === 'password' ? (
        <Card title="Change password" desc="Type your current password first. Other devices you are signed in on stay signed in until their session ends.">
          <ActionForm path="/auth/password/change" back="/account" ok="Password changed" button="Change password" fields={[
            { name: 's:currentPassword', label: 'Current password', kind: 'password', required: true },
            { name: 's:newPassword', label: 'New password', kind: 'password', required: true, hint: PASSWORD_RULE },
          ]} />
        </Card>
      ) : (
        <Card title="Password">
          <p className="muted">You sign in with your work account, so your password is managed there (for example in your Google account), not in humanTech.</p>
        </Card>
      )}
      {notes && (
        <Card title="Notifications" desc="Choose which updates appear in your notifications.">
          <Link className="btn" href="/notifications#preferences"><Icon name="bell" size={16} />Notification preferences</Link>
        </Card>
      )}
    </Page>
  );
}
