/** The Convoy mark: three units travelling in formation. Drawn inline so it needs no image request and follows the logo tile's colour. */
export function LogoMark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M4 7.5 8.5 12 4 16.5" opacity=".55" /><path d="M10 7.5 14.5 12 10 16.5" opacity=".8" /><path d="M16 7.5 20.5 12 16 16.5" />
    </svg>
  );
}
