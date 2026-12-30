// Kombin Stüdyosu: 4’lü sayfalar halinde rastgele kombin üretimi (v9)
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

function Studio({ onClose, equipped, setEquipped, typeGroups, slugMap, user, getFavIds, stats }) {
  const combos = useCombos(user);
  const pageKey = `ww_studio_pages_${user?.uid || 'guest'}`;
  const prefKey = 'ww_studio_prefs';
  const [tab, setTab] = useState('make');
  const [prefs, setPrefs] = useState(() => ({ style: 'all', gender: '', colors: [], power: 0.75, theme: '', skin: false, harmony: true, on: DEFAULT_ON, ...stored(prefKey, {}) }));
  const [pages, setPages] = useState(() => stored(pageKey, []));
  const [past, setPast] = useState([]);
  const [future, setFuture] = useState([]);
  const [sel, setSel] = useState(null); // { page, card }
  const [pins, setPins] = useState({}); // slot → item id: yeni üretimlerde sabit kalır
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [armed, setArmed] = useState(false);
  const [before, setBefore] = useState(null);
  const track = useRef(null);

  useEffect(() => { try { localStorage.setItem(pageKey, JSON.stringify(pages)); } catch { setNote('Tarayıcı deposu dolu; birkaç sayfa sil.'); } }, [pages, pageKey]);
  useEffect(() => { try { localStorage.setItem(prefKey, JSON.stringify(prefs)); } catch { /* önemli değil */ } }, [prefs]);
  useEffect(() => {
    const h = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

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

  const set = (patch) => { setNote(''); setPrefs((p) => ({ ...p, ...patch })); };
  const flip = (list, v) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const [ideas, setIdeas] = useState(() => shuffled(THEMES).slice(0, 8));

  const change = (next) => { setPast((h) => [...h, pages].slice(-MAX_UNDO)); setFuture([]); setPages(next); setArmed(false); };
  const undo = () => { if (!past.length) return; setFuture((f) => [pages, ...f]); setPages(past[past.length - 1]); setPast(past.slice(0, -1)); setSel(null); };
  const redo = () => { if (!future.length) return; setPast((h) => [...h, pages]); setPages(future[0]); setFuture(future.slice(1)); setSel(null); };

  const seriesList = useMemo(() => {
    const map = new Map();
    for (const p of PARTS) for (const x of typeGroups[p.type] || []) {
      const k = seriesKey(x);
      if (k) map.set(k, (map.get(k) || new Set()).add(p.key));
    }
    return [...map].filter(([, v]) => v.size >= 3 && v.has('avatarClothesBodyId')).map(([k]) => k);
  }, [typeGroups]);

  const newLine = useMemo(() => {
    const o = Object.values(typeGroups).flat().map((x) => x.order).sort((a, b) => b - a);
    return o[Math.floor(o.length * 0.15)] ?? 0;
  }, [typeGroups]);

  // Cinsiyet her zaman uygulanır; stil uymazsa zorunlu parçalar cinsiyet havuzuna döner
  const poolOf = (part, series) => {
    const base = (typeGroups[part.type] || []).filter((x) => !prefs.gender || !x.gender || x.gender === prefs.gender);
    const favs = prefs.style === 'mine' ? new Set(getFavIds(part.type)) : null;
    const test = {
      series: (x) => seriesKey(x) === series,
      legend: (x) => x.rarity === 'LEGENDARY',
      plain: (x) => x.rarity === 'COMMON',
      gem: (x) => x.costInGems > 0,
      mine: (x) => favs.has(x.id),
      trend: (x) => stats?.fav?.get(x.id),
      new: (x) => x.order >= newLine,
    }[prefs.style];
    const list = test ? base.filter(test) : base;
    return list.length || !REQUIRED.includes(part.key) ? list : base;
  };

  const colorsFor = (theme) => (prefs.colors.length ? prefs.colors : theme?.colors || []);

  // Tema ve renk ağırlıktır, kesin kural değil
  const choose = (part, pool, theme, tone) => {
    if (theme) {
      const themed = pool.filter((x) => hits(x, theme));
      if (themed.length && Math.random() < 0.85) pool = themed;
    }
    let colors = colorsFor(theme);
    if (!colors.length && prefs.harmony && tone != null) colors = [tone];
    if (!colors.length || NO_COLOR.includes(part.type) || Math.random() > prefs.power) return rand(pool);
    const w = Object.fromEntries(colors.map((i) => [i, 3]));
    const good = pool.map((x) => [x, colorScore(x.id, w) ** 2]).filter(([, v]) => v > 0.02);
    if (!good.length) return rand(pool);
    let r = Math.random() * good.reduce((t, [, v]) => t + v, 0);
    return (good.find(([, v]) => (r -= v) <= 0) || good[good.length - 1])[0];
  };

  // Her parçadan küçük bir örnek; bekleme kısa, gerisi arka planda
  const prepare = async (parts, themes) => {
    if (!prefs.harmony && !themes.some((t) => colorsFor(t).length)) return true;
    await Promise.race([loadServerColors(), new Promise((r) => setTimeout(r, 800))]);
    const per = [];
    for (const p of parts) {
      if (NO_COLOR.includes(p.type)) continue;
      const pool = poolOf(p, null);
      const themed = themes.flatMap((t) => (t ? shuffled(pool.filter((x) => hits(x, t))).slice(0, 12) : []));
      per.push([...themed, ...shuffled(pool).slice(0, 20)].filter((x) => !hasColor(x.id)));
    }
    const sample = [];
    for (let i = 0; per.some((l) => i < l.length); i++) for (const l of per) if (l[i]) sample.push(l[i]);
    return ensureColors(sample);
  };

  const skin = () => { const n = rand(SKIN_COLORS); return { skinColor: n, bodyPaintSlug: `skin-${n}` }; };

  const roll = (parts, series, from = {}, theme = null) => {
    const items = { ...from };
    // önce kıyafet seçilir, diğerleri onun tonunu izler
    for (const p of [...parts].sort((a, b) => (b.type === 'SHIRT') - (a.type === 'SHIRT'))) {
      if (pins[p.key]) { items[p.key] = pins[p.key]; continue; }
      const pool = poolOf(p, series);
      items[p.key] = pool.length ? choose(p, pool, theme, dominant(items.avatarClothesBodyId)).id : null;
    }
    return items;
  };

  // base verilirse: o kombinden 1-2 parçası farklı 4 benzer
  const generate = async (base, surprise) => {
    if (busy) return;
    const parts = PARTS.filter((p) => prefs.on.includes(p.key) || pins[p.key]);
    const series = prefs.style === 'series' && !base ? Array.from({ length: 4 }, () => rand(seriesList)) : [null, null, null, null];
    if (prefs.style === 'series' && !base && !seriesList.length) return setNote('Uygun seri bulunamadı.');
    setBusy(true); setNote('');
    // Sürpriz: her kart ayrı tema
    const typed = themeOf(prefs.theme);
    const themes = surprise ? shuffled(THEMES).slice(0, 4).map(([n]) => themeOf(n)) : [typed, typed, typed, typed];
    if (typed && !surprise && !parts.some((p) => poolOf(p, null).some((x) => hits(x, typed)))) setNote(`“${typed.name}” adlı parça yok, ${prefs.colors.length ? 'yalnızca renge' : 'rastgele'} göre üretildi.`);
    const ok = await prepare(parts, surprise ? themes : [typed]);
    const free = parts.filter((p) => !pins[p.key]);
    const looks = series.map((s, i) => {
      const changed = base ? [...free].sort(() => Math.random() - 0.5).slice(0, 2) : parts;
      // benzer üretiminde seri stili uygulanmaz
      const items = roll(changed, s ?? (base ? seriesKey({ imageUrl: slugMap[base.avatarClothesBodyId] || '' }) : null), base || { skinColor: equipped.skinColor, bodyPaintSlug: equipped.bodyPaintSlug, ...(prefs.skin ? skin() : {}) }, themes[i]);
      return { id: uid(), name: s ? pretty(s) : themes[i] ? `${themes[i].name} ${i + 1}` : comboName(), items };
    });
    change([...pages, { id: uid(), looks, title: surprise ? 'Sürpriz' : base ? 'Benzerleri' : typed?.name || STYLES.find(([v]) => v === prefs.style)[1] }]);
    setSel(null); setBusy(false);
    if (!ok) setNote('Renkler okunamadı, renksiz üretildi. İnternet bağlantını kontrol edip tekrar dene.');
    setTimeout(() => { const t = track.current; t?.scrollTo({ left: t.scrollWidth, behavior: 'smooth' }); t?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, 60);
  };

  const patchLook = (patch) => change(pages.map((pg) => ({ ...pg, looks: pg.looks.map((l) => (l.id === sel ? { ...l, items: { ...l.items, ...patch } } : l)) })));
  const look = pages.flatMap((p) => p.looks).find((l) => l.id === sel);

  const wear = (items) => {
    if (!before) setBefore(equipped);
    setEquipped((eq) => {
      const next = { ...eq };
      for (const p of PARTS) next[p.key] = items[p.key] ?? (REQUIRED.includes(p.key) || (p === BADGE_SLOT && !(p.key in items)) ? eq[p.key] : null);
      if (items.bodyPaintSlug) { next.bodyPaintSlug = items.bodyPaintSlug; next.skinColor = items.skinColor ?? eq.skinColor; }
      return next;
    });
  };

  const match = (items) => {
    if (!prefs.colors.length) return null;
    const w = Object.fromEntries(prefs.colors.map((i) => [i, 3]));
    const ids = PARTS.filter((p) => !NO_COLOR.includes(p.type)).map((p) => items[p.key]).filter((id) => id && hasColor(id));
    return ids.length ? Math.round((ids.filter((id) => colorScore(id, w) >= 0.15).length / ids.length) * 100) : null;
  };

  const gen = useRef(generate);
  gen.current = generate;
  useEffect(() => {
    const h = (e) => {
      if (e.code !== 'Space' || tab !== 'make' || /INPUT|TEXTAREA|SELECT|BUTTON|SUMMARY/.test(e.target.tagName)) return;
      e.preventDefault(); gen.current();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [tab]);

  const card = (c, selectable) => (
    <div key={c.id} className={`rs-card${sel === c.id ? ' worn' : ''}`} onClick={() => selectable && setSel(sel === c.id ? null : c.id)}>
      <span onClick={(e) => e.stopPropagation()}><Heart on={combos.isFav(takeSet(c.items))} onClick={() => combos.toggleFav(takeSet(c.items), c.name)} /></span>
      <ComboPreview items={c.items} equipped={c.items.bodyPaintSlug ? { ...equipped, bodyPaintSlug: c.items.bodyPaintSlug } : equipped} slugMap={slugMap} size={104} />
      <p className="rs-name">{c.name}</p>
      {match(c.items) != null && <small className="rs-match">Renk uyumu %{match(c.items)}</small>}
      <div className="rs-actions" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="rs-btn main" onClick={() => wear(c.items)}>Giy</button>
        <button type="button" className="rs-btn" onClick={() => combos.addSet(takeSet(c.items), c.name)}>Set yap</button>
      </div>
    </div>
  );

  const chip = (key, label, on, onClick) => <button key={key} type="button" aria-pressed={on} className={`rs-chip${on ? ' on' : ''}`} onClick={onClick}>{label}</button>;

  return (
    <div className="rs-back">
      <div className="rs-sheet" role="dialog" aria-label="Kombin Stüdyosu">
        <div className="rs-head">
          {[['make', 'Üret'], ['favs', `Favoriler (${combos.favs.length})`]].map(([v, l]) => (
            <button key={v} type="button" className={`rs-tab${tab === v ? ' on' : ''}`} onClick={() => { setTab(v); setSel(null); }}>{l}</button>
          ))}
          <button type="button" className="rs-close" onClick={onClose} aria-label="Kapat">✕</button>
          <small className="rs-ver">v9</small>
        </div>

        <div className="rs-body">
          {tab === 'favs' ? (
            <>
              <div className="rs-grid">{combos.favs.map((c) => card(c, false))}</div>
              {!combos.favs.length && <p className="rs-empty">Bir kombinin kalbine dokun, burada saklansın.</p>}
            </>
          ) : (
            <div className="rs-cols">
              <div className="rs-controls">
              <form className="rs-theme" onSubmit={(e) => { e.preventDefault(); generate(); }}>
                <input value={prefs.theme} maxLength={30} list="rs-themes" placeholder="Tema yaz: gece, ateş, korsan…" aria-label="Tema" onChange={(e) => set({ theme: e.target.value })} />
                {prefs.theme && <button type="button" className="rs-btn" onClick={() => set({ theme: '' })} aria-label="Temayı temizle">✕</button>}
                <datalist id="rs-themes">{THEMES.map(([n]) => <option key={n} value={n} />)}</datalist>
              </form>
              <div className="rs-chips rs-wrap">
                {ideas.map(([n, icon]) => chip(n, `${icon} ${n}`, prefs.theme === n, () => set({ theme: prefs.theme === n ? '' : n })))}
                <button type="button" className="rs-link" onClick={() => setIdeas(shuffled(THEMES).slice(0, 8))}>Başka fikirler</button>
              </div>
              <span className="rs-label">Stil</span>
              <div className="rs-chips rs-wrap">{STYLES.map(([v, l]) => chip(v, l, prefs.style === v, () => set({ style: v })))}</div>
              <div className="rs-chips rs-wrap">
                {GENDERS.map(([v, l]) => chip(v || 'g', l, prefs.gender === v, () => set({ gender: v })))}
                {chip('skin', 'Ten de karışsın', prefs.skin, () => set({ skin: !prefs.skin }))}
              </div>
              <div className="rs-colors">
                {COLORS.map(([label, hex], i) => (
                  <button key={label} type="button" className={prefs.colors.includes(i) ? 'on' : ''} aria-pressed={prefs.colors.includes(i)} title={label} onClick={() => set({ colors: flip(prefs.colors, i) })}>
                    <i style={{ background: hex }} /><small>{label}</small>
                  </button>
                ))}
              </div>
              {(prefs.colors.length > 0 || prefs.theme) && (
                <div className="rs-chips">
                  <span className="rs-label">Renk etkisi</span>
                  {POWER.map(([l, v]) => chip(l, l, prefs.power === v, () => set({ power: v })))}
                  {prefs.colors.length > 0 && <button type="button" className="rs-link" onClick={() => set({ colors: [] })}>Temizle</button>}
                </div>
              )}
              <div className="rs-chips rs-wrap">{chip('harm', '✨ Parçalar renkçe uyumlu olsun', prefs.harmony, () => set({ harmony: !prefs.harmony }))}</div>
              {memory.total > 0 && (
                <div className="rs-memory">
                  <small>Renk hafızası: {memory.known.toLocaleString('tr')} / {memory.total.toLocaleString('tr')}{memory.broken ? ' (şimdilik yalnız bu cihazda)' : ''}</small>
                  <progress value={memory.known} max={memory.total} />
                </div>
              )}
              <details className="rs-more">
                <summary>Parçalar ({prefs.on.length} açık)</summary>
                <div className="rs-chips rs-wrap">{PARTS.map((p) => chip(p.key, `${p.emoji} ${p.label}`, prefs.on.includes(p.key), () => !REQUIRED.includes(p.key) && set({ on: flip(prefs.on, p.key) })))}</div>
              </details>
              {Object.keys(pins).length > 0 && <button type="button" className="rs-link" onClick={() => setPins({})}>{Object.keys(pins).length} parça sabit, hepsini bırak</button>}

              </div>
              <div className="rs-results">
              {!pages.length && <p className="rs-empty">Seçimini yap ve ilk 4 kombinini üret.</p>}
              <div className="rs-pages" ref={track}>
                {pages.map((pg, i) => (
                  <section key={pg.id} className="rs-page">
                    <div className="rs-pagehead">
                      <button type="button" className="rs-btn" disabled={!i} aria-label="Önceki sayfa" onClick={() => track.current.scrollBy({ left: -track.current.clientWidth, behavior: 'smooth' })}>‹</button>
                      <span>{pg.title || 'Sayfa'} · {i + 1}/{pages.length}</span>
                      <button type="button" className="rs-btn" disabled={i === pages.length - 1} aria-label="Sonraki sayfa" onClick={() => track.current.scrollBy({ left: track.current.clientWidth, behavior: 'smooth' })}>›</button>
                      <button type="button" className="rs-link" onClick={() => { change(pages.filter((x) => x.id !== pg.id)); setSel(null); }}>Sayfayı sil</button>
                    </div>
                    <div className="rs-four">{pg.looks.map((c) => card(c, true))}</div>
                  </section>
                ))}
              </div>

              {look && (
                <div className="rs-edit" key={look.id} ref={(el) => el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })}>
                  <span className="rs-label">{look.name}: parçaya dokunarak değiştir, kilitle veya çıkar</span>
                  {PARTS.filter((p) => look.items[p.key] || prefs.on.includes(p.key)).map((p) => {
                    const id = look.items[p.key];
                    const slug = slugMap[id];
                    return (
                      <div key={p.key} className="rs-part-row">
                        {slug ? <Thumb url={getThumbnailUrl(slug)} fallback={<span>{p.emoji}</span>} /> : <span>{p.emoji}</span>}
                        <b>{p.label}</b>
                        <button type="button" className="rs-btn" onClick={async () => { await prepare([p], [themeOf(prefs.theme)]); const pool = poolOf(p, null); if (pool.length) patchLook({ [p.key]: choose(p, pool, themeOf(prefs.theme), dominant(look.items.avatarClothesBodyId)).id }); }}>Değiştir</button>
                        <button type="button" className={`rs-btn${pins[p.key] ? ' main' : ''}`} disabled={!id} onClick={() => setPins((x) => { const n = { ...x }; if (n[p.key]) delete n[p.key]; else n[p.key] = id; return n; })}>{pins[p.key] ? 'Sabit' : 'Sabitle'}</button>
                        {!REQUIRED.includes(p.key) && <button type="button" className="rs-btn" disabled={!id} onClick={() => patchLook({ [p.key]: null })}>Çıkar</button>}
                      </div>
                    );
                  })}
                  <button type="button" className="rs-btn" onClick={() => generate(look.items)} disabled={busy}>Buna benzer 4 üret</button>
                </div>
              )}
              </div>
            </div>
          )}
        </div>

        <div className="rs-foot">
          {note && <p className="rs-msg warn">{note}</p>}
          {combos.msg && <p className="rs-msg">{combos.msg}</p>}
          <div className="rs-row">
            {before && <button type="button" className="rs-btn" onClick={() => { setEquipped(before); setBefore(null); }}>Eski halim</button>}
            {tab === 'make' && (
              <>
                <button type="button" className="rs-btn" onClick={undo} disabled={!past.length}>Geri al</button>
                <button type="button" className="rs-btn" onClick={redo} disabled={!future.length}>İleri al</button>
                {pages.length > 0 && <button type="button" className="rs-btn" onClick={() => { if (!armed) return setArmed(true); change([]); setSel(null); }}>{armed ? 'Emin misin?' : 'Tümünü sil'}</button>}
                <button type="button" className="rs-btn" onClick={() => generate(null, true)} disabled={busy}>🎁 Sürpriz</button>
                <button type="button" className="rs-roll" onClick={() => generate()} disabled={busy}>{busy ? 'Hazırlanıyor…' : '4 kombin üret'}</button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
