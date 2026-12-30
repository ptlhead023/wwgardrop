import { useEffect, useState } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from './firebase';
import { useAuth } from './App';
import { loadItems } from './ItemCache';
import AvatarRender from './AvatarRender';
import { buildSlugMap } from './utils';

export default function Wardrobes({ onEdit }) {
  const { user, userDoc } = useAuth();
  const [slugMap, setSlugMap] = useState({});
  useEffect(() => {
    loadItems().then((r) => setSlugMap(buildSlugMap(r.avatarItems))).catch(() => {});
  }, []);
  const list = userDoc?.wardrobes || [];
  const activeId = userDoc?.activeWardrobeId || list[0]?.id;
  const select = (w) => updateDoc(doc(db, 'users', user.uid), { activeWardrobeId: w.id, equippedItems: w.equippedItems || {} });
  const btn = { padding: '8px 14px', margin: 4, borderRadius: 8, border: '1px solid #475569', background: '#1e293b', color: '#fff', cursor: 'pointer' };
  return (
    <div style={{ padding: 16, color: '#fff' }}>
      <h2>Gardroplar</h2>
      {!list.length && <button style={btn} onClick={onEdit}>Gardrop oluşturmak için oda aç</button>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10 }}>
        {list.map((w, i) => (
          <div key={w.id} style={{ textAlign: 'center', padding: 8, borderRadius: 12, border: `2px solid ${w.id === activeId ? '#7c3aed' : '#334155'}` }}>
            <AvatarRender equippedItems={w.equippedItems || {}} slugMap={slugMap} size={96} />
            <div>{w.name || `Gardrop ${i + 1}`}</div>
            <button style={btn} disabled={w.id === activeId} onClick={() => select(w)}>{w.id === activeId ? 'Aktif' : 'Seç'}</button>
            <button style={btn} onClick={async () => { await select(w); onEdit(); }}>Düzenle</button>
          </div>
        ))}
      </div>
    </div>
  );
}
