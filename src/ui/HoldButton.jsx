import { useRef, useState } from 'react';

// Bouton « maintenir pour confirmer » : on garde appuyé, la couleur remplit le bouton, l'action part à la fin.
// Relâcher avant annule. Pour les actions qu'on ne peut pas défaire (désinstaller, supprimer…).
export function HoldButton({ onConfirm, children, holdLabel = 'Maintiens…', className = '', ms = 1100, title, ...rest }) {
  const [p, setP] = useState(0);
  const raf = useRef(0);
  const start = (e) => {
    if (e && e.button > 0) return;
    const t0 = performance.now();
    cancelAnimationFrame(raf.current);
    const tick = (t) => {
      const k = Math.min(1, (t - t0) / ms);
      setP(k);
      if (k < 1) raf.current = requestAnimationFrame(tick);
      else { setP(0); onConfirm(); }
    };
    raf.current = requestAnimationFrame(tick);
  };
  const stop = () => { cancelAnimationFrame(raf.current); setP(0); };
  const key = (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); if (e.type === 'keydown') start(); else stop(); } };
  return (
    <button {...rest} type="button" title={title} className={`hold ${p > 0 ? 'holding' : ''} ${className}`} onPointerDown={start} onPointerUp={stop} onPointerLeave={stop} onKeyDown={key} onKeyUp={key} onClick={(e) => e.stopPropagation()} aria-label={rest['aria-label'] || `${typeof children === 'string' ? children : 'Confirmer'} (maintenir)`}>
      <span className="hold-fill" style={{ transform: `scaleX(${p})` }} />
      <span className="hold-label">{p > 0 ? holdLabel : children}</span>
    </button>
  );
}
