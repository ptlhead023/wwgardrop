// Kombin Stüdyosu: 4’lü sayfalar halinde rastgele kombin üretimi (v7)
import { useEffect, useMemo, useRef, useState } from 'react';
import AvatarRender from './AvatarRender';
import Thumb from './Thumb';
import { seriesKey, slugOf } from './itemFilters';
import { SLOTS, LEGS_SLOT, BADGE_SLOT, SKIN_COLORS, takeSet, getThumbnailUrl } from './utils';
import { useCombos, comboName } from './combos';
import { ComboPreview, Heart } from './ComboCard';
import './RandomStudio.css';
import { COLORS, colorScore, hasColor, ensureColors, loadServerColors } from './colorIndex';

const PARTS = [...SLOTS, LEGS_SLOT, BADGE_SLOT];
const REQUIRED = ['avatarClothesBodyId', 'avatarEyesId'];
const DEFAULT_ON = [...REQUIRED, 'avatarHairId', 'avatarHatId', 'avatarBackId'];
const NO_COLOR = ['EYES', 'MOUTH'];
const STYLES = [['all', 'Her şey'], ['series', 'Uyumlu seri'], ['legend', 'Efsanevi'], ['plain', 'Sade'], ['gem', 'Gemli'], ['mine', 'Favori parçalarım'], ['trend', 'Trend'], ['new', 'Yeniler']];
const GENDERS = [['', 'Hepsi'], ['MALE', 'Erkek'], ['FEMALE', 'Kadın']];
const MAX_UNDO = 100;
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
  const [prefs, setPrefs] = useState(() => ({ style: 'all', gender: '', colors: [], skin: false, on: DEFAULT_ON, ...stored(prefKey, {}) }));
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

  const set = (patch) => { setNote(''); setPrefs((p) => ({ ...p, ...patch })); };
  const flip = (list, v) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const colorWeights = Object.fromEntries(prefs.colors.map((i) => [i, 3]));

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

  // Renk seçiliyse yalnızca en iyi uyanlardan seçilir
  const choose = (part, pool) => {
    if (!prefs.colors.length || NO_COLOR.includes(part.type)) return rand(pool);
    const scored = pool.map((x) => [x, colorScore(x.id, colorWeights)]);
    const best = Math.max(0, ...scored.map(([, s]) => s));
    const good = scored.filter(([, s]) => s > 0 && s >= Math.max(0.15, best * 0.55));
    return good.length ? rand(good)[0] : rand(pool);
  };

  // Renkleri bilinmeyen parçalardan örnek alıp inceler (sonuçlar saklanır)
  const prepare = async (parts, seriesKeys) => {
    if (!prefs.colors.length) return true;
    await loadServerColors();
    const sample = [];
    for (const p of parts) {
      if (NO_COLOR.includes(p.type)) continue;
      for (const series of seriesKeys) {
        const pool = poolOf(p, series);
        const unknown = pool.filter((x) => !hasColor(x.id));
        for (let i = 0; i < 80 && unknown.length; i++) sample.push(unknown.splice(Math.floor(Math.random() * unknown.length), 1)[0]);
      }
    }
    return ensureColors(sample);
  };

  const skin = () => { const n = rand(SKIN_COLORS); return { skinColor: n, bodyPaintSlug: `skin-${n}` }; };

  const roll = (parts, series, from = {}) => {
    const items = { ...from };
    for (const p of parts) {
      if (pins[p.key]) { items[p.key] = pins[p.key]; continue; }
      const pool = poolOf(p, series);
      items[p.key] = pool.length ? choose(p, pool).id : null;
    }
    return items;
  };

  // base verilirse: o kombinden 1-2 parçası farklı 4 benzer
  const generate = async (base) => {
    if (busy) return;
    const parts = PARTS.filter((p) => prefs.on.includes(p.key) || pins[p.key]);
    const series = prefs.style === 'series' && !base ? Array.from({ length: 4 }, () => rand(seriesList)) : [null, null, null, null];
    if (prefs.style === 'series' && !base && !seriesList.length) return setNote('Uygun seri bulunamadı.');
    setBusy(true); setNote('');
    const ok = await prepare(parts, [...new Set(series)]);
    const free = parts.filter((p) => !pins[p.key]);
    const looks = series.map((s) => {
      const changed = base ? [...free].sort(() => Math.random() - 0.5).slice(0, 2) : parts;
      // benzer üretiminde seri stili uygulanmaz
      const items = roll(changed, s ?? (base ? seriesKey({ imageUrl: slugMap[base.avatarClothesBodyId] || '' }) : null), base || { skinColor: equipped.skinColor, bodyPaintSlug: equipped.bodyPaintSlug, ...(prefs.skin ? skin() : {}) });
      return { id: uid(), name: s ? pretty(s) : comboName(), items };
    });
    change([...pages, { id: uid(), looks }]);
    setSel(null); setBusy(false);
    if (!ok) setNote('Renkler okunamadı, renksiz üretildi. İnternet bağlantını kontrol edip tekrar dene.');
    setTimeout(() => track.current?.scrollTo({ left: track.current.scrollWidth, behavior: 'smooth' }), 60);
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

  const card = (c, selectable) => (
    <div key={c.id} className={`rs-card${sel === c.id ? ' worn' : ''}`} onClick={() => selectable && setSel(sel === c.id ? null : c.id)}>
      <span onClick={(e) => e.stopPropagation()}><Heart on={combos.isFav(takeSet(c.items))} onClick={() => combos.toggleFav(takeSet(c.items), c.name)} /></span>
      <ComboPreview items={c.items} equipped={c.items.bodyPaintSlug ? { ...equipped, bodyPaintSlug: c.items.bodyPaintSlug } : equipped} slugMap={slugMap} size={104} />
      <p className="rs-name">{c.name}</p>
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
          <small className="rs-ver">v7</small>
        </div>

        <div className="rs-body">
          {tab === 'favs' ? (
            <>
              <div className="rs-grid">{combos.favs.map((c) => card(c, false))}</div>
              {!combos.favs.length && <p className="rs-empty">Bir kombinin kalbine dokun, burada saklansın.</p>}
            </>
          ) : (
            <>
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
              <details className="rs-more">
                <summary>Parçalar ({prefs.on.length} açık)</summary>
                <div className="rs-chips rs-wrap">{PARTS.map((p) => chip(p.key, `${p.emoji} ${p.label}`, prefs.on.includes(p.key), () => !REQUIRED.includes(p.key) && set({ on: flip(prefs.on, p.key) })))}</div>
              </details>
              {Object.keys(pins).length > 0 && <button type="button" className="rs-link" onClick={() => setPins({})}>{Object.keys(pins).length} parça sabit, hepsini bırak</button>}

              {!pages.length && <p className="rs-empty">Seçimini yap ve ilk 4 kombinini üret.</p>}
              <div className="rs-pages" ref={track}>
                {pages.map((pg, i) => (
                  <section key={pg.id} className="rs-page">
                    <div className="rs-pagehead">
                      <span>Sayfa {i + 1} / {pages.length}</span>
                      <button type="button" className="rs-link" onClick={() => { change(pages.filter((x) => x.id !== pg.id)); setSel(null); }}>Sayfayı sil</button>
                    </div>
                    <div className="rs-four">{pg.looks.map((c) => card(c, true))}</div>
                  </section>
                ))}
              </div>

              {look && (
                <div className="rs-edit">
                  <span className="rs-label">{look.name}: parçaya dokunarak değiştir, kilitle veya çıkar</span>
                  {PARTS.filter((p) => look.items[p.key] || prefs.on.includes(p.key)).map((p) => {
                    const id = look.items[p.key];
                    const slug = slugMap[id];
                    return (
                      <div key={p.key} className="rs-part-row">
                        {slug ? <Thumb url={getThumbnailUrl(slug)} fallback={<span>{p.emoji}</span>} /> : <span>{p.emoji}</span>}
                        <b>{p.label}</b>
                        <button type="button" className="rs-btn" onClick={async () => { await prepare([p], [null]); const pool = poolOf(p, null); if (pool.length) patchLook({ [p.key]: choose(p, pool).id }); }}>Değiştir</button>
                        <button type="button" className={`rs-btn${pins[p.key] ? ' main' : ''}`} disabled={!id} onClick={() => setPins((x) => { const n = { ...x }; if (n[p.key]) delete n[p.key]; else n[p.key] = id; return n; })}>{pins[p.key] ? 'Sabit' : 'Sabitle'}</button>
                        {!REQUIRED.includes(p.key) && <button type="button" className="rs-btn" disabled={!id} onClick={() => patchLook({ [p.key]: null })}>Çıkar</button>}
                      </div>
                    );
                  })}
                  <button type="button" className="rs-btn" onClick={() => generate(look.items)} disabled={busy}>Buna benzer 4 üret</button>
                </div>
              )}
            </>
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
                <button type="button" className="rs-roll" onClick={() => generate()} disabled={busy}>{busy ? 'Renkler inceleniyor…' : '4 kombin üret'}</button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
