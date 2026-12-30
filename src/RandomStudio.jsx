// Kombin Stüdyosu: her parçaya ayrı etiket seçimi, canlı sahne, öneriler ve favoriler
import { useEffect, useMemo, useRef, useState } from 'react';
import AvatarRender from './AvatarRender';
import Thumb from './Thumb';
import { fetchSets } from './catalog';
import { seriesKey, slugOf } from './itemFilters';
import { SLOTS, GRAVE_SLOT, LEGS_SLOT, BADGE_SLOT, RARITY_COLOR, SKIN_COLORS, SKIN_COLOR_HEX, applySet, takeSet, randomStarter, getThumbnailUrl } from './utils';
import { useCombos, comboName } from './combos';
import { ComboPreview, Heart } from './ComboCard';
import './RandomStudio.css';
import { COLORS, colorScore, hasColor, ensureColors, loadServerColors } from './colorIndex';

// Mezar taşı kombinin parçası değil: karakterde görünmez
const PARTS = [...SLOTS, LEGS_SLOT, BADGE_SLOT];
const SKIN = { key: 'skin', emoji: '🧑', label: 'Deri' };
const REQUIRED = ['avatarClothesBodyId', 'avatarEyesId'];
const ON_BY_DEFAULT = [...REQUIRED, 'avatarHairId', 'avatarHatId', 'avatarBackId'];
const EMPTY = { gender: '', rarity: [], cost: [], source: '', age: '', series: '', q: '' };

const GENDERS = [['MALE', '👨 Erkek'], ['FEMALE', '👩 Kadın'], ['NONE', '⚪ Nötr']];
const RARITIES = [['COMMON', 'Common'], ['RARE', 'Rare'], ['EPIC', 'Epic'], ['LEGENDARY', 'Legendary']];
const COSTS = [['costInGold', '🪙 Altın'], ['costInGems', '💎 Gem'], ['costInRoses', '🌹 Gül'], ['free', 'Fiyatsız']];
const SOURCES = [['mine', '⭐ Yıldızlılarım'], ['popfav', '🔥 Çok yıldızlanan'], ['popworn', '👕 Çok giyilen'], ['sets', '🎁 Set parçası']];
const AGES = [['new', '🆕 Yeni çıkanlar'], ['old', '🏛 Klasikler']];
const PRESETS = [
  ['🧩 Uyumlu seri', 'series'], ['👑 Efsanevi şov', { rarity: ['LEGENDARY'] }], ['🌱 Sade', { rarity: ['COMMON'] }],
  ['💎 Gemli', { cost: ['costInGems'] }], ['⭐ Favorilerimden', { source: 'mine' }], ['🔥 Trend', { source: 'popfav' }], ['🆕 Yeniler', { age: 'new' }],
];
const rand = (a) => a[Math.floor(Math.random() * a.length)];
const pretty = (s) => s.replace(/^bp\d+-/, '').replace(/-/g, ' ');

function Chips({ title, list, value, onPick }) {
  const on = (v) => (Array.isArray(value) ? value.includes(v) : value === v);
  return (
    <div className="rs-group">
      <span className="rs-label">{title}</span>
      <div className="rs-chips">
        {list.map(([v, l]) => (
          <button key={v} type="button" aria-pressed={on(v)} className={`rs-chip${on(v) ? ' on' : ''}`}
            onClick={() => onPick(Array.isArray(value) ? (on(v) ? value.filter((x) => x !== v) : [...value, v]) : on(v) ? '' : v)}>{l}</button>
        ))}
      </div>
    </div>
  );
}

const draftFrom = (eq) => ({
  ...Object.fromEntries(PARTS.map((p) => [p.key, eq[p.key] || null])),
  skinColor: eq.skinColor, bodyPaintSlug: eq.bodyPaintSlug,
});

export default function RandomStudio(props) {
  return props.open ? <Studio {...props} /> : null;
}

