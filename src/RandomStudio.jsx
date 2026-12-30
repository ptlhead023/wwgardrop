// Kombin Stüdyosu: 4'lü rastgele kombin üret, dene, favorile, kaydet
import { useEffect, useMemo, useState } from 'react';
import { fetchSets } from './catalog';
import { seriesKey } from './itemFilters';
import { SLOTS, GRAVE_SLOT, applySet, takeSet } from './utils';
import { useCombos, comboName, comboKey } from './combos';
import { ComboPreview, Heart } from './ComboCard';
import './RandomStudio.css';

const PARTS = [...SLOTS, GRAVE_SLOT];
const REQUIRED = ['avatarClothesBodyId', 'avatarEyesId'];
const ON_BY_DEFAULT = [...REQUIRED, 'avatarHairId', 'avatarHatId', 'avatarBackId'];
const THEMES = [
  ['any', '🎲 Tam rastgele'], ['series', '🧩 Uyumlu seri'], ['sets', '🎁 Set karışımı'],
  ['mine', '⭐ Yıldızlılarım'], ['popular', '🔥 Popüler'],
];
const GENDERS = [['ALL', 'Hepsi'], ['MALE', '👨'], ['FEMALE', '👩']];
const RARITIES = [['ALL', 'Hepsi'], ['COMMON', 'Common'], ['RARE', 'Rare'], ['EPIC', 'Epic'], ['LEGENDARY', 'Legendary']];
const rand = (a) => a[Math.floor(Math.random() * a.length)];

function Chips({ list, value, onChange }) {
  return (
    <div className="rs-chips">
      {list.map(([v, l]) => (
        <button key={v} type="button" className={`rs-chip${value === v ? ' on' : ''}`} onClick={() => onChange(v)}>{l}</button>
      ))}
    </div>
  );
}

