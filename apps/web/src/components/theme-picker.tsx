'use client';
import { useEffect, useState } from 'react';

type Theme = 'system' | 'light' | 'dark';
const LABEL: Record<Theme, [string, string]> = { system: ['Match my device', 'Light or dark, following your computer or phone'], light: ['Light', 'Always light'], dark: ['Dark', 'Always dark: easier on the eyes at night'] };

/** Same storage key and attribute as the menu's theme switch, so both always agree. */
export function ThemePicker() {
  const [theme, setTheme] = useState<Theme>('system');
  useEffect(() => { try { const t = localStorage.getItem('ht_theme'); if (t === 'light' || t === 'dark') setTheme(t); } catch { /* storage blocked */ } }, []);
  const pick = (t: Theme) => {
    setTheme(t);
    try { if (t === 'system') localStorage.removeItem('ht_theme'); else localStorage.setItem('ht_theme', t); } catch { /* ignore */ }
    if (t === 'system') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t);
  };
  return (
    <fieldset className="field">
      <legend>Appearance</legend>
      <div className="choice-list">
        {(Object.keys(LABEL) as Theme[]).map((t) => (
          <label key={t} className="check"><input type="radio" name="theme" checked={theme === t} onChange={() => pick(t)} /><span><b>{LABEL[t][0]}</b><span className="hint">{LABEL[t][1]}</span></span></label>
        ))}
      </div>
      <span className="hint">Saved on this device only.</span>
    </fieldset>
  );
}
