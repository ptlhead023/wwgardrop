import { useEffect, useState } from 'react';
import './HistoryBar.css';

const Icon = ({ d }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const UNDO = 'M9 14 4 9l5-5 M4 9h10a6 6 0 0 1 0 12h-3';
const REDO = 'M15 14l5-5-5-5 M20 9H10a6 6 0 0 0 0 12h3';
const RESET = 'M3 12a9 9 0 1 0 3-6.7L3 8 M3 3v5h5';

/** Sahnedeki geri al / ileri al / sıfırla çubuğu (Ctrl+Z, Ctrl+Y de çalışır) */
export default function HistoryBar({ canUndo, canRedo, onUndo, onRedo, onReset, style }) {
  // Sıfırlama iki dokunuşla onaylanır
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  useEffect(() => {
    const h = (e) => {
      if (!(e.ctrlKey || e.metaKey) || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); onUndo(); }
      else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); onRedo(); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onUndo, onRedo]);

  return (
    <div className="hb" style={style}>
      <button type="button" onClick={onUndo} disabled={!canUndo} title="Geri al (Ctrl+Z)" aria-label="Geri al"><Icon d={UNDO} /></button>
      <button type="button" onClick={onRedo} disabled={!canRedo} title="İleri al (Ctrl+Y)" aria-label="İleri al"><Icon d={REDO} /></button>
      <i />
      <button type="button" className={`hb-reset${armed ? ' armed' : ''}`} title="Her şeyi sıfırla" aria-label="Her şeyi sıfırla"
        onClick={() => { if (armed) { setArmed(false); onReset(); } else setArmed(true); }}>
        <Icon d={RESET} /><span>{armed ? 'Emin misin?' : 'Sıfırla'}</span>
      </button>
    </div>
  );
}