function Studio({ onClose, equipped, setEquipped, typeGroups, slugMap, bpSlugMap = {}, user, getFavIds, stats }) {
  const combos = useCombos(user);
  const [tab, setTab] = useState('build');
  const [sel, setSel] = useState('all');
  const [draft, setDraft] = useState(() => draftFrom(equipped));
  const [name, setName] = useState(comboName);
  const [base, setBase] = useState(EMPTY);
  const [own, setOwn] = useState({});
  const [modes, setModes] = useState(() => Object.fromEntries([...PARTS.map((p) => [p.key, ON_BY_DEFAULT.includes(p.key) ? 'roll' : 'off']), ['skin', 'lock']]));
  const [paintsToo, setPaintsToo] = useState(false);
  const [limit, setLimit] = useState(48);
  const [hist, setHist] = useState(() => ({ list: [draftFrom(equipped)], at: 0 }));
  const [ideas, setIdeas] = useState([]);
  const [official, setOfficial] = useState([]);
  const [before, setBefore] = useState(null);
  const [note, setNote] = useState('');
  const [spin, setSpin] = useState(0);
  const [colors, setColors] = useState({}); // renk sırası → ağırlık 1..3
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(false);
  const colorOn = Object.keys(colors).length > 0;

  useEffect(() => { fetchSets().then((s) => setOfficial(s || [])).catch(() => {}); }, []);
  useEffect(() => {
    const h = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  const byId = useMemo(() => new Map(Object.values(typeGroups).flat().map((x) => [x.id, x])), [typeGroups]);
  const setIds = useMemo(() => new Set(official.flatMap((s) => [s.neutral, s.male, s.female].flatMap((i) => Object.values(i || {})))), [official]);
  // "Yeni" = sıralaması en yüksek %15'lik dilim
  const newLine = useMemo(() => {
    const o = [...byId.values()].map((x) => x.order).sort((a, b) => b - a);
    return o[Math.floor(o.length * 0.15)] ?? 0;
  }, [byId]);
  const seriesList = useMemo(() => {
    const map = new Map();
    for (const p of PARTS) for (const x of typeGroups[p.type] || []) {
      const k = seriesKey(x);
      if (k) map.set(k, (map.get(k) || new Set()).add(p.key));
    }
    return [...map].filter(([, v]) => v.size >= 3).map(([k]) => k).sort((a, b) => pretty(a).localeCompare(pretty(b)));
  }, [typeGroups]);

  // Parçanın kendi seçimi varsa o, yoksa genel seçim geçerli
  const filterOf = (key, b = base, o = own) => {
    const mine = o[key] || EMPTY;
    return Object.fromEntries(Object.keys(EMPTY).map((k) => [k, mine[k]?.length ? mine[k] : b[k]]));
  };

  const poolOf = (part, f) => {
    const favs = f.source === 'mine' ? new Set(getFavIds(part.type)) : null;
    const words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = (typeGroups[part.type] || []).filter((x) => {
      if (f.gender === 'NONE' && x.gender) return false;
      if ((f.gender === 'MALE' || f.gender === 'FEMALE') && x.gender && x.gender !== f.gender) return false;
      if (f.rarity.length && !f.rarity.includes(x.rarity)) return false;
      if (f.cost.length && !f.cost.some((c) => (c === 'free' ? !(x.costInGold > 0 || x.costInGems > 0 || x.costInRoses > 0) : x[c] > 0))) return false;
      if (favs && !favs.has(x.id)) return false;
      if (f.source === 'popfav' && !stats?.fav?.get(x.id)) return false;
      if (f.source === 'popworn' && !stats?.worn?.get(x.id)) return false;
      if (f.source === 'sets' && !setIds.has(x.id)) return false;
      if (f.age === 'new' && x.order < newLine) return false;
      if (f.age === 'old' && x.order >= newLine) return false;
      if (f.series && seriesKey(x) !== f.series) return false;
      return !words.length || words.every((w) => `${slugOf(x)} ${x.id}`.toLowerCase().includes(w));
    });
    return list.sort((a, b) => b.order - a.order);
  };

  const skinPool = () => [
    ...SKIN_COLORS.map((n) => ({ skinColor: n, bodyPaintSlug: `skin-${n}` })),
    ...(paintsToo ? Object.values(bpSlugMap).filter((s) => !/^skin-\d+$/.test(s)).map((s) => ({ bodyPaintSlug: s })) : []),
  ];

  // Renk seçiliyse: uyum ne kadar yüksekse seçilme şansı o kadar yüksek
  const pick = (pool) => {
    if (!colorOn) return rand(pool);
    const scored = pool.map((x) => [x, colorScore(x.id, colors)]);
    const best = Math.max(0, ...scored.map(([, s]) => s));
    const good = scored.filter(([, s]) => s > 0 && s >= best * 0.4).map(([x, s]) => [x, s ** 3]);
    if (!good.length) return rand(pool);
    let r = Math.random() * good.reduce((t, [, w]) => t + w, 0);
    return (good.find(([, w]) => (r -= w) <= 0) || good[good.length - 1])[0];
  };

  // Renk için her parçadan örnek alıp görsellerini inceler (sonuçlar saklanır)
  const prepare = async (keys, b = base, o = own) => {
    if (!colorOn) return true;
    setBusy(true);
    await loadServerColors();
    const sample = [];
    for (const p of PARTS) {
      if (!keys.includes(p.key)) continue;
      const unknown = poolOf(p, filterOf(p.key, b, o)).filter((x) => !hasColor(x.id));
      for (let i = 0; i < 48 && unknown.length; i++) sample.push(unknown.splice(Math.floor(Math.random() * unknown.length), 1)[0]);
    }
    const ok = await ensureColors(sample);
    setBusy(false);
    if (!ok) setNote('Renkler okunamadı: görsel sunucusu izin vermiyor. Admin’den renk dosyası yüklenmeli.');
    return ok;
  };

  // Seçilen parçaları yeniden çevirir; uyan yoksa zorunlu parça kalır, diğerleri boşalır
  const rolled = (from, keys, b = base, o = own) => {
    const next = { ...from };
    let hit = 0;
    for (const part of PARTS) {
      if (!keys.includes(part.key)) continue;
      const pool = poolOf(part, filterOf(part.key, b, o));
      if (pool.length) { next[part.key] = pick(pool).id; hit++; }
      else if (!REQUIRED.includes(part.key)) next[part.key] = null;
    }
    if (keys.includes('skin')) { Object.assign(next, rand(skinPool())); hit++; }
    return { next, hit };
  };

  // 'off' parçalar boşaltılır (kıyafet ve göz hariç)
  const cleared = (from, m = modes) => {
    const next = { ...from };
    for (const p of PARTS) if (m[p.key] === 'off' && !REQUIRED.includes(p.key)) next[p.key] = null;
    return next;
  };
  const rollKeys = Object.keys(modes).filter((k) => modes[k] === 'roll');

  const commit = (next) => {
    setDraft(next);
    setHist((h) => { const list = [...h.list.slice(0, h.at + 1), next].slice(-30); return { list, at: list.length - 1 }; });
  };
  const step = (d) => { const at = hist.at + d; setHist({ ...hist, at }); setDraft(hist.list[at]); };

  const shuffle = async (b = base, o = own) => {
    if (busy) return;
    if (!rollKeys.length) return setNote('En az bir parçayı “Karışsın” yap.');
    setNote('');
    const ok = await prepare(rollKeys, b, o);
    const { next, hit } = rolled(cleared(draft), rollKeys, b, o);
    if (!hit) return setNote('Bu seçimlere uyan parça yok; birkaç etiketi kaldır.');
    if (ok) setNote('');
    setSpin((n) => n + 1); setName(comboName()); commit(next);
  };

  const rollOne = async (key) => {
    if (busy) return;
    setNote('');
    await prepare([key]);
    const { next, hit } = rolled(draft, [key]);
    if (!hit) return setNote('Bu parça için seçimlere uyan item yok.');
    setSpin((n) => n + 1); commit(next);
  };

  // Benzerini üret: yalnızca 1-2 parçayı değiştirir
  const mutate = async () => {
    const keys = [...rollKeys].sort(() => Math.random() - 0.5).slice(0, 1 + Math.floor(Math.random() * 2));
    if (busy || !keys.length) return;
    await prepare(keys);
    const { next, hit } = rolled(draft, keys);
    if (hit) { setSpin((n) => n + 1); commit(next); }
  };

  const preset = (p) => {
    let b = { ...EMPTY, gender: base.gender };
    if (p === 'series') {
      if (!seriesList.length) return setNote('Seri bulunamadı.');
      b.series = rand(seriesList);
    } else b = { ...b, ...p };
    setBase(b); setOwn({}); shuffle(b, {});
    if (p === 'series') setName(pretty(b.series));
  };

  const makeIdeas = async () => {
    if (!rollKeys.length) return setNote('En az bir parçayı “Karışsın” yap.');
    setNote('');
    await prepare(rollKeys);
    setIdeas(Array.from({ length: 8 }, () => ({ items: rolled(cleared(draft), rollKeys).next, name: comboName(), id: Math.random() })));
  };

  const wearOn = (eq, look) => {
    const next = { ...eq };
    for (const p of PARTS) next[p.key] = look[p.key] ?? (REQUIRED.includes(p.key) || (p === BADGE_SLOT && !(p.key in look)) ? eq[p.key] : null);
    if (look.bodyPaintSlug) { next.bodyPaintSlug = look.bodyPaintSlug; next.skinColor = look.skinColor ?? eq.skinColor; }
    return next;
  };
  const wear = (look) => { if (!before) setBefore(equipped); setEquipped((p) => wearOn(p, look)); };
  const load = (look, label) => { setName(label); commit(draftFrom(wearOn(equipped, look))); setTab('build'); };
  const setMode = (key, mode) => {
    setModes((m) => ({ ...m, [key]: mode }));
    if (mode === 'off' && !REQUIRED.includes(key) && draft[key]) commit({ ...draft, [key]: null });
  };

  // Otomatik mod: kombinler kendiliğinden akar, beğenince durdur
  const shuffleRef = useRef(shuffle);
  shuffleRef.current = shuffle;
  useEffect(() => {
    if (!auto || tab !== 'build') return;
    const t = setInterval(() => shuffleRef.current(), 1600);
    return () => clearInterval(t);
  }, [auto, tab]);

  const cycleColor = (i) => {
    setNote('');
    setColors((c) => {
      const next = { ...c, [i]: (c[i] || 0) + 1 };
      if (next[i] > 3) delete next[i];
      return next;
    });
  };

  const part = PARTS.find((p) => p.key === sel);
  const f = sel === 'all' ? base : own[sel] || EMPTY;
  const change = (k, v) => {
    setLimit(48); setNote('');
    if (sel === 'all') setBase((b) => ({ ...b, [k]: v }));
    else setOwn((o) => ({ ...o, [sel]: { ...(o[sel] || EMPTY), [k]: v } }));
  };
  const touched = (key) => Object.values(own[key] || {}).some((v) => v.length);
  const pool = part ? poolOf(part, filterOf(part.key)) : [];
  if (colorOn) pool.sort((a, b) => colorScore(b.id, colors) - colorScore(a.id, colors));
  const items = takeSet(draft);

  return (
    <div className="rs-back">
      <div className="rs-sheet" role="dialog" aria-label="Kombin Stüdyosu">
        <div className="rs-head">
          {[['build', '🛠 Atölye'], ['ideas', '💡 Öneriler'], ['favs', `❤️ ${combos.favs.length}`]].map(([v, l]) => (
            <button key={v} type="button" className={`rs-tab${tab === v ? ' on' : ''}`} onClick={() => setTab(v)}>{l}</button>
          ))}
          <button type="button" className="rs-close" onClick={onClose} aria-label="Kapat">✕</button>
          <small className="rs-ver">v6</small>
        </div>

        {tab === 'build' && (
          <div className="rs-main">
            <div className="rs-side">
              <div className="rs-stage">
                <Heart on={combos.isFav(items)} onClick={() => combos.toggleFav(items, name)} />
                <div key={spin} className="rs-pop">
                  <AvatarRender equippedItems={{ ...draft, gravestoneId: null }} slugMap={slugMap} size={150} />
                </div>
                <input className="rs-title" value={name} maxLength={24} onChange={(e) => setName(e.target.value)} aria-label="Kombin adı" />
              </div>
              <div className="rs-parts">
                <button type="button" className={`rs-tile${sel === 'all' ? ' sel' : ''}`} onClick={() => setSel('all')}>
                  <span>🌐</span><small>Genel</small>
                </button>
                {[SKIN, ...PARTS].map((p) => {
                  const slug = slugMap[draft[p.key]];
                  return (
                    <button key={p.key} type="button" className={`rs-tile ${modes[p.key]}${sel === p.key ? ' sel' : ''}`} onClick={() => { setSel(p.key); setLimit(48); setNote(''); }}>
                      {p.key === 'skin'
                        ? <i style={{ background: SKIN_COLOR_HEX[draft.skinColor] || '#F5C28A' }} />
                        : slug ? <Thumb url={getThumbnailUrl(slug)} fallback={<span>{p.emoji}</span>} /> : <span>{p.emoji}</span>}
                      <small>{p.label}</small>
                      <b>{modes[p.key] === 'roll' ? '🎲' : modes[p.key] === 'lock' ? '🔒' : ''}{touched(p.key) ? '•' : ''}</b>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="rs-panel">
              {sel === 'all' && (
                <>
                  <span className="rs-label">Hazır tarifler</span>
                  <div className="rs-chips">
                    {PRESETS.map(([l, p]) => <button key={l} type="button" className="rs-chip" onClick={() => preset(p)}>{l}</button>)}
                  </div>
                  <p className="rs-hint">Aşağıdaki etiketler tüm parçalara uygulanır. Soldan bir parça seçersen ona özel ayar yaparsın.</p>
                </>
              )}
              {sel !== 'skin' && (
                <div className="rs-group">
                  <span className="rs-label">🎨 Renk ağırlığı {sel !== 'all' && '(tüm parçalar)'}</span>
                  <div className="rs-colors">
                    {COLORS.map(([label, hex], i) => (
                      <button key={label} type="button" className={colors[i] ? 'on' : ''} title={label} aria-label={`${label} ağırlığı ${colors[i] || 0}`} onClick={() => cycleColor(i)}>
                        <i style={{ background: hex }} />
                        <small>{colors[i] ? '●'.repeat(colors[i]) : label}</small>
                      </button>
                    ))}
                  </div>
                  <p className="rs-hint">Renge her dokunuşta ağırlık artar (●→●●●), dördüncüde kapanır.
                    {colorOn && <button type="button" className="rs-link" onClick={() => setColors({})}>Renkleri temizle</button>}</p>
                </div>
              )}
              {sel !== 'all' && (
                <div className="rs-row">
                  <Chips title={`${(part || SKIN).emoji} ${(part || SKIN).label}`} value={modes[sel]} onPick={(v) => v && setMode(sel, v)}
                    list={[['roll', '🎲 Karışsın'], ['lock', '🔒 Sabit'], ...(part && !REQUIRED.includes(sel) ? [['off', '🚫 Boş']] : [])]} />
                  <button type="button" className="rs-btn main" onClick={() => rollOne(sel)}>Sadece bunu çevir</button>
                </div>
              )}

              {sel === 'skin' && (
                <>
                  <div className="rs-skins">
                    {SKIN_COLORS.map((n) => (
                      <button key={n} type="button" aria-label={`Deri ${n}`} className={draft.bodyPaintSlug === `skin-${n}` ? 'on' : ''} style={{ background: SKIN_COLOR_HEX[n] }}
                        onClick={() => commit({ ...draft, skinColor: n, bodyPaintSlug: `skin-${n}` })} />
                    ))}
                  </div>
                  <label className="rs-check"><input type="checkbox" checked={paintsToo} onChange={(e) => setPaintsToo(e.target.checked)} /> Karıştırırken boyalı derileri de kat</label>
                </>
              )}

              {sel !== 'skin' && (
                <>
                  <Chips title="Cinsiyet" list={GENDERS} value={f.gender} onPick={(v) => change('gender', v)} />
                  <Chips title="Nadirlik" list={RARITIES} value={f.rarity} onPick={(v) => change('rarity', v)} />
                  <Chips title="Fiyat" list={COSTS} value={f.cost} onPick={(v) => change('cost', v)} />
                  <Chips title="Kaynak" list={SOURCES} value={f.source} onPick={(v) => change('source', v)} />
                  <Chips title="Dönem" list={AGES} value={f.age} onPick={(v) => change('age', v)} />
                  <div className="rs-row">
                    <select className="rs-input" value={f.series} onChange={(e) => change('series', e.target.value)} aria-label="Seri">
                      <option value="">🧩 {sel === 'all' ? 'Her seri' : 'Genel seri ayarı'}</option>
                      {seriesList.map((k) => <option key={k} value={k}>{pretty(k)}</option>)}
                    </select>
                    <input className="rs-input" value={f.q} onChange={(e) => change('q', e.target.value)} placeholder="🔍 İsim veya ID" />
                    <button type="button" className="rs-btn" onClick={() => { if (sel === 'all') { setBase(EMPTY); setOwn({}); } else setOwn((o) => ({ ...o, [sel]: EMPTY })); }}>Etiketleri temizle</button>
                  </div>
                </>
              )}

              {part && (
                <>
                  <span className="rs-label">{pool.length.toLocaleString()} parça uyuyor · dokunup elle seç</span>
                  <div className="rs-items">
                    {pool.slice(0, limit).map((x) => (
                      <button key={x.id} type="button" title={slugOf(x)} className={draft[sel] === x.id ? 'on' : ''} style={{ borderColor: `${RARITY_COLOR[x.rarity]}88` }}
                        onClick={() => { commit({ ...draft, [sel]: x.id }); if (modes[sel] === 'off') setModes((m) => ({ ...m, [sel]: 'lock' })); }}>
                        <Thumb url={getThumbnailUrl(slugOf(x))} fallback={<span>{slugOf(x)}</span>} />
                      </button>
                    ))}
                  </div>
                  {pool.length > limit && <button type="button" className="rs-btn" onClick={() => setLimit(limit + 96)}>Daha fazla göster</button>}
                </>
              )}
            </div>
          </div>
        )}

        {tab !== 'build' && (
          <div className="rs-body">
            {tab === 'ideas' && <button type="button" className="rs-roll" onClick={makeIdeas}>💡 {ideas.length ? 'Yeni 8 öneri' : '8 öneri üret'}</button>}
            <div className="rs-grid">
              {(tab === 'ideas' ? ideas : combos.favs).map((c, i) => (
                <div key={c.id} className="rs-card" style={{ animationDelay: `${Math.min(i, 8) * 60}ms` }}>
                  <Heart on={combos.isFav(takeSet(c.items))} onClick={() => combos.toggleFav(takeSet(c.items), c.name)} />
                  <ComboPreview items={c.items} equipped={c.items.bodyPaintSlug ? { ...equipped, bodyPaintSlug: c.items.bodyPaintSlug } : equipped} slugMap={slugMap} size={96} />
                  <p className="rs-name">{c.name}</p>
                  <div className="rs-actions">
                    <button type="button" className="rs-btn main" onClick={() => wear(c.items)}>Giy</button>
                    <button type="button" className="rs-btn" title="Atölyede düzenle" onClick={() => load(c.items, c.name)}>🛠</button>
                    <button type="button" className="rs-btn" title="Setlerim’e kaydet" onClick={() => combos.addSet(takeSet(c.items), c.name)}>💾</button>
                  </div>
                </div>
              ))}
            </div>
            {tab === 'favs' && !combos.favs.length && <p className="rs-empty">Beğendiğin kombinlerde 🤍 simgesine dokun, burada birikir.</p>}
          </div>
        )}

        <div className="rs-foot">
          {note && <p className="rs-msg warn">{note}</p>}
          {combos.msg && <p className="rs-msg">{combos.msg}</p>}
          <div className="rs-row">
            {before && <button type="button" className="rs-btn" onClick={() => { setEquipped(before); setBefore(null); }}>↩ Eski halim</button>}
            {tab === 'build' && (
              <>
                <button type="button" className="rs-btn" disabled={hist.at <= 0} onClick={() => step(-1)} aria-label="Geri">◀</button>
                <button type="button" className="rs-btn" disabled={hist.at >= hist.list.length - 1} onClick={() => step(1)} aria-label="İleri">▶</button>
                <button type="button" className="rs-btn" title="Başlangıç görünümü" onClick={() => commit(draftFrom(randomStarter()))}>♻️</button>
                <button type="button" className="rs-btn" onClick={() => combos.addSet(items, name)}>💾 Set</button>
                <button type="button" className="rs-btn wear" onClick={() => wear(draft)}>✅ Giydir</button>
                <button type="button" className="rs-btn" onClick={mutate} disabled={busy} title="Yalnızca 1-2 parçayı değiştir">🧬 Benzeri</button>
                <button type="button" className={`rs-btn${auto ? ' wear' : ''}`} onClick={() => setAuto(!auto)}>{auto ? '⏸ Durdur' : '▶ Otomatik'}</button>
                <button type="button" className="rs-roll" onClick={() => shuffle()} disabled={busy}>{busy ? '🎨 Renkler inceleniyor…' : '🎲 Karıştır'}</button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
