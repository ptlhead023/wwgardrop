import { useCallback, useEffect, useState } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from './firebase';
import { useAuth } from './App';
import { loadItems } from './ItemCache';
import AvatarRender from './AvatarRender';
import { buildSlugMap, DEFAULT_EQUIPPED } from './utils';

const btn = { padding: '9px 0', borderRadius: 10, border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(255,255,255,0.04)', color: '#cbd5e1', fontSize: 12, fontWeight: 700, cursor: 'pointer' };
const primary = { ...btn, border: 'none', background: 'linear-gradient(135deg,#7c3aed,#a855f7)', color: '#fff' };
const countItems = (eq) => Object.entries(eq || {}).filter(([k, v]) => k.endsWith('Id') && v).length;

export default function Wardrobes({ onEdit }) {
  const { user, userDoc, itemsVersion } = useAuth();
  const [slugMap, setSlugMap] = useState(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError('');
    loadItems(() => {}, itemsVersion)
      .then(({ avatarItems }) => setSlugMap(buildSlugMap(avatarItems)))
      .catch(() => setError('Itemler şu an yüklenemiyor.'));
  }, [itemsVersion]);
  useEffect(() => { load(); }, [load]);

  const list = userDoc?.wardrobes || [];
  const slots = userDoc?.wardrobeSlots || 2;
  const activeId = list.some((w) => w.id === userDoc?.activeWardrobeId) ? userDoc.activeWardrobeId : list[0]?.id;

  const write = async (patch) => {
    if (!user) return false;
    setBusy(true); setMsg('');
    try { await updateDoc(doc(db, 'users', user.uid), patch); return true; }
    catch { setMsg('Kaydedilemedi, tekrar dene.'); return false; }
    finally { setBusy(false); }
  };
  const activate = (w) => write({ activeWardrobeId: w.id, equippedItems: w.equippedItems || DEFAULT_EQUIPPED });
  const edit = async (w) => { if (await activate(w)) onEdit(w); };
  const add = () => {
    if (list.length >= slots) return setMsg('Gardrop slotların dolu. Marketten yeni slot alabilirsin.');
    const w = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: `Gardrop ${list.length + 1}`,
      tags: [], equippedItems: { ...DEFAULT_EQUIPPED, ...(userDoc?.equippedItems || {}) }, createdAt: Date.now(), order: list.length,
    };
    write({ wardrobes: [...list, w] });
  };
  const rename = (w) => {
    const name = window.prompt('Gardrop adı', w.name || '')?.trim();
    if (name) write({ wardrobes: list.map((x) => (x.id === w.id ? { ...x, name: name.slice(0, 24) } : x)) });
  };
  const remove = (w) => {
    if (!window.confirm(`"${w.name || 'Gardrop'}" silinsin mi?`)) return;
    write({ wardrobes: list.filter((x) => x.id !== w.id).map((x, i) => ({ ...x, order: i })) });
  };

  return (
    <div style={{ minHeight: '100dvh', background: '#030712', color: '#e2e8f0' }}>
      <div style={{ maxWidth: 1040, margin: '0 auto', padding: '20px 16px 32px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
          <div style={{ flex: 1 }}>
            <p style={{ fontSize: 20, fontWeight: 800, margin: 0 }}>Gardroplarım</p>
            <p style={{ fontSize: 12, color: '#64748b', margin: '2px 0 0' }}>{list.length} / {slots} slot</p>
          </div>
          <button style={{ ...primary, padding: '9px 16px', opacity: list.length >= slots ? 0.5 : 1 }} disabled={busy} onClick={add}>＋ Yeni gardrop</button>
        </div>

        {msg && <p style={{ fontSize: 12, color: '#fbbf24' }}>{msg}</p>}
        {error && <p style={{ fontSize: 13, color: '#f87171' }}>{error} <button style={{ ...btn, padding: '4px 10px' }} onClick={load}>Tekrar dene</button></p>}
        {!slugMap && !error && <p style={{ fontSize: 13, color: '#64748b', textAlign: 'center', padding: 40 }}>Itemler yükleniyor…</p>}

        {slugMap && !list.length && (
          <div style={{ textAlign: 'center', padding: '60px 0', color: '#64748b' }}>
            <p style={{ fontSize: 48, margin: 0 }}>👗</p>
            <p style={{ fontSize: 13 }}>Henüz gardrobun yok. Üzerindeki kombinle ilkini oluştur.</p>
          </div>
        )}

        {slugMap && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(165px, 1fr))', gap: 12 }}>
            {list.map((w, i) => {
              const active = w.id === activeId;
              return (
                <div key={w.id} style={{ borderRadius: 18, overflow: 'hidden', border: `2px solid ${active ? '#7c3aed' : 'rgba(255,255,255,0.08)'}`, background: '#0b0f1c' }}>
                  <div style={{ position: 'relative', height: 200, display: 'flex', justifyContent: 'center', alignItems: 'flex-end', overflow: 'hidden', background: 'linear-gradient(180deg,#1e2440,#111428)' }}>
                    <AvatarRender equippedItems={{ ...(w.equippedItems || DEFAULT_EQUIPPED), gravestoneId: null }} slugMap={slugMap} size={132} />
                    {active && <span style={{ position: 'absolute', zIndex: 20, top: 8, left: 8, fontSize: 9, fontWeight: 800, padding: '3px 8px', borderRadius: 20, background: '#7c3aed' }}>AKTİF</span>}
                  </div>
                  <div style={{ padding: 10 }}>
                    <p style={{ fontSize: 13, fontWeight: 700, margin: 0, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{w.name || `Gardrop ${i + 1}`}</p>
                    <p style={{ fontSize: 11, color: '#64748b', margin: '2px 0 8px' }}>{countItems(w.equippedItems)} item</p>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                      <button style={primary} disabled={busy} onClick={() => edit(w)}>Düzenle</button>
                      <button style={{ ...btn, opacity: active ? 0.5 : 1 }} disabled={busy || active} onClick={() => activate(w)}>{active ? '✓ Aktif' : 'Giy'}</button>
                      <button style={btn} disabled={busy} onClick={() => rename(w)}>✏️ Ad</button>
                      <button style={{ ...btn, color: '#f87171' }} disabled={busy} onClick={() => remove(w)}>🗑 Sil</button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