export default function RandomStudio({ open, onClose, equipped, setEquipped, typeGroups, slugMap, user, getFavIds, stats }) {
  const combos = useCombos(user);
  const [tab, setTab] = useState('roll');
  const [theme, setTheme] = useState('any');
  const [gender, setGender] = useState('ALL');
  const [rarity, setRarity] = useState('ALL');
  // her parça: 'roll' | 'lock' | 'off'
  const [parts, setParts] = useState(() => Object.fromEntries(PARTS.map((p) => [p.key, ON_BY_DEFAULT.includes(p.key) ? 'roll' : 'off'])));
  const [rolls, setRolls] = useState([]);
  const [at, setAt] = useState(0);
  const [official, setOfficial] = useState([]);
  const [before, setBefore] = useState(null);
  const [note, setNote] = useState('');

  useEffect(() => { if (open) fetchSets().then((s) => setOfficial(s || [])).catch(() => {}); }, [open]);
  useEffect(() => {
    if (!open) return;
    setBefore(null); setNote(''); combos.setMsg('');
    const h = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open]); // eslint-disable-line

  // Seri → parça türüne göre itemler (en az 3 farklı türü olan seriler)
  const series = useMemo(() => {
    const map = new Map();
    for (const p of PARTS) for (const x of typeGroups[p.type] || []) {
      const k = seriesKey(x);
      if (!k) continue;
      if (!map.has(k)) map.set(k, {});
      (map.get(k)[p.key] ||= []).push(x);
    }
    return [...map].filter(([, v]) => Object.keys(v).length >= 3);
  }, [typeGroups]);

  const setIds = useMemo(() => {
    const ids = new Set();
    for (const s of official) for (const items of [s.neutral, s.male, s.female]) Object.values(items || {}).forEach((v) => v && ids.add(v));
    return ids;
  }, [official]);

  const genderOk = (x) => gender === 'ALL' || !x.gender || x.gender === gender;
  const fits = (x) => genderOk(x) && (rarity === 'ALL' || x.rarity === rarity);

  const poolFor = (part) => {
    const all = typeGroups[part.type] || [];
    let pool = all;
    if (theme === 'mine') { const f = new Set(getFavIds(part.type)); pool = all.filter((x) => f.has(x.id)); }
    if (theme === 'popular') pool = all.filter((x) => stats?.fav?.get(x.id) || stats?.worn?.get(x.id));
    if (theme === 'sets') pool = all.filter((x) => setIds.has(x.id));
    return pool.filter(fits);
  };

  const makeOne = (pools, seriesList) => {
    const worn = takeSet(equipped);
    const items = {};
    let label = null;
    let fromSeries = null;
    if (theme === 'series') {
      const [k, v] = rand(seriesList);
      label = k.replace(/^bp\d+-/, '').replace(/-/g, ' ');
      fromSeries = v;
    }
    for (const part of PARTS) {
      const mode = parts[part.key];
      if (mode === 'lock') { if (worn[part.key]) items[part.key] = worn[part.key]; continue; }
      if (mode === 'off') { if (REQUIRED.includes(part.key) && worn[part.key]) items[part.key] = worn[part.key]; continue; }
      const pool = fromSeries ? (fromSeries[part.key] || []).filter(fits) : pools[part.key];
      if (pool.length) items[part.key] = rand(pool).id;
      else if (REQUIRED.includes(part.key) && worn[part.key]) items[part.key] = worn[part.key];
    }
    return { items, name: label || comboName() };
  };

  const roll = () => {
    setNote('');
    const rolling = PARTS.filter((p) => parts[p.key] === 'roll');
    if (!rolling.length) return setNote('En az bir parçayı “karışsın” yap.');
    const pools = Object.fromEntries(rolling.map((p) => [p.key, poolFor(p)]));
    const seriesList = theme === 'series' ? series.filter(([, v]) => rolling.filter((p) => v[p.key]?.some(fits)).length >= 2) : [];
    const empty = theme === 'series' ? !seriesList.length : rolling.every((p) => !pools[p.key].length);
    if (empty) {
      return setNote(theme === 'mine' ? 'Bu filtreye uyan yıldızlı itemin yok. Item sekmesinde ★ ile ekle.'
        : theme === 'popular' ? 'Henüz yeterli oyuncu verisi yok.' : 'Bu filtrelere uyan kombin bulunamadı.');
    }
    const seen = new Set();
    const next = [];
    for (let i = 0; i < 24 && next.length < 4; i++) {
      const c = makeOne(pools, seriesList);
      const k = comboKey(c.items);
      if (!seen.has(k)) { seen.add(k); next.push(c); }
    }
    const history = [...rolls, { id: Date.now(), list: next }].slice(-20);
    setRolls(history);
    setAt(history.length - 1);
  };

  const wear = (items) => {
    if (!before) setBefore(equipped);
    setEquipped((p) => applySet(p, items));
  };
  const cycle = (key) => setParts((p) => ({ ...p, [key]: { roll: 'lock', lock: 'off', off: 'roll' }[p[key]] }));

  if (!open) return null;
  const list = tab === 'roll' ? rolls[at]?.list || [] : combos.favs;
  const wornKey = comboKey(takeSet(equipped));

  return (
    <div className="rs-back" onClick={onClose}>
      <div className="rs-sheet" role="dialog" aria-label="Kombin Stüdyosu" onClick={(e) => e.stopPropagation()}>
        <div className="rs-head">
          <button type="button" className={`rs-tab${tab === 'roll' ? ' on' : ''}`} onClick={() => setTab('roll')}>🎲 Karıştır</button>
          <button type="button" className={`rs-tab${tab === 'favs' ? ' on' : ''}`} onClick={() => setTab('favs')}>❤️ Favorilerim ({combos.favs.length})</button>
          <button type="button" className="rs-close" onClick={onClose} aria-label="Kapat">✕</button>
        </div>

        <div className="rs-body">
          {tab === 'roll' && (
            <>
              <Chips list={THEMES} value={theme} onChange={setTheme} />
              <div className="rs-row">
                <Chips list={GENDERS} value={gender} onChange={setGender} />
                <Chips list={RARITIES} value={rarity} onChange={setRarity} />
              </div>
              <p className="rs-hint">Parçaya dokun: 🎲 karışsın → 🔒 üzerimdeki kalsın → boş</p>
              <div className="rs-chips rs-wrap">
                {PARTS.map((p) => (
                  <button key={p.key} type="button" className={`rs-part ${parts[p.key]}`} onClick={() => cycle(p.key)}>
                    {p.emoji} {p.label} {parts[p.key] === 'roll' ? '🎲' : parts[p.key] === 'lock' ? '🔒' : ''}
                  </button>
                ))}
              </div>
            </>
          )}

          {note && <p className="rs-msg warn">{note}</p>}
          <div className="rs-grid" key={tab === 'roll' ? rolls[at]?.id : 'favs'}>
            {list.map((c, i) => (
              <div key={c.id || i} className={`rs-card${comboKey(takeSet(applySet(equipped, c.items))) === wornKey ? ' worn' : ''}`} style={{ animationDelay: `${Math.min(i, 8) * 70}ms` }}>
                <Heart on={combos.isFav(c.items)} onClick={() => combos.toggleFav(c.items, c.name)} />
                <ComboPreview items={c.items} equipped={equipped} slugMap={slugMap} size={96} />
                <p className="rs-name">{c.name}</p>
                <div className="rs-actions">
                  <button type="button" className="rs-btn main" onClick={() => wear(c.items)}>Dene</button>
                  <button type="button" className="rs-btn" title="Setlerim’e kaydet" onClick={() => combos.addSet(c.items, c.name)}>💾 Set</button>
                </div>
              </div>
            ))}
          </div>
          {!list.length && !note && (
            <p className="rs-empty">{tab === 'roll' ? 'Temanı seç, zarı at: 4 kombin birden gelsin.' : 'Beğendiğin kombinlerde 🤍 simgesine dokun, burada birikir.'}</p>
          )}
        </div>

        <div className="rs-foot">
          {combos.msg && <p className="rs-msg">{combos.msg}</p>}
          <div className="rs-row">
            {tab === 'roll' && rolls.length > 1 && (
              <>
                <button type="button" className="rs-btn" disabled={at <= 0} onClick={() => setAt(at - 1)} aria-label="Önceki zar">◀</button>
                <span className="rs-count">{at + 1}/{rolls.length}</span>
                <button type="button" className="rs-btn" disabled={at >= rolls.length - 1} onClick={() => setAt(at + 1)} aria-label="Sonraki zar">▶</button>
              </>
            )}
            {before && <button type="button" className="rs-btn" onClick={() => { setEquipped(before); setBefore(null); }}>↩ Eski halim</button>}
            {tab === 'roll' && <button type="button" className="rs-roll" onClick={roll}>🎲 {rolls.length ? 'Tekrar salla' : 'Zarı at'}</button>}
          </div>
        </div>
      </div>
    </div>
  );
}
