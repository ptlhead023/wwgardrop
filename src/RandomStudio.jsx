// Kombin Stüdyosu: 4’lü sayfalar halinde rastgele kombin üretimi (v10)
import { useEffect, useMemo, useRef, useState } from 'react';
import AvatarRender from './AvatarRender';
import Thumb from './Thumb';
import { seriesKey, slugOf } from './itemFilters';
import { SLOTS, LEGS_SLOT, BADGE_SLOT, SKIN_COLORS, takeSet, getThumbnailUrl } from './utils';
import { useCombos, comboName } from './combos';
import { ComboPreview, Heart } from './ComboCard';
import './RandomStudio.css';
import { COLORS, colorScore, hasColor, ensureColors, loadServerColors, isIdle, dominant, sharingBroken } from './colorIndex';

const PARTS = [...SLOTS, LEGS_SLOT, BADGE_SLOT];
const REQUIRED = ['avatarClothesBodyId', 'avatarEyesId'];
const DEFAULT_ON = [...REQUIRED, 'avatarHairId', 'avatarHatId', 'avatarBackId'];
const NO_COLOR = ['EYES', 'MOUTH'];
const STYLES = [['all', 'Her şey'], ['series', 'Uyumlu seri'], ['legend', 'Efsanevi'], ['plain', 'Sade'], ['gem', 'Gemli'], ['mine', 'Favori parçalarım'], ['trend', 'Trend'], ['new', 'Yeniler']];
const GENDERS = [['', 'Hepsi'], ['MALE', 'Erkek'], ['FEMALE', 'Kadın']];
const MAX_UNDO = 100;
const POWER = [['Hafif', 0.5], ['Orta', 0.75], ['Güçlü', 0.93]];
// [ad, ikon, item adında aranan sözcükler, renk sıraları]
const THEMES = [
  ['Gece', '🌙', 'night moon', [9, 5, 6]], ['Melek', '👼', 'angel', [10, 2]], ['Şeytan', '😈', 'devil demon', [0, 9]],
  ['Ateş', '🔥', 'fire', [0, 1]], ['Buz', '❄️', 'ice snow winter', [4, 5, 10]], ['Cadılar Bayramı', '🎃', 'halloween skull zombie', [1, 9]],
  ['Vampir', '🧛', 'vampire', [0, 9]], ['Büyücü', '🪄', 'witch wizard magic', [6, 5]], ['Korsan', '🏴‍☠️', 'pirate ocean', [8, 0]],
  ['Kraliyet', '👑', 'king queen princess knight', [2, 6]], ['Ninja', '🥷', 'ninja samurai', [9, 0]], ['Yaz', '🏖', 'summer beach', [2, 4, 1]],
  ['Çiçek', '🌸', 'flower', [7, 3]], ['Aşk', '💘', 'love heart wedding', [7, 0]], ['Uzay', '🚀', 'space alien', [6, 5]],
  ['Siber', '🤖', 'cyber neon robot', [4, 7]], ['Yılbaşı', '🎄', 'christmas santa', [0, 3, 10]], ['Kurt', '🐺', 'wolf', [11, 8]],
  ['Kedi', '🐱', 'cat', [1, 9]], ['Tavşan', '🐰', 'bunny', [10, 7]], ['Ejderha', '🐉', 'dragon', [3, 0]], ['Mısır', '🏺', 'egypt anubis', [2, 8]],
  ['Şeker', '🍭', 'candy sweet', [7, 4]],
];
const fold = (t) => t.toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
// Listede olmayan sözcük doğrudan item adlarında aranır
const themeOf = (text) => {
  const q = fold(text);
  if (!q) return null;
  const t = THEMES.find(([n, , w]) => fold(n).startsWith(q) || w.split(' ').includes(q));
  return t ? { name: t[0], words: t[2].split(' '), colors: t[3] } : { name: text.trim(), words: q.split(/\s+/), colors: [] };
};
const hits = (x, theme) => slugOf(x).split('-').some((w) => theme.words.some((k) => w === k || (k.length > 3 && w.startsWith(k))));
const shuffled = (a) => [...a].sort(() => Math.random() - 0.5);
const rand = (a) => a[Math.floor(Math.random() * a.length)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const pretty = (s) => s.replace(/^bp\d+-/, '').replace(/-/g, ' ');
const stored = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };

