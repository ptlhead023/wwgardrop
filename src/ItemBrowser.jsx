import { useEffect, useMemo, useRef, useState } from 'react';
import Thumb from './Thumb';
import { DEFAULT_FILTERS, filterItems, seriesKey, slugOf } from './itemFilters';
import { RARITY_COLOR, ALL_SLOTS } from './utils';

const PAGE = 120;
const SIZES = { S: 62, M: 80, L: 108 };
// Filtreler slot değişince (ve sekme kapanınca) korunur
let savedFilters = { ...DEFAULT_FILTERS };
const readSize = () => { try { return localStorage.getItem('ww_thumb_size') || 'M'; } catch { return 'M'; } };

const chip = (on, color = '#a78bfa') => ({
  padding: '4px 9px', borderRadius: 14, fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap', cursor: 'pointer', flexShrink: 0,
  border: `1px solid ${on ? color : 'rgba(255,255,255,0.09)'}`, background: on ? `${color}26` : 'transparent', color: on ? color : '#64748b',
});
const selectStyle = { background: '#111118', color: '#cbd5e1', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 8, padding: '4px 6px', fontSize: 11, flexShrink: 0 };
const rowStyle = { display: 'flex', gap: 4, overflowX: 'auto', padding: '4px 8px', alignItems: 'center', flexShrink: 0 };

function Card({ count, item, selected, fav, menu, onPick, onMenu, onFav, onShare, onSeries }) {
  const timer = useRef(null);
  const held = useRef(false);
  const stop = () => clearTimeout(timer.current);
  const color = RARITY_COLOR[item.rarity] || '#64748b';
  const action = (fn, label, title) => fn && (
    <button type="button" title={title} onClick={(e) => { e.stopPropagation(); fn(); onMenu(null); }}
      onPointerDown={(e) => e.stopPropagation()}>{label}</button>
  );
  return (
    <div className={`ib-card${menu ? ' open' : ''}`} title={slugOf(item)}
      onClick={() => { if (held.current) { held.current = false; return; } if (menu) onMenu(null); else onPick(item); }}
      onPointerDown={(e) => {
        held.current = false;
        if (e.pointerType === 'mouse') return;
        timer.current = setTimeout(() => { held.current = true; onMenu(item.id); }, 420);
      }}
      onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
      onContextMenu={(e) => { e.preventDefault(); onMenu(item.id); }}
      style={{ borderColor: selected ? '#fff' : `${color}88`, background: selected ? 'rgba(124,58,237,0.4)' : `${color}1f` }}>
      <Thumb url={item.imageUrl} fallback={<span style={{ fontSize: 8, color: '#475569' }}>{slugOf(item).slice(0, 10)}</span>} />
      {fav && <span className="ib-fav">★</span>}
      {count > 0 && <span className="ib-count">{count}</span>}
      <div className="ib-actions">
        {action(onFav, fav ? '★' : '☆', 'Favori')}
        {action(onShare, '💬', 'Sohbette paylaş')}
        {action(onSeries, '🧩', 'Aynı serinin parçaları')}
      </div>
    </div>
  );
}

