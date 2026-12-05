'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { submit } from '@/lib/actions';
import { Icon } from './icons';
import { SubmitButton } from './submit-button';

/** The tick boxes of the candidates table. Each belongs to the bulk form by its id, so ticking needs no state of its own. */
const BULK_FORM = 'cand-bulk';
const boxes = () => Array.from(document.querySelectorAll<HTMLInputElement>('input.cand-check'));

export function RowCheck({ id, name }: { id: string; name: string }) {
  return <input type="checkbox" className="cand-check" name="l:ids" value={id} form={BULK_FORM} aria-label={`Select ${name}`} />;
}

/** The box in the table heading: ticks or clears every row on the page, and shows a dash when only some are ticked. */
export function SelectAll() {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const sync = () => {
      const all = boxes(); const on = all.filter((b) => b.checked).length;
      if (ref.current) { ref.current.checked = on > 0 && on === all.length; ref.current.indeterminate = on > 0 && on < all.length; }
    };
    document.addEventListener('change', sync);
    return () => document.removeEventListener('change', sync);
  }, []);
  return <input ref={ref} type="checkbox" aria-label="Select every candidate on this page" onChange={(e) => { for (const b of boxes()) b.checked = e.currentTarget.checked; }} />;
}

/** Appears when at least one candidate is ticked: hand them all to one recruiter. */
export function BulkBar({ back, recruiters }: { back: string; recruiters: Array<[id: string, name: string]> }) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const sync = () => setCount(boxes().filter((b) => b.checked).length);
    document.addEventListener('change', sync);
    return () => document.removeEventListener('change', sync);
  }, []);
  const clear = () => { for (const b of boxes()) b.checked = false; document.dispatchEvent(new Event('change')); };
  return (
    <form id={BULK_FORM} action={submit} className="cand-bulk" hidden={count === 0}>
      <input type="hidden" name="_path" value="/candidates/bulk-assign" /><input type="hidden" name="_method" value="POST" />
      <input type="hidden" name="_back" value={back} /><input type="hidden" name="_ok" value="Candidates handed over" />
      <b>{count} selected</b>
      <label className="fsel"><Icon name="users" size={16} /><select name="s:recruiterUserId" required defaultValue="" aria-label="Give the selected candidates to"><option value="" disabled>Give to a recruiter…</option>{recruiters.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <SubmitButton tone="primary">Hand over</SubmitButton>
      <button type="button" className="btn ghost" onClick={clear}>Clear</button>
    </form>
  );
}

/** The "…" at the end of a row. The menu is placed on the screen itself, so the scrolling table cannot cut it off. */
export function RowMenu({ label, items }: { label: string; items: Array<{ href: string; label: string; plain?: boolean }> }) {
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!at) return;
    const close = (e: Event) => { if (e.type === 'keydown' && (e as KeyboardEvent).key !== 'Escape') return; if (e.type === 'mousedown' && (e.target as Element).closest('.rowmenu, .rowmenu-btn')) return; setAt(null); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close); window.addEventListener('scroll', close, true); window.addEventListener('resize', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); };
  }, [at]);
  const toggle = () => {
    if (at) { setAt(null); return; }
    const r = btn.current!.getBoundingClientRect();
    const room = window.innerHeight - r.bottom > items.length * 40 + 20;
    setAt({ top: room ? r.bottom + 4 : Math.max(8, r.top - items.length * 40 - 16), right: Math.max(8, window.innerWidth - r.right) });
  };
  return (
    <>
      <button ref={btn} type="button" className="rowmenu-btn" aria-label={label} aria-haspopup="menu" aria-expanded={!!at} onClick={toggle}><Icon name="more" size={18} strokeWidth={3} /></button>
      {at && (
        <div className="rowmenu" role="menu" style={{ top: at.top, right: at.right }}>
          {items.map((i) => (i.plain ? <a key={i.label} role="menuitem" href={i.href}>{i.label}</a> : <Link key={i.label} role="menuitem" href={i.href} onClick={() => setAt(null)}>{i.label}</Link>))}
        </div>
      )}
    </>
  );
}

/** The "⋮" in the table heading: opens the column chooser under the table. */
export function ColumnsButton() {
  return (
    <button type="button" className="rowmenu-btn on-head" aria-label="Choose columns" title="Choose columns" onClick={() => {
      const d = document.querySelector<HTMLDetailsElement>('#cand-columns details');
      if (d) { d.open = true; d.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
    }}><Icon name="moreV" size={18} strokeWidth={3} /></button>
  );
}

/** A dropdown that applies itself: choosing a value sends the form it sits in. */
export function AutoSelect({ name, value, options, label }: { name: string; value: string; options: string[]; label: string }) {
  return <select name={name} defaultValue={value} aria-label={label} onChange={(e) => e.currentTarget.form?.requestSubmit()}>{options.map((o) => <option key={o} value={o}>{o}</option>)}</select>;
}
