'use client';
import Link from 'next/link';
import { useRef } from 'react';
import { Icon } from '../icons';

/** The header's menu on phones and tablets. A plain <details>, so it opens without JavaScript; with it, picking a link closes it again. */
export function SiteMenu({ links }: { links: Array<[string, string]> }) {
  const box = useRef<HTMLDetailsElement>(null);
  return (
    <details className="site-menu" ref={box}>
      <summary aria-label="Menu"><Icon name="menu" size={20} /></summary>
      <nav aria-label="Main, small screens">{links.map(([href, label]) => <Link key={href} href={href} onClick={() => { if (box.current) box.current.open = false; }}>{label}</Link>)}</nav>
    </details>
  );
}