export default function ItemBrowser({ items, allItems, equipped, slotKey, onPick, onRemove, canRemove, isFav, onToggleFav, getFavIds, onShare, onSwipeLeft, stats }) {
  const [filters, setFiltersState] = useState(savedFilters);
  const [size, setSize] = useState(readSize);
  const [limit, setLimit] = useState(PAGE);
  const [menu, setMenu] = useState(null);
  const [series, setSeries] = useState(null);
  const [notice, setNotice] = useState('');
  const scroller = useRef(null);
  const touch = useRef(null);

  const set = (patch) => setFiltersState((p) => (savedFilters = { ...p, ...patch }));
  const itemType = ALL_SLOTS.find((s) => s.key === slotKey)?.type;
  const favIds = getFavIds ? getFavIds(itemType) : [];
  const favKey = favIds.join();

  const list = useMemo(() => {
    if (series) return allItems.filter((x) => seriesKey(x) === series)
      .sort((a, b) => a.type.localeCompare(b.type) || slugOf(a).localeCompare(slugOf(b)));
    return filterItems(items, filters, favKey ? favKey.split(',') : [], stats);
  }, [series, allItems, items, filters, favKey, stats]);
  const counts = filters.sort === 'POP_FAV' ? stats?.fav : filters.sort === 'POP_WORN' ? stats?.worn : null;

  useEffect(() => { setSeries(null); }, [slotKey]);
  useEffect(() => { setLimit(PAGE); setMenu(null); if (scroller.current) scroller.current.scrollTop = 0; }, [slotKey, series, filters]);

  const onScroll = (e) => {
    const el = e.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 400 && limit < list.length) setLimit((n) => n + PAGE);
  };
  const keyFor = (item) => ALL_SLOTS.find((s) => s.type === item.type)?.key;
  const fav = async (item) => {
    const ok = await onToggleFav(item.type, item.id);
    if (ok === false) { setNotice('Favori limiti dolu (marketten artırabilirsin)'); setTimeout(() => setNotice(''), 2500); }
  };
  const changed = Object.keys(DEFAULT_FILTERS).some((k) => k !== 'sort' && filters[k] !== DEFAULT_FILTERS[k]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      {series ? (
        <div style={rowStyle}>
          <button style={chip(true)} onClick={() => setSeries(null)}>← Tüm itemler</button>
          <span style={{ fontSize: 11, color: '#94a3b8', whiteSpace: 'nowrap' }}>🧩 {series} serisi · {list.length} parça</span>
        </div>
      ) : (
        <>
          <div style={rowStyle} className="ib-search-row">
            <input value={filters.search} onChange={(e) => set({ search: e.target.value })} placeholder="Ara (isim veya ID)…"
              style={{ ...selectStyle, flex: 1, minWidth: 110 }} />
            <select value={filters.cost} onChange={(e) => set({ cost: e.target.value })} style={selectStyle}>
              <option value="ALL">Her fiyat</option><option value="GOLD">🪙 Altınlı</option><option value="GEMS">💎 Gemli</option>
              <option value="ROSES">🌹 Güllü</option><option value="NONE">Fiyatsız</option>
            </select>
            <select value={filters.sort} onChange={(e) => set({ sort: e.target.value })} style={selectStyle}>
              <option value="RARITY_DESC">Nadirlik ↓</option><option value="RARITY_ASC">Nadirlik ↑</option>
              <option value="NEWEST">Yeni → eski</option><option value="OLDEST">Eski → yeni</option>
              <option value="COST_DESC">Pahalı → ucuz</option><option value="COST_ASC">Ucuz → pahalı</option>
              <option value="NAME_ASC">İsim A→Z</option>
              <option value="POP_FAV">⭐ En çok yıldızlanan</option><option value="POP_WORN">👕 En çok giyilen</option>
            </select>
          </div>
          <div style={rowStyle}>
            {onToggleFav && <button style={chip(filters.onlyFavs, '#fbbf24')} onClick={() => set({ onlyFavs: !filters.onlyFavs })}>★ {favIds.length}</button>}
            {[['ALL', 'Tümü'], ['COMMON', 'Common'], ['RARE', 'Rare'], ['EPIC', 'Epic'], ['LEGENDARY', 'Legendary']].map(([v, l]) => (
              <button key={v} style={chip(filters.rarity === v, RARITY_COLOR[v])} onClick={() => set({ rarity: v })}>{l}</button>
            ))}
            <span style={{ width: 1, height: 16, background: 'rgba(255,255,255,0.1)', flexShrink: 0 }} />
            {[['ALL', '⚥'], ['MALE', '👨'], ['FEMALE', '👩'], ['NONE', 'Nötr']].map(([v, l]) => (
              <button key={v} style={chip(filters.gender === v)} onClick={() => set({ gender: v })}>{l}</button>
            ))}
          </div>
        </>
      )}
      <div style={{ ...rowStyle, borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
        <span style={{ fontSize: 10, color: '#64748b', flex: 1 }}>{notice || `${list.length.toLocaleString()} item`}</span>
        {!series && changed && <button style={chip(false)} onClick={() => set({ ...DEFAULT_FILTERS, sort: filters.sort })}>Filtreleri temizle</button>}
        {Object.keys(SIZES).map((k) => (
          <button key={k} style={chip(size === k)} onClick={() => { setSize(k); try { localStorage.setItem('ww_thumb_size', k); } catch { /* yoksay */ } }}>{k}</button>
        ))}
        {canRemove && !series && <button style={chip(true, '#f87171')} onClick={onRemove}>✕ Çıkar</button>}
      </div>
      <div ref={scroller} onScroll={onScroll} style={{ flex: 1, overflowY: 'auto', padding: '6px 8px 12px' }}
        onTouchStart={onSwipeLeft ? (e) => { touch.current = e.touches[0]; } : undefined}
        onTouchEnd={onSwipeLeft ? (e) => {
          if (!touch.current) return;
          const dx = e.changedTouches[0].clientX - touch.current.clientX;
          const dy = e.changedTouches[0].clientY - touch.current.clientY;
          touch.current = null;
          if (dx < -80 && Math.abs(dx) > Math.abs(dy) * 1.8) onSwipeLeft();
        } : undefined}>
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${SIZES[size]}px, 1fr))`, gap: 5 }}>
          {list.slice(0, limit).map((item) => {
            const key = keyFor(item);
            return (
              <Card key={item.id} item={item} selected={equipped[key] === item.id} menu={menu === item.id} onMenu={setMenu} count={counts?.get(item.id)}
                fav={isFav ? isFav(item.type, item.id) : false}
                onPick={() => onPick(key, equipped[key] === item.id && !series ? null : item.id)}
                onFav={onToggleFav ? () => fav(item) : null}
                onShare={onShare ? () => onShare(key, item.id, slugOf(item)) : null}
                onSeries={!series && seriesKey(item) ? () => setSeries(seriesKey(item)) : null} />
            );
          })}
        </div>
        {!list.length && <p style={{ textAlign: 'center', padding: 30, fontSize: 12, color: '#475569' }}>{counts ? (stats?.error ? 'İstatistik şu an alınamıyor' : 'Henüz başka oyunculardan veri yok') : 'Bu filtrelerle item yok'}</p>}
      </div>
    </div>
  );
}
