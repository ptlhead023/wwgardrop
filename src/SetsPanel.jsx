import { useEffect, useState } from 'react';
import { doc, onSnapshot, updateDoc } from 'firebase/firestore';
import { db } from './firebase';
import AvatarRender from './AvatarRender';
import { fetchSets } from './catalog';
import { applySet, takeSet, FREE_SET_SLOTS, MAX_SET_SLOTS, RARITY_COLOR } from './utils';

const btn = { padding: '5px 8px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.12)', background: 'rgba(255,255,255,0.04)', color: '#cbd5e1', fontSize: 11, cursor: 'pointer' };
const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 8 };
const title = { fontSize: 11, fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.08em', margin: '12px 0 8px' };

function Preview({ items, equipped, slugMap }) {
  return (
    <div style={{ height: 100, display: 'flex', justifyContent: 'center', alignItems: 'flex-end', overflow: 'hidden' }}>
      <AvatarRender equippedItems={{ ...applySet(equipped, items), gravestoneId: null, badgeId: null }} slugMap={slugMap} size={72} />
    </div>
  );
}

export default function SetsPanel({ user, equipped, setEquipped, slugMap }) {
  const [mine, setMine] = useState([]);
  const [slots, setSlots] = useState(FREE_SET_SLOTS);
  const [official, setOfficial] = useState(null);
  const [gender, setGender] = useState('female');
  const [name, setName] = useState('');
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (!user) return;
    return onSnapshot(doc(db, 'users', user.uid), (s) => {
      setMine(s.data()?.itemSets || []);
      setSlots(Math.min(MAX_SET_SLOTS, s.data()?.setSlots || FREE_SET_SLOTS));
    }, () => setMsg('Setler okunamadı'));
  }, [user]);
  useEffect(() => { fetchSets().then(setOfficial).catch(() => setOfficial([])); }, []);

  const save = async (next) => {
    try { await updateDoc(doc(db, 'users', user.uid), { itemSets: next }); setMsg(''); return true; }
    catch { setMsg('Kaydedilemedi'); return false; }
  };
  const create = async () => {
    if (mine.length >= slots) return setMsg('Set slotu dolu. Marketten 25 altına yeni slot alabilirsin.');
    const set = { id: Date.now().toString(36), name: name.trim() || `Set ${mine.length + 1}`, items: takeSet(equipped) };
    if (await save([...mine, set])) setName('');
  };
  const wear = (items) => setEquipped((p) => applySet(p, items));

  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: '4px 12px 16px' }}>
      {user && (
        <>
          <p style={title}>Setlerim ({mine.length} / {slots})</p>
          <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
            <input value={name} maxLength={24} onChange={(e) => setName(e.target.value)} placeholder="Yeni set adı"
              style={{ ...btn, flex: 1, minWidth: 0, cursor: 'text' }} />
            <button style={{ ...btn, background: '#7c3aed', color: '#fff' }} onClick={create}>＋ Üzerimdekini kaydet</button>
          </div>
          {msg && <p style={{ fontSize: 11, color: '#f87171', margin: '0 0 8px' }}>{msg}</p>}
          <div style={grid}>
            {mine.map((s) => (
              <div key={s.id} style={{ border: '1px solid rgba(255,255,255,0.1)', borderRadius: 12, padding: 6, textAlign: 'center' }}>
                <Preview items={s.items} equipped={equipped} slugMap={slugMap} />
                <p style={{ fontSize: 11, color: '#e2e8f0', margin: '4px 0', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{s.name}</p>
                <div style={{ display: 'flex', gap: 3, justifyContent: 'center' }}>
                  <button style={btn} onClick={() => wear(s.items)}>Tak</button>
                  <button style={btn} title="Üzerimdekiyle güncelle" onClick={() => window.confirm(`"${s.name}" üzerindekiyle değiştirilsin mi?`) && save(mine.map((x) => (x.id === s.id ? { ...x, items: takeSet(equipped) } : x)))}>💾</button>
                  <button style={btn} title="Adını değiştir" onClick={() => { const n = window.prompt('Set adı', s.name)?.trim(); if (n) save(mine.map((x) => (x.id === s.id ? { ...x, name: n.slice(0, 24) } : x))); }}>✏️</button>
                  <button style={btn} title="Sil" onClick={() => window.confirm(`"${s.name}" silinsin mi?`) && save(mine.filter((x) => x.id !== s.id))}>🗑</button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <p style={{ ...title, flex: 1 }}>Oyun setleri {official ? `(${official.length})` : ''}</p>
        {[['female', '👩'], ['male', '👨']].map(([v, l]) => (
          <button key={v} style={{ ...btn, borderColor: gender === v ? '#a78bfa' : btn.borderColor }} onClick={() => setGender(v)}>{l}</button>
        ))}
      </div>
      {official && !official.length && <p style={{ fontSize: 11, color: '#64748b' }}>Henüz set yüklenmedi (Admin → Ayarlar → Set JSON yükle).</p>}
      <div style={grid}>
        {(official || []).map((s, i) => {
          const items = s.neutral || s[gender] || s.male || s.female;
          return (
            <button key={i} onClick={() => wear(items)} style={{ ...btn, borderColor: `${RARITY_COLOR[s.rarity]}88`, borderRadius: 12 }}>
              <Preview items={items} equipped={equipped} slugMap={slugMap} />
            </button>
          );
        })}
      </div>
    </div>
  );
}
