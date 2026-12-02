import Link from 'next/link';
import QRCode from 'qrcode';
import { PASSWORD_RULE, type TwoStepStatus } from '@convoy/contracts';
import { api } from '@/lib/api';
import { getAccessToken, getMfaProof } from '@/lib/session';
import { can, type PageProps } from '@/lib/data';
import { ActionForm, Callout, Card, Details, KV, Page } from '@/components/ui';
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
          <p className="muted">You sign in with your work account, so your password is managed there (for example in your Google account), not in Convoy.</p>
        </Card>
      )}
      <TwoStep kind={kind} />
      {notes && (
        <Card title="Notifications" desc="Choose which updates appear in your notifications.">
          <Link className="btn" href="/notifications#preferences"><Icon name="bell" size={16} />Notification preferences</Link>
        </Card>
      )}
    </Page>
  );
}

/** Two-step sign-in: an authenticator app code that unlocks critical actions (roles, linking sign-ins, suspending people). */
async function TwoStep({ kind }: { kind: 'password' | 'work_account' }) {
  const status = await api<{ data: TwoStepStatus }>('/auth/two-step', { tenant: false }).then((r) => r.data).catch(() => null);
  if (!status) return null;
  const verified = !!(await getMfaProof());
  const desc = 'A 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…). Some actions, such as changing roles or linking a sign-in to an employee, ask for it.';
  if (status.enabled) {
    return (
      <Card title="Two-step sign-in" desc={desc}>
        <div id="two-step" />
        <Callout tone="ok"><p>Two-step sign-in is <strong>on</strong>. {verified ? 'This browser is verified for now.' : 'You will be asked for a code when an action needs it.'}</p></Callout>
        <div className="row" style={{ marginTop: 12 }}><Link className="btn sm" href="/verify?returnTo=%2Faccount">Enter a code now</Link></div>
        <Details summary="Turn two-step sign-in off">
          <ActionForm path="/auth/two-step/disable" back="/account" ok="Two-step sign-in turned off" button="Turn off" tone="danger" fields={[
            { name: 's:code', label: 'Current code from your app', required: true, placeholder: '123456' },
          ]} />
        </Details>
      </Card>
    );
  }
  if (status.pending) {
    const svg = await QRCode.toString(status.pending.uri, { type: 'svg', margin: 1, width: 184, errorCorrectionLevel: 'M' });
    const key = status.pending.secret.replace(/(.{4})/g, '$1 ').trim();
    return (
      <Card title="Two-step sign-in" desc={desc}>
        <div id="two-step" />
        <ol className="steps-inline">
          <li><b>1.</b> Open your authenticator app and add an account by scanning this code.</li>
          <li><b>2.</b> Type the 6-digit code the app shows to finish.</li>
        </ol>
        <div className="row" style={{ alignItems: 'center', gap: 20, flexWrap: 'wrap', margin: '12px 0' }}>
          <div className="qr" role="img" aria-label="QR code to add Convoy to your authenticator app" style={{ background: '#fff', padding: 8, borderRadius: 10, lineHeight: 0 }} dangerouslySetInnerHTML={{ __html: svg }} />
          <div><p className="muted">Can&rsquo;t scan? Enter this key instead:</p><p><code style={{ fontSize: 15, letterSpacing: '.04em' }}>{key}</code></p></div>
        </div>
        <ActionForm path="/auth/two-step/enable" back="/account" ok="Two-step sign-in is on" button="Turn on" fields={[
          { name: 's:code', label: 'Code from your app', required: true, placeholder: '123456' },
        ]} />
      </Card>
    );
  }
  return (
    <Card title="Two-step sign-in" desc={desc}>
      <div id="two-step" />
      <p className="muted" style={{ marginBottom: 12 }}>Off. Turn it on to change roles, link sign-ins to employees and do other sensitive things.</p>
      <ActionForm path="/auth/two-step/setup" back="/account" ok="Scan the code with your authenticator app" button="Set up two-step sign-in" fields={kind === 'password' ? [
        { name: 's:currentPassword', label: 'Your password', kind: 'password', required: true, hint: 'To be sure it is you' },
      ] : []} />
    </Card>
  );
}
