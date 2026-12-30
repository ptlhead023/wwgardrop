import { userRef } from './userRef';
import { useState } from 'react';
import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { db } from './firebase';
import { useAuth } from './App';

const SHOP_ITEMS = [
  { id: 'set_slot', label: 'Set Slotu', desc: 'Kendi item setlerin için 1 ekstra slot (en fazla 100)', price: 25, max: 100, field: 'setSlots', defaultVal: 5 },
  { id: 'wardrobe_slot', label: 'Gardrob Slotu', desc: 'Ekstra 1 gardrob slotu açar', price: 200, max: 25, field: 'wardrobeSlots', defaultVal: 2 },
  { id: 'favorite_slot', label: 'Favori Slotu', desc: 'Her kategoride 1 ekstra favori slotu açar', price: 250, max: 200, field: 'favoriteSlots', defaultVal: 5 },
  { id: 'friend_slot', label: 'Arkadaşlık Slotu', desc: 'Ekstra 1 arkadaş slotu açar', price: 500, max: 25, field: 'friendSlots', defaultVal: 3 },
];

function Toast({ msg, ok }) {
  return (
    <div style={{ position: 'fixed', top: 70, left: '50%', transform: 'translateX(-50%)', zIndex: 9999, padding: '10px 20px', borderRadius: 14, background: ok ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)', border: `1px solid ${ok ? 'rgba(34,197,94,0.4)' : 'rgba(239,68,68,0.4)'}`, color: ok ? '#4ade80' : '#f87171', fontSize: 13, fontWeight: 600, pointerEvents: 'none', whiteSpace: 'nowrap' }}>{msg}</div>
  );
}

export default function Shop() {
  const { user, userDoc, refreshUserDoc } = useAuth();
  const [busy, setBusy] = useState(null);
  const [toast, setToast] = useState(null);

  const showToast = (msg, ok = true) => { setToast({ msg, ok }); setTimeout(() => setToast(null), 3000); };
  const coins = userDoc?.coins ?? 0;

  const purchase = async (item) => {
    if (!user || busy) return;
    const curVal = userDoc?.[item.field] ?? item.defaultVal;
    if (typeof curVal === 'object' || curVal >= item.max) { showToast('Maksimum seviyeye ulaştınız', false); return; }
    if (coins < item.price) { showToast('Yetersiz altın', false); return; }
    setBusy(item.id);
    try {
      const ref = userRef(user.uid);
      const snap = await getDoc(ref);
      if (!snap.exists()) throw new Error('Kullanıcı bulunamadı');
      const d = snap.data();
      const freshCoins = d.coins ?? 0;
      const freshVal = d[item.field] ?? item.defaultVal;
      if (freshCoins < item.price) { showToast('Yetersiz altın', false); setBusy(null); return; }
      if (freshVal >= item.max) { showToast('Zaten maksimumdasınız', false); setBusy(null); return; }
      await updateDoc(ref, { coins: freshCoins - item.price, [item.field]: freshVal + 1 });
      await refreshUserDoc();
      showToast(`+1 ${item.label} eklendi!`);
    } catch (e) { showToast(e.message, false); }
    setBusy(null);
  };

  if (!user) return (
    <div style={{ minHeight: '100dvh', background: '#030712', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <p style={{ color: '#475569', fontSize: 14 }}>Giriş yapmanız gerekiyor.</p>
    </div>
  );

  return (
    <div style={{ minHeight: '100dvh', background: '#030712', color: '#e2e8f0' }}>
      {toast && <Toast {...toast} />}
      <div className="page-col" style={{ maxWidth: 480, margin: '0 auto', padding: '20px 16px 32px', display: 'flex', flexDirection: 'column', gap: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
          <p style={{ fontSize: 20, fontWeight: 800, color: '#e2e8f0' }}>Mağaza</p>
          <div style={{ padding: '7px 14px', borderRadius: 12, background: 'rgba(234,179,8,0.1)', border: '1px solid rgba(234,179,8,0.25)' }}>
            <span style={{ fontSize: 14, fontWeight: 700, color: '#fbbf24' }}>🪙 {coins.toLocaleString()}</span>
          </div>
        </div>
        <div className="shop-list" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {SHOP_ITEMS.map(item => {
            const raw = userDoc?.[item.field];
            const curVal = typeof raw === 'number' ? raw : item.defaultVal;
            const isFull = curVal >= item.max;
            const canAfford = coins >= item.price;
            const isLoading = busy === item.id;
            return (
              <div key={item.id} style={{ padding: '16px', borderRadius: 16, background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.07)', display: 'flex', alignItems: 'center', gap: 14 }}>
                <div style={{ flex: 1 }}>
                  <p style={{ fontSize: 14, fontWeight: 700, color: '#e2e8f0', marginBottom: 3 }}>{item.label}</p>
                  <p style={{ fontSize: 12, color: '#475569', marginBottom: 6 }}>{item.desc}</p>
                  <p style={{ fontSize: 11, color: '#334155' }}>
                    Mevcut: <span style={{ color: '#a78bfa', fontWeight: 700 }}>{curVal}</span>
                    {isFull && <span style={{ marginLeft: 6, color: '#4ade80', fontWeight: 700 }}>MAX</span>}
                  </p>
                </div>
                <button onClick={() => purchase(item)} disabled={isLoading || isFull || !canAfford}
                  style={{ padding: '10px 16px', borderRadius: 12, border: 'none', cursor: (isFull || !canAfford) ? 'default' : 'pointer', background: isFull ? 'rgba(255,255,255,0.04)' : canAfford ? 'rgba(124,58,237,0.25)' : 'rgba(255,255,255,0.04)', color: isFull ? '#334155' : canAfford ? '#a78bfa' : '#475569', fontSize: 13, fontWeight: 700, flexShrink: 0, minWidth: 80 }}>
                  {isLoading ? '…' : isFull ? 'Dolu' : `🪙 ${item.price}`}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}