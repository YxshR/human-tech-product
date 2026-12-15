import type { ExportRequestView } from '@convoy/contracts';
import { can, load, type PageProps } from '@/lib/data';
import {
  ActionButton,
  ActionForm,
  Card,
  Empty,
  NoAccess,
  Page,
  Pill,
  Table,
  fmtDateTime,
} from '@/components/ui';

export const metadata = { title: 'Export requests' };

const WHAT: Record<string, string> = { candidates: 'Candidates', placements: 'Placements' };
const STATUS: Record<ExportRequestView['status'], string> = {
  pending: 'Waiting for confirmation',
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Withdrawn',
  downloaded: 'Downloaded',
};

export default async function ExportRequests({ searchParams }: PageProps) {
  const sp = await searchParams;
  const [asks, decides] = await Promise.all([
    can('candidate.export_request'),
    can('candidate.export_approve'),
  ]);
  if (!asks && !decides)
    return (
      <Page title="Export requests" sp={sp}>
        <NoAccess what="export requests" />
      </Page>
    );
  const [inbox, mine] = await Promise.all([
    decides
      ? load<ExportRequestView[]>('/export-requests', { box: 'inbox' })
      : Promise.resolve(null),
    asks ? load<ExportRequestView[]>('/export-requests') : Promise.resolve(null),
  ]);
  const back = '/export-requests';
  return (
    <Page
      title="Export requests"
      sub="Some people must ask before they can export. Someone above them decides, and the file is released once."
      sp={sp}
    >
      {decides && (
        <Card
          title="Waiting for your decision"
          desc="Only requests from people below you in the reporting line appear here, and company administrators see all of them."
          wide
        >
          <Table
            rows={inbox ?? []}
            cols={[
              { h: 'Who', c: (r) => r.requestedByName },
              { h: 'Wants to export', c: (r) => WHAT[r.reportKey] ?? r.reportKey },
              { h: 'Asked', c: (r) => fmtDateTime(r.createdAt) },
              {
                h: 'Decision',
                c: (r) => (
                  <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <ActionButton
                      path={`/export-requests/${r.id}/decide`}
                      back={back}
                      ok="Approved. They can now download it."
                      button="Approve"
                      values={{ 's:decision': 'approve' }}
                    />
                    <ActionForm
                      inline
                      path={`/export-requests/${r.id}/decide`}
                      back={back}
                      ok="Rejected. They have been told."
                      button="Reject"
                      tone="danger"
                      values={{ 's:decision': 'reject' }}
                      fields={[{ name: 's:comment', label: 'Reason (optional)', maxLength: 500 }]}
                    />
                  </div>
                ),
              },
            ]}
            empty={
              <Empty icon="inbox" title="Nothing is waiting">
                When someone asks to export, it shows up here and you are notified.
              </Empty>
            }
          />
        </Card>
      )}
      {asks && (
        <Card
          title="My requests"
          desc="Ask from the Candidates page. An approved export can be downloaded once, within 24 hours."
          wide
        >
          <Table
            rows={mine ?? []}
            cols={[
              { h: 'What', c: (r) => WHAT[r.reportKey] ?? r.reportKey },
              { h: 'Asked', c: (r) => fmtDateTime(r.createdAt) },
              {
                h: 'Status',
                c: (r) => (
                  <Pill
                    tone={
                      r.status === 'approved' ? 'ok' : r.status === 'rejected' ? 'bad' : undefined
                    }
                  >
                    {STATUS[r.status]}
                  </Pill>
                ),
              },
              {
                h: 'Details',
                c: (r) =>
                  r.status === 'pending' ? (
                    <span className="muted">
                      {r.approverNames.length
                        ? `Waiting for ${r.approverNames.join(' or ')}`
                        : 'Waiting for confirmation'}
                    </span>
                  ) : r.status === 'rejected' ? (
                    <span className="muted">
                      {r.decidedByName ? `${r.decidedByName}: ` : ''}
                      {r.comment ?? 'No reason given'}
                    </span>
                  ) : r.status === 'approved' ? (
                    <span className="muted">
                      Approved by {r.decidedByName}, valid until {fmtDateTime(r.approvedUntil)}
                    </span>
                  ) : (
                    <span className="muted">
                      {r.decidedByName ? `Approved by ${r.decidedByName}` : ''}
                    </span>
                  ),
              },
              {
                h: '',
                c: (r) =>
                  r.status === 'approved' ? (
                    <a className="btn primary" href={`/dl/export-request/${r.id}`}>
                      Download (once)
                    </a>
                  ) : r.status === 'pending' ? (
                    <ActionButton
                      path={`/export-requests/${r.id}/cancel`}
                      back={back}
                      ok="Request withdrawn"
                      button="Withdraw"
                    />
                  ) : null,
              },
            ]}
            empty={
              <Empty icon="download" title="No requests yet">
                Use “Ask to export” on the Candidates page.
              </Empty>
            }
          />
        </Card>
      )}
    </Page>
  );
}
