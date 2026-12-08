import Link from 'next/link';
import type { TwoStepStatus } from '@convoy/contracts';
import { api } from '@/lib/api';
import { myself } from '@/lib/data';
import { Callout } from '@/components/ui';

/**
 * Changing roles, suspending people and linking sign-ins are critical actions: the API accepts them only from a session
 * that passed two-step sign-in. Say so up front, with the one button that unblocks it, instead of letting the person
 * fill a form that bounces. Renders nothing when this session is already verified.
 */
export async function TwoStepNotice({ back, what = 'change roles, branch access or suspend someone' }: { back: string; what?: string }) {
  if ((await myself()).mfaVerified) return null;
  const status = await api<{ data: TwoStepStatus }>('/auth/two-step', { tenant: false }).then((r) => r.data).catch(() => null);
  return status?.enabled ? (
    <Callout tone="warn" title="Verify with your authenticator app to make changes">
      <p>To {what}, enter a code from your authenticator app. This browser then stays verified for a few hours.</p>
      <div className="row" style={{ marginTop: 10 }}><Link className="btn sm primary" href={`/verify?returnTo=${encodeURIComponent(back)}`}>Enter a code</Link></div>
    </Callout>
  ) : (
    <Callout tone="warn" title="Turn on two-step sign-in first">
      <p>To {what}, you need two-step sign-in. Set it up once with an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, 1Password…).</p>
      <div className="row" style={{ marginTop: 10 }}><Link className="btn sm primary" href="/account#two-step">Set up two-step sign-in</Link></div>
    </Callout>
  );
}
