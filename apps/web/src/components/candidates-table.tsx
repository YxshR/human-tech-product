'use client';
import Link from 'next/link';
import { useRouter, usePathname } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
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

/** A dropdown for a LiveForm: choosing a value applies it, because the form listens for changes. */
export function AutoSelect({ name, value, options, label }: { name: string; value: string; options: string[]; label: string }) {
  return <select name={name} defaultValue={value} aria-label={label}>{options.map((o) => <option key={o} value={o}>{o}</option>)}</select>;
}

/** Reads a form into an address: blank answers are left out, so "Any" leaves no trace in the link. */
function formAddress(form: HTMLFormElement, path: string): string {
  const q = new URLSearchParams();
  for (const [k, v] of new FormData(form)) if (typeof v === 'string' && v.trim() !== '') q.set(k, v.trim());
  const text = q.toString();
  return text ? `${path}?${text}` : path;
}

/** A form that applies itself: picking a value, or typing after a short pause, updates the list at once, with no button to press. */
export function LiveForm({ className, children, delay = 0 }: { className?: string; children: ReactNode; delay?: number }) {
  const router = useRouter(); const path = usePathname(); const [pending, start] = useTransition(); const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const go = (form: HTMLFormElement) => { clearTimeout(timer.current); start(() => router.replace(formAddress(form, path), { scroll: false })); };
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <form className={className} aria-busy={pending || undefined} onSubmit={(e) => { e.preventDefault(); go(e.currentTarget); }}
      onChange={(e) => { const form = e.currentTarget; const t = e.target as HTMLElement; const typing = t instanceof HTMLInputElement && ['text', 'search', ''].includes(t.type); clearTimeout(timer.current); timer.current = setTimeout(() => go(form), typing ? delay : 0); }}>
      {children}
    </form>
  );
}

/** The search box: results follow what is typed (after a short pause), and a cross clears it. Keeps the cursor where it was. */
export function LiveSearch({ value, fixed, placeholder }: { value: string; fixed: Record<string, string>; placeholder: string }) {
  const router = useRouter(); const path = usePathname(); const [, start] = useTransition();
  const input = useRef<HTMLInputElement>(null); const form = useRef<HTMLFormElement>(null); const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [filled, setFilled] = useState(value.length > 0);
  const go = () => { clearTimeout(timer.current); if (form.current) start(() => router.replace(formAddress(form.current!, path), { scroll: false })); };
  // Someone pressed Reset or followed a link: show what the address says, unless the person is typing right now.
  useEffect(() => { if (input.current && document.activeElement !== input.current) { input.current.value = value; setFilled(value.length > 0); } }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <form ref={form} className="cand-search" role="search" onSubmit={(e) => { e.preventDefault(); go(); }}>
      {Object.entries(fixed).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <Icon name="search" size={18} />
      <input ref={input} name="q" type="search" defaultValue={value} placeholder={placeholder} aria-label="Search candidates" autoComplete="off" maxLength={100}
        onChange={() => { setFilled(!!input.current?.value); clearTimeout(timer.current); timer.current = setTimeout(go, 300); }} />
      {filled && <button type="button" className="cand-search-clear" aria-label="Clear search" onClick={() => { if (input.current) { input.current.value = ''; setFilled(false); input.current.focus(); } go(); }}><Icon name="x" size={16} /></button>}
    </form>
  );
}