export default function RandomStudio(props) {
  return props.open ? <Studio {...props} /> : null;
}

const CUR = [['', 'Fark etmez'], ['costInGems', '💎 Gem'], ['costInGold', '🪙 Altın'], ['costInRoses', '🌹 Gül'], ['free', 'Fiyatsız']];
const RAR = [['COMMON', 'Common'], ['RARE', 'Rare'], ['EPIC', 'Epic'], ['LEGENDARY', 'Legendary']];
const DEFAULTS = { gender: '', rarity: [], age: '', cur: '', min: '', max: '', tmin: '', tmax: '', theme: '', terms: [], source: '', strict: false, colors: [], power: 0.75, harmony: true, skin: false, on: DEFAULT_ON };
const num = (v, d) => (v === '' || isNaN(+v) ? d : +v);

const STOP = new Set('male female the and for with item avatar new old'.split(' '));

function Studio({ onClose, equipped, setEquipped, typeGroups, slugMap, user, getFavIds, stats }) {
  const [future, setFuture] = useState([]);
  const [termQ, setTermQ] = useState('');
  const [pick, setPick] = useState(null); // { part, q }
  const [skins, setSkins] = useState(() => shuffled(SKIN_COLORS).slice(0, 4));
  const combos = useCombos(user);
  const pageKey = `ww_studio_pages_${user?.uid || 'guest'}`;
  const [f, setF] = useState(() => ({ ...DEFAULTS, ...stored('ww_studio_v10', {}) }));
  const [pages, setPages] = useState(() => stored(pageKey, []));
  const [at, setAt] = useState(() => Math.max(0, stored(pageKey, []).length - 1));
  const [past, setPast] = useState([]);
  const [tab, setTab] = useState('make');
  const [drawer, setDrawer] = useState(false);
  const [sel, setSel] = useState(null);
  const [pins, setPins] = useState({});
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [before, setBefore] = useState(null);
  const touch = useRef(0);
  // Stüdyo açıkken renk hafızası arka planda dolar
  const [memory, setMemory] = useState({ known: 0, total: 0, broken: false });
  useEffect(() => {
    const all = PARTS.filter((p) => !NO_COLOR.includes(p.type)).flatMap((p) => typeGroups[p.type] || []);
    const failed = new Set();
    let last = [], alive = true;
    const tick = () => {
      if (!alive || document.hidden || !isIdle()) return;
      last.filter((x) => !hasColor(x.id)).forEach((x) => failed.add(x.id));
      const unknown = all.filter((x) => !hasColor(x.id));
      setMemory({ known: all.length - unknown.length, total: all.length, broken: sharingBroken() });
      last = unknown.filter((x) => !failed.has(x.id)).slice(0, 36);
      if (last.length) ensureColors(last, 0);
    };
    let t;
    loadServerColors().then(() => { tick(); t = setInterval(tick, 3000); });
    return () => { alive = false; clearInterval(t); };
  }, [typeGroups]);


  useEffect(() => { try { localStorage.setItem(pageKey, JSON.stringify(pages)); } catch { setNote('Tarayıcı deposu dolu, birkaç sayfa sil.'); } }, [pages, pageKey]);
  useEffect(() => { try { localStorage.setItem('ww_studio_v10', JSON.stringify(f)); } catch { /* önemsiz */ } }, [f]);

  const set = (patch) => { setNote(''); setF((x) => ({ ...x, ...patch })); };
  const flip = (l, v) => (l.includes(v) ? l.filter((x) => x !== v) : [...l, v]);
  const priced = f.cur && f.cur !== 'free';
  const price = (x) => (priced ? x?.[f.cur] || 0 : 0);
  const byId = useMemo(() => new Map(Object.values(typeGroups).flat().map((x) => [x.id, x])), [typeGroups]);
  const newLine = useMemo(() => {
    const o = [...byId.values()].map((x) => x.order).sort((a, b) => b - a);
    return o[Math.floor(o.length * 0.15)] ?? 0;
  }, [byId]);

  const terms = useMemo(() => {
    const n = new Map();
    for (const x of byId.values()) for (const w of new Set(slugOf(x).split('-'))) {
      if (w.length > 2 && !/\d/.test(w) && !STOP.has(w)) n.set(w, (n.get(w) || 0) + 1);
    }
    return [...n].filter(([, c]) => c >= 8).sort((a, b) => b[1] - a[1]);
  }, [byId]);
  const mood = (typed = themeOf(f.theme)) => {
    if (!f.terms.length) return typed;
    return { name: typed?.name || f.terms.slice(0, 2).join(' + '), words: [...(typed?.words || []), ...f.terms], colors: typed?.colors || [] };
  };
  const seriesList = useMemo(() => {
    const n = new Map();
    for (const x of byId.values()) { const k = seriesKey(x); if (k) n.set(k, (n.get(k) || 0) + 1); }
    return [...n].filter(([, c]) => c >= 4).map(([k]) => k);
  }, [byId]);

  // Kesin kurallar: buradan geçmeyen parça hiçbir zaman üretilmez
  const pools = useMemo(() => Object.fromEntries(PARTS.map((p) => {
    const theme = f.strict ? mood() : null;
    const favs = f.source === 'mine' ? new Set(getFavIds(p.type)) : null;
    return [p.key, (typeGroups[p.type] || []).filter((x) =>
      (!f.gender || !x.gender || x.gender === f.gender)
      && (!f.rarity.length || f.rarity.includes(x.rarity))
      && (!f.age || (f.age === 'new') === (x.order >= newLine))
      && (f.cur !== 'free' || !(x.costInGold || x.costInGems || x.costInRoses))
      && (!priced || (x[f.cur] > 0 && x[f.cur] >= num(f.min, 0) && x[f.cur] <= num(f.max, Infinity)))
      && (!theme || hits(x, theme))
      && (!favs || favs.has(x.id))
      && (f.source !== 'trend' || stats?.fav?.get(x.id)))];
  })), [typeGroups, f.gender, f.rarity, f.age, f.cur, f.min, f.max, f.strict, f.theme, f.terms, f.source, getFavIds, stats, newLine, priced]);

  const choose = (p, pool, theme, tone) => {
    if (theme) {
      const t = pool.filter((x) => (theme.series ? seriesKey(x) === theme.series : hits(x, theme)));
      if (t.length && (theme.series || Math.random() < 0.85)) pool = t;
    }
    let colors = f.colors.length ? f.colors : theme?.colors || [];
    if (!colors.length && f.harmony && tone != null) colors = [tone];
    if (!colors.length || NO_COLOR.includes(p.type) || Math.random() > f.power) return rand(pool);
    const w = Object.fromEntries(colors.map((i) => [i, 3]));
    const good = pool.map((x) => [x, colorScore(x.id, w) ** 2]).filter(([, v]) => v > 0.02);
    if (!good.length) return rand(pool);
    let r = Math.random() * good.reduce((t, [, v]) => t + v, 0);
    return (good.find(([, v]) => (r -= v) <= 0) || good[good.length - 1])[0];
  };

  const activeParts = () => PARTS.filter((p) => f.on.includes(p.key) || pins[p.key])
    .sort((a, b) => (b.type === 'SHIRT') - (a.type === 'SHIRT'));
  const total = (items) => PARTS.reduce((t, p) => t + price(byId.get(items[p.key])), 0);

  // Toplam bütçe aralığını tutturana kadar dener; tutmazsa null
  const rollLook = (parts, theme, base, used) => {
    const lo = priced ? num(f.tmin, 0) : 0, hi = priced ? num(f.tmax, Infinity) : Infinity;
    const cheapest = parts.map((p) => (pins[p.key] ? price(byId.get(pins[p.key])) : pools[p.key].reduce((m, x) => Math.min(m, price(x)), Infinity))).map((v) => (v === Infinity ? 0 : v));
    for (let n = 0; n < 250; n++) {
      const items = { ...base };
      let spent = total(Object.fromEntries(Object.entries(base).filter(([k]) => !parts.some((p) => p.key === k))));
      parts.forEach((p, i) => {
        if (pins[p.key]) { items[p.key] = pins[p.key]; spent += price(byId.get(pins[p.key])); return; }
        let pool = pools[p.key];
        if (hi < Infinity) { const cap = hi - spent - cheapest.slice(i + 1).reduce((a, b) => a + b, 0); pool = pool.filter((x) => price(x) <= cap); }
        if (lo > spent && n > 5) { const floor = ((lo - spent) / (parts.length - i)) * Math.random() * 2; const up = pool.filter((x) => price(x) >= floor); if (up.length) pool = up; }
        if (p.type === 'SHIRT') { const fresh = pool.filter((x) => !used.has(x.id)); if (fresh.length) pool = fresh; }
        const x = pool.length ? choose(p, pool, theme, dominant(items.avatarClothesBodyId)) : null;
        items[p.key] = x?.id ?? null;
        spent += price(x);
      });
      if (spent >= lo && spent <= hi) return items;
    }
    return null;
  };

  const generate = async (base, surprise) => {
    if (busy) return;
    const parts = activeParts();
    const empty = parts.filter((p) => !pins[p.key] && !pools[p.key].length);
    const need = empty.find((p) => REQUIRED.includes(p.key));
    if (need) return setNote(`${need.label} için bu kurallara uyan parça yok. Fiyat ya da nadirlik aralığını genişlet.`);
    setBusy(true); setNote(''); setDrawer(false);
    const themes = surprise ? shuffled(THEMES).slice(0, 4).map(([n]) => themeOf(n)) : Array(4).fill(mood());
    const tones = shuffled(SKIN_COLORS).slice(0, 4);
    const series = f.source === 'series' && !base ? shuffled(seriesList).slice(0, 4) : [];
    if (f.harmony || f.colors.length || themes[0]) {
      await Promise.race([loadServerColors(), new Promise((r) => setTimeout(r, f.colors.length ? 8000 : 600))]);
      const sample = parts.filter((p) => !NO_COLOR.includes(p.type)).flatMap((p) => shuffled(pools[p.key]).slice(0, 16)).filter((x) => !hasColor(x.id));
      if (sample.length) await ensureColors(shuffled(sample), 900);
    }
    const noColor = f.colors.length > 0 && !parts.some((p) => pools[p.key].some((x) => colorScore(x.id, Object.fromEntries(f.colors.map((i) => [i, 3]))) > 0.15));
    const used = new Set();
    const looks = [];
    for (let i = 0; i < 4; i++) {
      let from = base;
      let changing = parts;
      if (base) changing = shuffled(parts.filter((p) => !pins[p.key])).slice(0, 2);
      else from = { skinColor: equipped.skinColor, bodyPaintSlug: equipped.bodyPaintSlug };
      if (!base && f.skin) { const n = tones[i]; from = { skinColor: n, bodyPaintSlug: `skin-${n}` }; }
      const theme = series[i] ? { words: [], colors: [], series: series[i] } : themes[i];
      const items = rollLook(changing, theme, from, used);
      if (!items) break;
      used.add(items.avatarClothesBodyId);
      looks.push({ id: uid(), name: series[i] ? series[i].replace(/^bp\d+-/, '').replace(/-/g, ' ') : themes[i] ? `${themes[i].name} ${i + 1}` : comboName(), items });
    }
    setBusy(false);
    if (!looks.length) {
      const sum = (fn) => parts.reduce((t, p) => t + (pools[p.key].length ? fn(...pools[p.key].map(price)) : 0), 0);
      return setNote(`Toplam bütçe tutmuyor. Açık parçalarla mümkün aralık yaklaşık ${sum(Math.min)} – ${sum(Math.max)}.`);
    }
    if (noColor) setNote('Bu renk için henüz veri yok, renk uygulanamadı.');
    if (empty.length) setNote(`Uyan parça olmadığı için boş kaldı: ${empty.map((p) => p.label).join(', ')}.`);
    const next = [...pages, { id: uid(), looks, title: surprise ? 'Sürpriz' : base ? 'Benzerleri' : f.theme || 'Karışım' }];
    save(next); setAt(next.length - 1); setSel(null);
  };

  const save = (next) => { setFuture([]); setPast((h) => [...h, pages].slice(-MAX_UNDO)); setPages(next); };
  const redo = () => { setPast((h) => [...h, pages]); setPages(future[0]); setAt(Math.max(0, future[0].length - 1)); setFuture(future.slice(1)); setSel(null); };
  const lock = (key, id) => setPins((x) => { const n = { ...x }; if (n[key] === id) delete n[key]; else if (id) n[key] = id; return n; });
  const undo = () => { setFuture((x) => [pages, ...x]); const prev = past[past.length - 1]; setPages(prev); setPast(past.slice(0, -1)); setAt(Math.max(0, prev.length - 1)); setSel(null); };
  const page = pages[Math.min(at, pages.length - 1)];
  const go = (d) => { setAt(Math.max(0, Math.min(pages.length - 1, at + d))); setSel(null); };
  const look = sel && pages.flatMap((p) => p.looks).find((l) => l.id === sel);
  const patch = (p) => save(pages.map((pg) => ({ ...pg, looks: pg.looks.map((l) => (l.id === sel ? { ...l, items: { ...l.items, ...p } } : l)) })));
  const wear = (items) => {
    if (!before) setBefore(equipped);
    setEquipped((eq) => {
      const next = { ...eq };
      for (const p of PARTS) next[p.key] = items[p.key] ?? (REQUIRED.includes(p.key) || (p === BADGE_SLOT && !(p.key in items)) ? eq[p.key] : null);
      if (items.bodyPaintSlug) { next.bodyPaintSlug = items.bodyPaintSlug; next.skinColor = items.skinColor ?? eq.skinColor; }
      return next;
    });
  };
  const gen = useRef(generate);
  gen.current = generate;
  useEffect(() => {
    const h = (e) => {
      if (e.key === 'Escape') return onClose();
      if (e.code !== 'Space' || /INPUT|TEXTAREA|BUTTON|SUMMARY/.test(e.target.tagName)) return;
      e.preventDefault(); gen.current();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  const preview = (c, size) => <ComboPreview items={c.items} equipped={c.items.bodyPaintSlug ? { ...equipped, bodyPaintSlug: c.items.bodyPaintSlug } : equipped} slugMap={slugMap} size={size} />;
  const card = (c) => (
    <article key={c.id} className={`ks-card${sel === c.id ? ' on' : ''}`} onClick={() => setSel(c.id)}>
      <span onClick={(e) => e.stopPropagation()}><Heart on={combos.isFav(takeSet(c.items))} onClick={() => combos.toggleFav(takeSet(c.items), c.name)} /></span>
      <div className="ks-fig">{preview(c, 128)}</div>
      <b>{c.name}</b>
      {priced && <small>{total(c.items)} {CUR.find(([v]) => v === f.cur)[1]}</small>}
      <div className="ks-locks" onClick={(e) => e.stopPropagation()}>
        {PARTS.filter((p) => slugMap[c.items[p.key]]).map((p) => (
          <button key={p.key} type="button" title={`${p.label} kilitle`} aria-pressed={pins[p.key] === c.items[p.key]} onClick={() => lock(p.key, c.items[p.key])}>
            <Thumb url={getThumbnailUrl(slugMap[c.items[p.key]])} fallback={<span>{p.emoji}</span>} />
          </button>
        ))}
      </div>
      <button type="button" className="ks-btn pri" onClick={(e) => { e.stopPropagation(); wear(c.items); }}>Giy</button>
    </article>
  );
  const chip = (k, label, on, click) => <button key={k} type="button" aria-pressed={on} className={`ks-chip${on ? ' on' : ''}`} onClick={click}>{label}</button>;
  const range = (a, b) => (
    <div className="ks-range">
      <input type="number" inputMode="numeric" min="0" placeholder="En az" value={f[a]} onChange={(e) => set({ [a]: e.target.value })} />
      <span>–</span>
      <input type="number" inputMode="numeric" min="0" placeholder="En çok" value={f[b]} onChange={(e) => set({ [b]: e.target.value })} />
    </div>
  );

  return (
    <div className="ks" role="dialog" aria-label="Kombin Stüdyosu">
      <header>
        <h2>Kombin Stüdyosu <small>v11</small></h2>
        {chip('m', 'Üret', tab === 'make', () => { setTab('make'); setSel(null); })}
        {chip('v', `♥ ${combos.favs.length}`, tab === 'favs', () => { setTab('favs'); setSel(null); })}
        <button type="button" className="ks-btn" onClick={onClose} aria-label="Kapat">✕</button>
      </header>

      <aside className={drawer ? 'open' : ''}>
        <button type="button" className="ks-btn ks-mobile" onClick={() => setDrawer(false)}>Tamam</button>
        <label>Tema</label>
        <input className="ks-input" list="ks-themes" placeholder="gece, ateş, korsan…" value={f.theme} onChange={(e) => set({ theme: e.target.value })} />
        <datalist id="ks-themes">{THEMES.map(([n]) => <option key={n} value={n} />)}</datalist>
        <div className="ks-chips">{THEMES.map(([n, i]) => chip(n, `${i} ${n}`, f.theme === n, () => set({ theme: f.theme === n ? '' : n })))}</div>
        {chip('strict', 'Yalnız tema parçaları', f.strict, () => set({ strict: !f.strict }))}
        <details className="ks-terms">
          <summary>İngilizce terimler {f.terms.length > 0 && `(${f.terms.length} seçili)`}</summary>
          <input className="ks-input" placeholder="Ara: wolf, angel…" value={termQ} onChange={(e) => setTermQ(e.target.value)} />
          <div className="ks-chips">{terms.filter(([w]) => w.includes(termQ.toLowerCase())).slice(0, 80).map(([w, c]) => chip(w, `${w} ${c}`, f.terms.includes(w), () => set({ terms: flip(f.terms, w) })))}</div>
        </details>
        {f.terms.length > 0 && <div className="ks-chips">{f.terms.map((w) => chip(w, `${w} ✕`, true, () => set({ terms: flip(f.terms, w) })))}</div>}
        <label>Kaynak</label>
        <div className="ks-chips">{[['', 'Tümü'], ['series', 'Uyumlu seri'], ['mine', 'Favori parçalarım'], ['trend', 'Trend']].map(([v, l]) => chip(v, l, f.source === v, () => set({ source: v })))}</div>
        <label>Cinsiyet</label>
        <div className="ks-chips">{GENDERS.map(([v, l]) => chip(v, l, f.gender === v, () => set({ gender: v })))}</div>
        <label>Nadirlik (boşsa hepsi)</label>
        <div className="ks-chips">{RAR.map(([v, l]) => chip(v, l, f.rarity.includes(v), () => set({ rarity: flip(f.rarity, v) })))}</div>
        <label>Dönem</label>
        <div className="ks-chips">{[['', 'Hepsi'], ['new', 'Yeni'], ['old', 'Klasik']].map(([v, l]) => chip(v, l, f.age === v, () => set({ age: v })))}</div>
        <label>Para birimi</label>
        <div className="ks-chips">{CUR.map(([v, l]) => chip(v, l, f.cur === v, () => set({ cur: v })))}</div>
        {priced && <><label>Parça başı fiyat</label>{range('min', 'max')}<label>Kombinin toplam fiyatı</label>{range('tmin', 'tmax')}</>}
        <label>Renk</label>
        <div className="ks-colors">{COLORS.map(([l, hex], i) => <button key={l} type="button" title={l} aria-label={l} aria-pressed={f.colors.includes(i)} style={{ background: hex }} onClick={() => set({ colors: flip(f.colors, i) })}>{f.colors.includes(i) ? '✓' : ''}</button>)}</div>
        <div className="ks-chips">{POWER.map(([l, v]) => chip(l, `${l} etki`, f.power === v, () => set({ power: v })))}{chip('h', 'Renk uyumu', f.harmony, () => set({ harmony: !f.harmony }))}{chip('s', 'Ten de karışsın', f.skin, () => set({ skin: !f.skin }))}</div>
        <label>Parçalar ve uyan item sayısı</label>
        <div className="ks-chips">{PARTS.map((p) => chip(p.key, `${p.emoji} ${p.label} ${pools[p.key].length}`, f.on.includes(p.key), () => !REQUIRED.includes(p.key) && set({ on: flip(f.on, p.key) })))}</div>
        <button type="button" className="ks-btn" onClick={() => set(DEFAULTS)}>Ayarları sıfırla</button>
        {memory.total > 0 && <small>Renk hafızası {memory.known} / {memory.total}{memory.broken ? ' (yalnız bu cihaz)' : ''}</small>}
      </aside>

      <main onTouchStart={(e) => { touch.current = e.touches[0].clientX; }} onTouchEnd={(e) => { const d = e.changedTouches[0].clientX - touch.current; if (Math.abs(d) > 70 && tab === 'make') go(d < 0 ? 1 : -1); }}>
        {tab === 'favs' ? (
          <div className="ks-grid">{combos.favs.map(card)}</div>
        ) : page ? (
          <>
            <nav>
              <button type="button" className="ks-btn" disabled={at <= 0} onClick={() => go(-1)} aria-label="Önceki sayfa">‹</button>
              <span>{page.title || 'Sayfa'} · {Math.min(at, pages.length - 1) + 1}/{pages.length}</span>
              <button type="button" className="ks-btn" disabled={at >= pages.length - 1} onClick={() => go(1)} aria-label="Sonraki sayfa">›</button>
              <button type="button" className="ks-btn" onClick={() => { save(pages.filter((x) => x !== page)); setAt(Math.max(0, at - 1)); setSel(null); }}>Sayfayı sil</button>
            </nav>
            <div className="ks-grid">{page.looks.map(card)}</div>
          </>
        ) : <p className="ks-empty">Kurallarını seç, “4 kombin üret”e bas.</p>}
        {tab === 'favs' && !combos.favs.length && <p className="ks-empty">Kalbine dokunduğun kombinler burada.</p>}
      </main>

      {look && tab === 'make' && (
        <section className="ks-edit">
          <div className="ks-edithead"><b>{look.name}</b><button type="button" className="ks-btn" onClick={() => setSel(null)} aria-label="Kapat">✕</button></div>
          <div className="ks-fig">{preview(look, 150)}</div>
          {PARTS.filter((p) => look.items[p.key] || f.on.includes(p.key)).map((p) => {
            const id = look.items[p.key];
            return (
              <div key={p.key} className="ks-row">
                {slugMap[id] ? <Thumb url={getThumbnailUrl(slugMap[id])} fallback={<span>{p.emoji}</span>} /> : <span>{p.emoji}</span>}
                <b>{p.label}</b>
                <button type="button" className="ks-btn" onClick={() => (pools[p.key].length ? patch({ [p.key]: choose(p, pools[p.key], mood(), dominant(look.items.avatarClothesBodyId)).id }) : setNote('Bu parça için uyan item yok.'))}>Değiştir</button>
                <button type="button" className={`ks-btn${pins[p.key] ? ' pri' : ''}`} disabled={!id} onClick={() => lock(p.key, pins[p.key] || id)}>📌</button>
                <button type="button" className="ks-btn" onClick={() => setPick(pick?.key === p.key ? null : { key: p.key, q: '' })}>Seç</button>
                <button type="button" className="ks-btn" disabled={!id || REQUIRED.includes(p.key)} onClick={() => patch({ [p.key]: null })} aria-label="Çıkar">✕</button>
              </div>
            );
          })}
          {pick && pools[pick.key] && (
            <>
              <input className="ks-input" autoFocus placeholder={`${PARTS.find((p) => p.key === pick.key).label} ara`} value={pick.q} onChange={(e) => setPick({ ...pick, q: e.target.value })} />
              <div className="ks-pick">{pools[pick.key].filter((x) => slugOf(x).includes(pick.q.toLowerCase())).slice(0, 60).map((x) => (
                <button key={x.id} type="button" title={slugOf(x)} onClick={() => { patch({ [pick.key]: x.id }); setPick(null); }}><Thumb url={getThumbnailUrl(slugOf(x))} fallback={<span>?</span>} /></button>
              ))}</div>
            </>
          )}
          <b>Ten önerileri</b>
          <div className="ks-skins">
            {skins.map((n) => <button key={n} type="button" onClick={() => patch({ skinColor: n, bodyPaintSlug: `skin-${n}` })}>{preview({ items: { ...look.items, skinColor: n, bodyPaintSlug: `skin-${n}` } }, 60)}</button>)}
          </div>
          <button type="button" className="ks-btn" onClick={() => setSkins(shuffled(SKIN_COLORS).slice(0, 4))}>Başka 4 ten</button>
          <div className="ks-chips">
            <button type="button" className="ks-btn pri" onClick={() => wear(look.items)}>Giy</button>
            <button type="button" className="ks-btn" onClick={() => combos.addSet(takeSet(look.items), look.name)}>Set yap</button>
            <button type="button" className="ks-btn" onClick={() => generate(look.items)}>Benzer 4 üret</button>
          </div>
        </section>
      )}

      <footer>
        {(note || combos.msg) && <p>{note || combos.msg}</p>}
        <button type="button" className="ks-btn ks-mobile" onClick={() => setDrawer(true)}>⚙ Ayarlar</button>
        <button type="button" className="ks-btn" onClick={undo} disabled={!past.length}>↶ Geri al</button>
        <button type="button" className="ks-btn" onClick={redo} disabled={!future.length}>↷ İleri al</button>
        {pages.length > 0 && <button type="button" className="ks-btn" onClick={() => { save([]); setAt(0); setSel(null); }}>Tümünü sil</button>}
        {before && <button type="button" className="ks-btn" onClick={() => { setEquipped(before); setBefore(null); }}>Eski halim</button>}
        {Object.keys(pins).length > 0 && <button type="button" className="ks-btn" onClick={() => setPins({})}>📌 {Object.keys(pins).length} bırak</button>}
        <button type="button" className="ks-btn" onClick={() => generate(null, true)} disabled={busy}>🎁 Sürpriz</button>
        <button type="button" className="ks-go" onClick={() => generate()} disabled={busy}>{busy ? 'Hazırlanıyor…' : '4 kombin üret'}</button>
      </footer>
    </div>
  );
}
