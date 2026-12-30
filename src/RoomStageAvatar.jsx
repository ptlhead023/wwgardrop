import { useEffect, useRef, useState } from 'react';
import GraveSwap from './GraveSwap';

/** Sahnenin zeminine oturan, sahne boyutuna göre büyüyen avatar */
export default function RoomStageAvatar({ equippedItems, slugMap, grave = false }) {
  const ref = useRef(null);
  const [size, setSize] = useState(168);
  useEffect(() => {
    const el = ref.current;
    const obs = new ResizeObserver(() => {
      const { clientWidth: w, clientHeight: h } = el;
      setSize(Math.round(Math.min(w * 0.58, Math.max(h * 0.52, 168))));
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);
  return (
    <div ref={ref} className="stage-avatar" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
      <GraveSwap equippedItems={equippedItems} slugMap={slugMap} size={size} grave={grave} />
    </div>
  );
}
