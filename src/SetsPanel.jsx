import { useEffect, useState } from 'react';
import { useCombos } from './combos';
import { ComboPreview as Preview, Heart } from './ComboCard';
import './RandomStudio.css';
import { fetchSets } from './catalog';
import { applySet, takeSet, RARITY_COLOR } from './utils';

const btn = { padding: '5px 8px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.12)', background: 'rgba(255,255,255,0.04)', color: '#cbd5e1', fontSize: 11, cursor: 'pointer' };
const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 8 };
const title = { fontSize: 11, fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.08em', margin: '12px 0 8px' };

export default function SetsPanel({ user, equipped, setEquipped, slugMap }) {
  const combos = useCombos(user);
  const { sets: mine, favs, slots, msg, isFav, toggleFav, saveSets: save } = combos;
  const [official, setOfficial] = useState(null);
  const [gender, setGender] = useState('female');
  const [name, setName] = useState('');

  useEffect(() => { fetchSets().then(setOfficial).catch(() => setOfficial([])); }, []);

  const create = async () => {
    if (await combos.addSet(takeSet(equipped), name.trim())) setName('');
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
          {msg && <p style={{ fontSize: 11, color: '#fbbf24', margin: '0 0 8px' }}>{msg}</p>}
          <div style={grid}>
            {mine.map((s) => (
              <div key={s.id} style={{ position: 'relative', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 12, padding: 6, textAlign: 'center' }}>
                <Heart on={isFav(s.items)} onClick={() => toggleFav(s.items, s.name)} />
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
      {favs.length > 0 && (
        <>
          <p style={title}>❤️ Favori kombinler ({favs.length})</p>
          <div style={grid}>
            {favs.map((f) => (
              <div key={f.id} style={{ position: 'relative', border: '1px solid rgba(244,114,182,0.35)', borderRadius: 12, padding: 6, textAlign: 'center' }}>
                <Heart on onClick={() => toggleFav(f.items)} />
                <Preview items={f.items} equipped={equipped} slugMap={slugMap} />
                <p style={{ fontSize: 11, color: '#e2e8f0', margin: '4px 0', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', textTransform: 'capitalize' }}>{f.name}</p>
                <div style={{ display: 'flex', gap: 3, justifyContent: 'center' }}>
                  <button style={btn} onClick={() => wear(f.items)}>Tak</button>
                  <button style={btn} title="Setlerim’e kaydet" onClick={() => combos.addSet(f.items, f.name)}>💾</button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      {official?.length > 0 && <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <p style={{ ...title, flex: 1 }}>Oyun setleri {official ? `(${official.length})` : ''}</p>
        {[['female', '👩'], ['male', '👨']].map(([v, l]) => (
          <button key={v} style={{ ...btn, borderColor: gender === v ? '#a78bfa' : btn.borderColor }} onClick={() => setGender(v)}>{l}</button>
        ))}
      </div>}
      <div style={grid}>
        {(official || []).map((s, i) => {
          const items = s.neutral || s[gender] || s.male || s.female;
          return (
            <div key={i} style={{ position: 'relative' }}>
              <Heart on={isFav(items)} onClick={() => toggleFav(items)} />
              <button onClick={() => wear(items)} style={{ ...btn, width: '100%', borderColor: `${RARITY_COLOR[s.rarity]}88`, borderRadius: 12 }}>
                <Preview items={items} equipped={equipped} slugMap={slugMap} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
