import { useEffect, useState } from 'react';
import { collection, deleteDoc, deleteField, doc, getDocs, query, updateDoc, where, documentId, writeBatch } from 'firebase/firestore';
import { db } from './firebase';
import { userRef } from './userRef';

const btn = { padding: '6px 10px', margin: 2, borderRadius: 8, border: '1px solid #475569', background: 'transparent', color: '#fff', cursor: 'pointer', fontSize: 12 };

export default function GuestsPanel() {
  const [list, setList] = useState([]);
  const [search, setSearch] = useState('');
  const load = async () => {
    const snap = await getDocs(collection(db, 'guests'));
    setList(snap.docs.map((d) => ({ ...d.data(), id: d.id })).sort((a, b) => (b.lastLoginAt?.seconds || 0) - (a.lastLoginAt?.seconds || 0)));
  };
  const run = async (task) => {
    try { await task(); await load(); } catch (e) { window.alert(e.message); }
  };
  useEffect(() => { run(async () => {}); }, []);

  const migrate = () => run(async () => {
    const old = await getDocs(query(collection(db, 'users'), where(documentId(), '>=', 'guest_'), where(documentId(), '<', 'guest`')));
    for (let i = 0; i < old.docs.length; i += 200) {
      const batch = writeBatch(db);
      old.docs.slice(i, i + 200).forEach((d) => {
        batch.set(doc(db, 'guests', d.id), d.data(), { merge: true });
        batch.delete(d.ref);
      });
      await batch.commit();
    }
    window.alert(`${old.docs.length} misafir taşındı`);
  });

  const shown = list.filter((g) => `${g.adminLabel || ''} ${g.displayName || ''} ${(g.guestNames || []).join(' ')} ${g.id}`.toLowerCase().includes(search.toLowerCase()));

  return (
    <div style={{ marginTop: 12, color: '#fff' }}>
      <b>Misafirler ({list.length})</b>
      <button style={btn} onClick={load}>Yenile</button>
      <button style={btn} onClick={migrate}>Eski misafirleri taşı</button>
      <input style={{ ...btn, display: 'block', width: '100%', cursor: 'text' }} placeholder="İsim veya ID ara" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div style={{ maxHeight: 400, overflow: 'auto' }}>
        {shown.map((g) => (
          <div key={g.id} style={{ borderBottom: '1px solid #334155', padding: 6, fontSize: 12 }}>
            <div><b>{g.adminLabel || g.displayName || 'İsimsiz'}</b> · {g.coins || 0} 🪙 · {g.guestLoginCount || 1} giriş</div>
            <div style={{ color: '#94a3b8' }}>{(g.guestNames || []).join(', ')} · {g.lastLoginAt?.toDate?.().toLocaleString('tr-TR')} · {g.id}</div>
            <button style={btn} onClick={() => {
              const label = window.prompt('Bu misafire verilecek tanım', g.adminLabel || '');
              if (label !== null) run(() => updateDoc(userRef(g.id), { adminLabel: label.trim() || deleteField() }));
            }}>Tanımla</button>
            <button style={{ ...btn, color: '#f87171' }} onClick={() => {
              if (window.confirm(`${g.adminLabel || g.displayName || g.id} silinsin mi?`)) run(() => deleteDoc(userRef(g.id)));
            }}>Sil</button>
          </div>
        ))}
      </div>
    </div>
  );
}
