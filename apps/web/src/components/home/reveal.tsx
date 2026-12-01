'use client';
import { useEffect } from 'react';

/**
 * Mount once per page. Anything with class "rv" below the fold fades and rises into place as it scrolls into view.
 * Without JavaScript (or with "reduce motion") nothing is ever hidden: the hiding only starts once this has run.
 */
export function RevealOnScroll() {
  useEffect(() => {
    const root = document.documentElement;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) return;
    const items = Array.from(document.querySelectorAll<HTMLElement>('.rv'));
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    for (const el of items) { if (el.getBoundingClientRect().top < window.innerHeight * 0.92) el.classList.add('in'); else io.observe(el); }
    root.classList.add('rv-on');
    return () => { io.disconnect(); root.classList.remove('rv-on'); };
  }, []);
  return null;
}
