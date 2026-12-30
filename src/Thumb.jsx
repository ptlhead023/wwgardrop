import { useState } from 'react';

/** Küçük resim: önce @3x, olmazsa 1x. Asıl boyutundan büyütülmez. */
export default function Thumb({ url, fit = '88%', fallback = null, style }) {
  const [step, setStep] = useState({ url, n: 0 });
  const n = step.url === url ? step.n : 0;
  if (!url || n > 1) return fallback;
  return (
    <img src={n === 0 ? url.replace(/\.png$/, '@3x.png') : url} alt="" loading="lazy" draggable={false}
      onError={() => setStep({ url, n: n + 1 })}
      style={{ maxWidth: fit, maxHeight: fit, width: 'auto', height: 'auto', pointerEvents: 'none', ...style }} />
  );
}
