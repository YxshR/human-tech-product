import Link from 'next/link';
import type { TwoStepStatus } from '@convoy/contracts';
import { api } from '@/lib/api';
import { safePath } from '@/lib/form-body';
import { peekPending } from '@/lib/pending-action';
import type { PageProps } from '@/lib/data';
import { ActionForm, Callout, Card, Page } from '@/components/ui';

export const metadata = { title: 'Verify it is you' };

/** Asked for when an action needs a second factor: a right code makes this browser verified for a few hours. */
export default async function Verify({ searchParams }: PageProps) {
  const sp = await searchParams;
  const raw = typeof sp.returnTo === 'string' ? sp.returnTo : '/dashboard';
  const returnTo = safePath(raw.startsWith('/verify') ? '/dashboard' : raw, '/dashboard');
  const status = await api<{ data: TwoStepStatus }>('/auth/two-step', { tenant: false }).then((r) => r.data).catch(() => null);
  // The action that brought them here, kept while they enter the code: it is finished as soon as the code is right.
  const pending = await peekPending();
  return (
    <Page title="Verify it is you" sub="This action is sensitive, so it needs a code from your authenticator app as well as your sign-in." sp={sp}>
      <Card>
        {status?.enabled ? (<>
          {pending && <Callout tone="info" title="Your change is waiting"><p>As soon as the code is right, we finish what you were doing (“{pending.ok}”). You do not need to fill the form in again.</p></Callout>}
          <ActionForm path="/auth/two-step/verify" back={`/verify?returnTo=${encodeURIComponent(returnTo)}`} then={returnTo} ok={pending ? 'Verified' : 'Verified. Try the action again.'} button="Verify" fields={[
            { name: 's:code', label: 'Code from your authenticator app', required: true, placeholder: '123456', hint: 'Valid for this browser for the next few hours' },
          ]} />
        </>
        ) : (
          <Callout tone="info" title="Turn on two-step sign-in first">
            <p>Sensitive actions, such as changing roles or linking a sign-in to an employee, need a second step. Set it up once with an authenticator app on your phone.</p>
            <div className="row" style={{ marginTop: 10 }}><Link className="btn sm primary" href="/account#two-step">Set up two-step sign-in</Link><Link className="btn sm" href={returnTo}>Go back</Link></div>
          </Callout>
        )}
      </Card>
    </Page>
  );
}
