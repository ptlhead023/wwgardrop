import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { doc, updateDoc, getDoc } from 'firebase/firestore';
import { db } from './firebase';
import { useAuth } from './App';
import AvatarRender from './AvatarRender';
import { loadItems, forceRefresh, getCacheMeta } from './ItemCache';
import {
  DEFAULT_EQUIPPED, DEFAULT_WW_CODE, SKIN_COLORS, SKIN_COLOR_HEX,
  SLOTS, RARITY_COLOR,
  buildSlugMap, buildBodyPaintSlugMap, buildBodyPaintIdMap, groupItemsByType,
  slugFromImageUrl, getThumbnailUrl,
  resolveAvatarCode, generateShareCode, decodeLocalCode,
} from './utils';

const RARITY_ORDER = { COMMON: 0, RARE: 1, EPIC: 2, LEGENDARY: 3 };
const PAGE_SIZE    = 48;
const FREE_FAV_SLOTS = 5;

const RARITY_BG = {
  COMMON:    'rgba(100,116,139,0.18)',
  RARE:      'rgba(59,130,246,0.18)',
  EPIC:      'rgba(168,85,247,0.20)',
  LEGENDARY: 'rgba(245,158,11,0.18)',
};
const RARITY_BORDER = {
  COMMON:    'rgba(100,116,139,0.35)',
  RARE:      'rgba(59,130,246,0.50)',
  EPIC:      'rgba(168,85,247,0.55)',
  LEGENDARY: 'rgba(245,158,11,0.55)',
};
const RARITY_GLOW = {
  COMMON:    'none',
  RARE:      '0 0 8px rgba(59,130,246,0.25)',
  EPIC:      '0 0 10px rgba(168,85,247,0.30)',
  LEGENDARY: '0 0 14px rgba(245,158,11,0.35)',
};
const RARITY_LABEL = { COMMON: 'C', RARE: 'R', EPIC: 'E', LEGENDARY: 'L' };

const NO_REMOVE_SLOTS = new Set(['avatarClothesBodyId', 'avatarEyesId', 'gravestoneId']);

const SLOT_TO_TYPE = {
  avatarBackId:        'BACK',
  avatarClothesBodyId: 'SHIRT',
  avatarHairId:        'HAIR',
  avatarEyesId:        'EYES',
  avatarMouthId:       'MOUTH',
  avatarGlassesId:     'GLASSES',
  avatarMaskId:        'MASK',
  avatarHatId:         'HAT',
  avatarFrontId:       'FRONT',
  gravestoneId:        'GRAVESTONE',
};

const randItem = (arr) => arr.length ? arr[Math.floor(Math.random() * arr.length)] : null;

function genId() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

export function useFavorites(user) {
  const [favorites,      setFavorites]      = useState({});
  const [favoriteSlotsExtra, setFavoriteSlotsExtra] = useState(0);

  useEffect(() => {
    if (!user) return;
    getDoc(doc(db, 'users', user.uid)).then(snap => {
      if (snap.exists()) {
        setFavorites(snap.data().favorites || {});
        const raw = snap.data().favoriteSlots;
        setFavoriteSlotsExtra(typeof raw === 'number' ? raw - FREE_FAV_SLOTS : 0);
      }
    }).catch(() => {});
  }, [user]);

  const slotCount = FREE_FAV_SLOTS + Math.max(0, favoriteSlotsExtra);

  const isFav = (itemType, itemId) => (favorites[itemType] || []).includes(itemId);

  const toggleFav = async (itemType, itemId) => {
    if (!user) return false;
    const cur = favorites[itemType] || [];
    let next;
    if (cur.includes(itemId)) {
      next = cur.filter(id => id !== itemId);
    } else {
      if (cur.length >= slotCount) return false;
      next = [...cur, itemId];
    }
    const updatedFavs = { ...favorites, [itemType]: next };
    setFavorites(updatedFavs);
    try { await updateDoc(doc(db, 'users', user.uid), { favorites: updatedFavs }); } catch {}
    return true;
  };

  const getFavIds    = (itemType) => favorites[itemType] || [];
  const getSlotCount = () => slotCount;

  return { isFav, toggleFav, getFavIds, getSlotCount };
}

function Modal({ open, onClose, title, children, width = 460 }) {
  useEffect(() => {
    if (!open) return;
    const h = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="sheet" onClick={onClose} style={{ position:'fixed', inset:0, zIndex:9000, background:'rgba(0,0,0,0.72)', backdropFilter:'blur(5px)', display:'flex', alignItems:'flex-end', justifyContent:'center' }}>
      <div onClick={e => e.stopPropagation()} style={{ width:'100%', maxWidth:width, background:'#15151e', borderRadius:'20px 20px 0 0', border:'1px solid rgba(255,255,255,0.1)', maxHeight:'88vh', display:'flex', flexDirection:'column', animation:'slideUp 0.22s cubic-bezier(0.34,1.56,0.64,1)' }}>
        <style>{`@keyframes slideUp{from{transform:translateY(60px);opacity:0}to{transform:translateY(0);opacity:1}}`}</style>
        <div style={{ display:'flex', justifyContent:'center', padding:'10px 0 0' }}>
          <div style={{ width:36, height:4, borderRadius:2, background:'rgba(255,255,255,0.15)' }} />
        </div>
        <div style={{ display:'flex', alignItems:'center', padding:'10px 18px 12px', flexShrink:0 }}>
          <span style={{ flex:1, fontWeight:700, fontSize:15, color:'#e2e8f0' }}>{title}</span>
          <button onClick={onClose} style={{ width:30, height:30, borderRadius:'50%', background:'rgba(255,255,255,0.08)', border:'none', color:'#94a3b8', fontSize:16, cursor:'pointer' }}>✕</button>
        </div>
        <div style={{ flex:1, overflowY:'auto', padding:'0 18px 24px' }}>{children}</div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Filtre sabitleri (test_filtre.py mantığıyla)
// ─────────────────────────────────────────────────────────────
const EVENT_OPTIONS = [
  { value:'ALL',          label:'Tümü',         icon:'🔍' },
  { value:'BATTLE_PASS',  label:'Battle Pass',   icon:'⚔️' },
  { value:'SUBSCRIPTION', label:'Abonelik',      icon:'👑' },
  { value:'CALENDAR',     label:'Takvim',        icon:'📅' },
  { value:'SHOP',         label:'Market',        icon:'🛒' },
  { value:'RANKED',       label:'Ranked',        icon:'🏆' },
  { value:'EVENT',        label:'Etkinlik',      icon:'🎉' },
  { value:'NONE',         label:'Etsiz',         icon:'⬜' },
];

const COST_OPTIONS = [
  { value:'ALL',    label:'Tümü'         },
  { value:'FREE',   label:'Ücretsiz 🎁'  },
  { value:'GOLD',   label:'Altınlı 🪙'   },
  { value:'GEMS',   label:'Gemlı 💎'     },
  { value:'ROSES',  label:'Güllü 🌹'     },
];

const SORT_OPTIONS = [
  { value:'RARITY_DESC', label:'Nadirlik ↓',              icon:'💎' },
  { value:'RARITY_ASC',  label:'Nadirlik ↑',              icon:'🪨' },
  { value:'COST_DESC',   label:'Fiyat (Pahalı→Ucuz)',     icon:'🪙' },
  { value:'COST_ASC',    label:'Fiyat (Ucuz→Pahalı)',     icon:'🪙' },
  { value:'NAME_ASC',    label:'İsim A→Z',                icon:'🔤' },
  { value:'ID_ASC',      label:'ID A→Z',                  icon:'🆔' },
];

const DEFAULT_FILTERS = {
  search: '', rarity: 'ALL', gender: 'ALL',
  event: 'ALL', cost: 'ALL',
  sort: 'RARITY_DESC', onlyFavs: false,
};

// ─────────────────────────────────────────────────────────────
// Gelişmiş Filtre Modalı
// ─────────────────────────────────────────────────────────────
function FilterModal({ open, onClose, filters, setFilters, totalCount, filteredCount }) {
  const [local, setLocal] = useState(filters);
  useEffect(() => { if (open) setLocal(filters); }, [open]);

  const apply  = () => { setFilters(local); onClose(); };
  const resetF = () => setLocal({ ...DEFAULT_FILTERS });

  const activeCount = [
    local.rarity  !== 'ALL',
    local.gender  !== 'ALL',
    local.event   !== 'ALL',
    local.cost    !== 'ALL',
    !!local.search,
    local.onlyFavs,
    local.sort    !== 'RARITY_DESC',
  ].filter(Boolean).length;

  const Chip = ({ value, current, onChange, label, color, icon }) => {
    const active = current === value;
    return (
      <button onClick={() => onChange(value)} style={{
        display:'flex', alignItems:'center', gap:4,
        padding:'6px 12px', borderRadius:20, fontSize:12, fontWeight:600,
        border:`1.5px solid ${active ? (color || '#7c3aed') : 'rgba(255,255,255,0.09)'}`,
        background:active ? (color ? color+'28' : 'rgba(124,58,237,0.18)') : 'rgba(255,255,255,0.03)',
        color:active ? (color || '#a78bfa') : '#64748b',
        cursor:'pointer', transition:'all 0.12s', whiteSpace:'nowrap',
      }}>
        {icon && <span style={{ fontSize:11 }}>{icon}</span>}
        {label}
      </button>
    );
  };

  const Toggle = ({ checked, onChange, label, icon, accentColor = '#f59e0b' }) => (
    <label style={{
      display:'flex', alignItems:'center', gap:10, padding:'10px 14px', borderRadius:12,
      cursor:'pointer',
      background:checked ? `${accentColor}15` : 'rgba(255,255,255,0.03)',
      border:`1.5px solid ${checked ? `${accentColor}55` : 'rgba(255,255,255,0.07)'}`,
      transition:'all 0.12s',
    }}>
      <span style={{ fontSize:15 }}>{icon}</span>
      <span style={{ flex:1, fontSize:13, fontWeight:600, color:checked ? accentColor : '#94a3b8' }}>{label}</span>
      <div style={{ width:36, height:20, borderRadius:10, background:checked ? accentColor : 'rgba(255,255,255,0.1)', position:'relative', transition:'background 0.2s', flexShrink:0 }}>
        <div style={{ position:'absolute', top:3, width:14, height:14, borderRadius:'50%', background:'#fff', transition:'left 0.18s', left:checked ? 19 : 3 }} />
      </div>
      <input type="checkbox" checked={checked||false} onChange={e => onChange(e.target.checked)} style={{ display:'none' }} />
    </label>
  );

  const Section = ({ label, children }) => (
    <div style={{ marginBottom:16 }}>
      <p style={{ fontSize:10, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:9 }}>{label}</p>
      <div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>{children}</div>
    </div>
  );

  const Divider = () => <div style={{ height:1, background:'rgba(255,255,255,0.05)', margin:'4px 0 16px' }} />;

  return (
    <Modal open={open} onClose={onClose} title={`🔍 Filtrele & Sırala${activeCount > 0 ? ` · ${activeCount} aktif` : ''}`} width={500}>

      {/* Favori Toggle */}
      <div style={{ marginBottom:14 }}>
        <Toggle
          checked={local.onlyFavs}
          onChange={v => setLocal(p => ({ ...p, onlyFavs:v }))}
          label="Sadece Favoriler"
          icon="⭐"
          accentColor="#f59e0b"
        />
      </div>

      {/* Arama */}
      <Section label="Arama">
        <div style={{ position:'relative', width:'100%' }}>
          <span style={{ position:'absolute', left:12, top:'50%', transform:'translateY(-50%)', fontSize:13, opacity:0.4 }}>🔎</span>
          <input
            value={local.search}
            onChange={e => setLocal(p => ({ ...p, search: e.target.value }))}
            placeholder="ID, slug veya isim ile ara…"
            style={{ width:'100%', background:'rgba(0,0,0,0.4)', border:'1px solid rgba(255,255,255,0.12)', borderRadius:10, padding:'9px 13px 9px 34px', fontSize:13, color:'#e2e8f0', outline:'none', boxSizing:'border-box' }}
          />
          {local.search && (
            <button onClick={() => setLocal(p => ({ ...p, search:'' }))}
              style={{ position:'absolute', right:10, top:'50%', transform:'translateY(-50%)', background:'none', border:'none', color:'#475569', cursor:'pointer', fontSize:14, padding:0 }}>✕</button>
          )}
        </div>
      </Section>

      <Divider />

      {/* Nadirlik */}
      <Section label="Nadirlik">
        {[
          ['ALL','Tümü',null],
          ['COMMON','Common','#64748b'],
          ['RARE','Rare','#3b82f6'],
          ['EPIC','Epic','#a855f7'],
          ['LEGENDARY','Legendary','#f59e0b'],
        ].map(([v,l,col]) => (
          <Chip key={v} value={v} current={local.rarity} onChange={r => setLocal(p => ({ ...p, rarity:r }))} label={l} color={col} />
        ))}
      </Section>

      {/* Kaynak / Event */}
      <Section label="Kaynak">
        {EVENT_OPTIONS.map(({ value, label, icon }) => (
          <Chip key={value} value={value} current={local.event}
            onChange={v => setLocal(p => ({ ...p, event:v }))} label={label} icon={icon} />
        ))}
      </Section>

      {/* Fiyat Tipi */}
      <Section label="Fiyat Tipi">
        {COST_OPTIONS.map(({ value, label }) => (
          <Chip key={value} value={value} current={local.cost}
            onChange={v => setLocal(p => ({ ...p, cost:v }))} label={label} />
        ))}
      </Section>

      <Divider />

      {/* Cinsiyet */}
      <Section label="Cinsiyet">
        {[['ALL','Tümü 🌐'],['MALE','Erkek 👨'],['FEMALE','Kadın 👩'],['NONE','Nötr ⚪']].map(([v,l]) => (
          <Chip key={v} value={v} current={local.gender} onChange={g => setLocal(p => ({ ...p, gender:g }))} label={l} />
        ))}
      </Section>

      <Divider />

      {/* Sıralama */}
      <Section label="Sıralama">
        {SORT_OPTIONS.map(({ value, label, icon }) => (
          <Chip key={value} value={value} current={local.sort}
            onChange={s => setLocal(p => ({ ...p, sort:s }))} label={label} icon={icon} />
        ))}
      </Section>

      {/* Butonlar */}
      <div style={{ display:'flex', gap:8, marginTop:6 }}>
        <button onClick={resetF} style={{ flex:1, padding:'11px 0', borderRadius:12, border:'1px solid rgba(255,255,255,0.1)', background:'rgba(255,255,255,0.04)', color:'#64748b', fontSize:12, fontWeight:600, cursor:'pointer' }}>
          ↺ Sıfırla
        </button>
        <button onClick={apply} style={{ flex:2.5, padding:'11px 0', borderRadius:12, border:'none', background:'linear-gradient(135deg,#7c3aed,#a855f7)', color:'#fff', fontSize:13, fontWeight:700, cursor:'pointer', boxShadow:'0 4px 14px rgba(124,58,237,0.4)' }}>
          Uygula · {filteredCount.toLocaleString()} sonuç
        </button>
      </div>
    </Modal>
  );
}

function RandomModal({ open, onClose, onApply, typeGroups }) {
  const [gender,     setGender]     = useState('ALL');
  const [rarityPool, setRarityPool] = useState('ALL');
  const [slots, setSlots] = useState({
    avatarClothesBodyId:true, avatarEyesId:true, avatarHairId:true,
    avatarHatId:false, avatarGlassesId:false, avatarMaskId:false,
    avatarMouthId:false, avatarFrontId:false, avatarBackId:false, gravestoneId:false,
  });

  const TYPE_MAP = {
    avatarClothesBodyId:'SHIRT', avatarEyesId:'EYES', avatarHairId:'HAIR',
    avatarHatId:'HAT', avatarGlassesId:'GLASSES', avatarMaskId:'MASK',
    avatarMouthId:'MOUTH', avatarFrontId:'FRONT', avatarBackId:'BACK', gravestoneId:'GRAVESTONE',
  };
  const LABELS = {
    avatarClothesBodyId:'👕 Kıyafet', avatarEyesId:'👁 Gözler', avatarHairId:'💇 Saç',
    avatarHatId:'🧢 Şapka', avatarGlassesId:'🕶 Gözlük', avatarMaskId:'🎭 Maske',
    avatarMouthId:'👄 Ağız', avatarFrontId:'✨ Ön', avatarBackId:'🌄 Arka', gravestoneId:'🪦 Mezar',
  };

  const apply = () => {
    const skinN  = Math.ceil(Math.random() * 8);
    const result = { skinColor:skinN, bodyPaintSlug:`skin-${skinN}`, avatarClothesBodyId:null, avatarEyesId:null, avatarHairId:null, avatarHatId:null, avatarGlassesId:null, avatarFrontId:null, avatarBackId:null, avatarMaskId:null, avatarMouthId:null, gravestoneId:null, badgeId:null };
    for (const [key, enabled] of Object.entries(slots)) {
      if (!enabled) continue;
      let pool = typeGroups[TYPE_MAP[key]] || [];
      if (gender !== 'ALL') pool = pool.filter(x => x.gender === gender || !x.gender);
      if (rarityPool !== 'ALL') pool = pool.filter(x => x.rarity === rarityPool);
      if (!pool.length) pool = typeGroups[TYPE_MAP[key]] || [];
      const picked = randItem(pool);
      if (picked) result[key] = picked.id;
    }
    onApply(result);
    onClose();
  };

  const Chip = ({ value, current, onChange, label }) => (
    <button onClick={() => onChange(value)} style={{ padding:'5px 13px', borderRadius:20, fontSize:12, fontWeight:600, border:`1.5px solid ${current===value?'#7c3aed':'rgba(255,255,255,0.1)'}`, background:current===value?'rgba(124,58,237,0.2)':'rgba(255,255,255,0.04)', color:current===value?'#a78bfa':'#64748b', cursor:'pointer', transition:'all 0.12s' }}>{label}</button>
  );

  return (
    <Modal open={open} onClose={onClose} title="🎲 Rastgele Kombinasyon" width={420}>
      <div style={{ marginBottom:16 }}>
        <p style={{ fontSize:10, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:8 }}>Cinsiyet</p>
        <div style={{ display:'flex', gap:6 }}>
          <Chip value="ALL" current={gender} onChange={setGender} label="Tümü" />
          <Chip value="MALE" current={gender} onChange={setGender} label="Erkek 👨" />
          <Chip value="FEMALE" current={gender} onChange={setGender} label="Kadın 👩" />
        </div>
      </div>
      <div style={{ marginBottom:16 }}>
        <p style={{ fontSize:10, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:8 }}>Nadirlik Havuzu</p>
        <div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>
          {[['ALL','Tümü'],['LEGENDARY','Legendary'],['EPIC','Epic'],['RARE','Rare'],['COMMON','Common']].map(([v,l]) => (
            <Chip key={v} value={v} current={rarityPool} onChange={setRarityPool} label={l} />
          ))}
        </div>
      </div>
      <div style={{ marginBottom:18 }}>
        <p style={{ fontSize:10, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:10 }}>Seçilecek Slotlar</p>
        {Object.entries(LABELS).map(([key, label]) => {
          const count = (typeGroups[TYPE_MAP[key]] || []).length;
          return (
            <label key={key} style={{ display:'flex', alignItems:'center', gap:10, padding:'9px 12px', marginBottom:5, borderRadius:11, cursor:'pointer', transition:'all 0.12s', background:slots[key]?'rgba(124,58,237,0.12)':'rgba(255,255,255,0.03)', border:`1px solid ${slots[key]?'rgba(124,58,237,0.4)':'rgba(255,255,255,0.06)'}` }}>
              <input type="checkbox" checked={slots[key]} onChange={e => setSlots(p => ({ ...p, [key]: e.target.checked }))} style={{ accentColor:'#7c3aed', width:16, height:16 }} />
              <span style={{ fontSize:13, flex:1, color:slots[key]?'#e2e8f0':'#475569' }}>{label}</span>
              <span style={{ fontSize:10, color:'#334155' }}>{count.toLocaleString()}</span>
            </label>
          );
        })}
      </div>
      <button onClick={apply} style={{ width:'100%', padding:'13px 0', borderRadius:14, border:'none', background:'linear-gradient(135deg,#7c3aed,#a855f7)', color:'#fff', fontSize:14, fontWeight:700, cursor:'pointer', boxShadow:'0 4px 18px rgba(124,58,237,0.45)' }}>🎲 Rastgele Oluştur</button>
    </Modal>
  );
}

function ItemCard({ item, selected, onClick, isFav, onToggleFav, onShareItem }) {
  const [err, setErr] = useState(false);

  const slug   = slugFromImageUrl(item.imageUrl);
  const rarity = item.rarity || 'COMMON';

  return (
    <div
      onClick={onClick}
      style={{ aspectRatio:'1', borderRadius:11,
        border:`2px solid ${selected ? '#7c3aed' : (RARITY_BORDER[rarity] || RARITY_BORDER.COMMON)}`,
        background: selected ? 'rgba(124,58,237,0.25)' : (RARITY_BG[rarity] || RARITY_BG.COMMON),
        boxShadow: selected ? '0 0 14px rgba(124,58,237,0.5)' : (RARITY_GLOW[rarity] || 'none'),
        display:'flex', alignItems:'center', justifyContent:'center',
        position:'relative', overflow:'hidden', cursor:'pointer',
        transition:'border-color 0.1s, background 0.1s, box-shadow 0.1s',
        padding:3, userSelect:'none', WebkitUserSelect:'none' }}>

      {!err
        ? <img src={item.imageUrl} alt={slug} style={{ width:'85%', height:'85%', objectFit:'contain', pointerEvents:'none' }} onError={() => setErr(true)} loading="lazy" />
        : <span style={{ fontSize:7, color:'#334155', fontFamily:'monospace', pointerEvents:'none' }}>{slug?.slice(0,8)}</span>
      }

      <span style={{ position:'absolute', top:2, right:3, fontSize:8, fontWeight:800, color:RARITY_COLOR[rarity]||'#64748b', textShadow:'0 1px 4px rgba(0,0,0,0.9)', lineHeight:1, pointerEvents:'none' }}>{RARITY_LABEL[rarity]}</span>

      {onToggleFav && (
        <button onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); onToggleFav(); }} type="button"
          style={{ position:'absolute', bottom:2, left:2, width:18, height:18, borderRadius:'50%', background:isFav ? 'rgba(234,179,8,0.9)' : 'rgba(0,0,0,0.5)', border:'none', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', fontSize:10, padding:0, lineHeight:1, zIndex:10, transition:'background 0.12s' }}>
          {isFav ? '★' : '☆'}
        </button>
      )}

      {onShareItem && (
        <button onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); onShareItem(); }} type="button"
          style={{ position:'absolute', bottom:2, right:2, width:18, height:18, borderRadius:'50%', background:'rgba(124,58,237,0.75)', border:'none', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', fontSize:9, padding:0, lineHeight:1, zIndex:10, transition:'background 0.12s' }}
          title="Sohbette paylaş">
          💬
        </button>
      )}

      {selected && (
        <div style={{ position:'absolute', inset:0, display:'flex', alignItems:'center', justifyContent:'center', background:'rgba(124,58,237,0.1)', pointerEvents:'none' }}>
          <span style={{ fontSize:24, opacity:0.9 }}>✓</span>
        </div>
      )}
    </div>
  );
}

function ItemGrid({ items, selectedId, onSelect, onRemove, resetKey, canRemove = true, itemType, isFav, onToggleFav, getFavIds, onShareItem, onSwipeLeft }) {
  const [filterOpen, setFilterOpen] = useState(false);
  const [filters, setFilters]       = useState({ ...DEFAULT_FILTERS });
  const [visible, setVisible]       = useState(PAGE_SIZE);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const loaderRef  = useRef(null);
  const scrollRef  = useRef(null);
  const searchRef  = useRef(null);
  const processedLenRef = useRef(0);

  useEffect(() => {
    setFilters({ ...DEFAULT_FILTERS });
    setVisible(PAGE_SIZE);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    setShowScrollTop(false);
  }, [resetKey]);

  const favIds = useMemo(() => (getFavIds && itemType ? getFavIds(itemType) : []), [getFavIds, itemType]);

  const handleSearchChange = useCallback((e) => {
    const val = e.target.value;
    setFilters(p => ({ ...p, search: val }));
  }, []);

  const clearSearch = useCallback(() => {
    setFilters(p => ({ ...p, search: '' }));
    if (searchRef.current) searchRef.current.focus();
  }, []);

  const processed = useMemo(() => {
    let list = [...items];

    // Favori filtresi
    if (filters.onlyFavs && favIds.length > 0) list = list.filter(x => favIds.includes(x.id));

    // Nadirlik
    if (filters.rarity !== 'ALL') list = list.filter(x => x.rarity === filters.rarity);

    // Cinsiyet
    if (filters.gender !== 'ALL') {
      if (filters.gender === 'NONE') list = list.filter(x => !x.gender);
      else list = list.filter(x => x.gender === filters.gender || !x.gender);
    }

    // Kaynak / Event
    if (filters.event !== 'ALL') {
      if (filters.event === 'NONE') list = list.filter(x => !x.event);
      else list = list.filter(x => (x.event || '').toUpperCase() === filters.event);
    }

    // Fiyat tipi
    if (filters.cost !== 'ALL') {
      if (filters.cost === 'FREE')  list = list.filter(x => !x.costInGold && !x.costInGems && !x.costInRoses);
      if (filters.cost === 'GOLD')  list = list.filter(x => (x.costInGold  || 0) > 0);
      if (filters.cost === 'GEMS')  list = list.filter(x => (x.costInGems  || 0) > 0);
      if (filters.cost === 'ROSES') list = list.filter(x => (x.costInRoses || 0) > 0);
    }

    // Arama: ID, slug veya item name
    if (filters.search) {
      const q = filters.search.toLowerCase();
      list = list.filter(x =>
        slugFromImageUrl(x.imageUrl)?.toLowerCase().includes(q) ||
        x.id.toLowerCase().includes(q) ||
        (x.name || '').toLowerCase().includes(q)
      );
    }

    // Sıralama
    if (filters.sort === 'RARITY_DESC') list.sort((a,b) => (RARITY_ORDER[b.rarity]||0) - (RARITY_ORDER[a.rarity]||0));
    else if (filters.sort === 'RARITY_ASC')  list.sort((a,b) => (RARITY_ORDER[a.rarity]||0) - (RARITY_ORDER[b.rarity]||0));
    else if (filters.sort === 'COST_DESC') {
      list.sort((a,b) => {
        const va = (a.costInGold||0) + (a.costInGems||0)*10 + (a.costInRoses||0)*5;
        const vb = (b.costInGold||0) + (b.costInGems||0)*10 + (b.costInRoses||0)*5;
        return vb - va;
      });
    }
    else if (filters.sort === 'COST_ASC') {
      list.sort((a,b) => {
        const va = (a.costInGold||0) + (a.costInGems||0)*10 + (a.costInRoses||0)*5;
        const vb = (b.costInGold||0) + (b.costInGems||0)*10 + (b.costInRoses||0)*5;
        return va - vb;
      });
    }
    else if (filters.sort === 'NAME_ASC') list.sort((a,b) => (slugFromImageUrl(a.imageUrl)||a.id).localeCompare(slugFromImageUrl(b.imageUrl)||b.id));
    else if (filters.sort === 'ID_ASC')   list.sort((a,b) => a.id.localeCompare(b.id));

    return list;
  }, [items, filters, favIds]);

  useEffect(() => {
    if (processedLenRef.current !== processed.length) {
      processedLenRef.current = processed.length;
      setVisible(PAGE_SIZE);
      if (scrollRef.current) scrollRef.current.scrollTop = 0;
      setShowScrollTop(false);
    }
  }, [processed.length]);

  useEffect(() => {
    const el = loaderRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) setVisible(v => Math.min(v + PAGE_SIZE, processed.length));
    }, { threshold: 0.1, rootMargin: '100px' });
    obs.observe(el);
    return () => obs.disconnect();
  }, [processed.length]);

  const handleScroll = useCallback((e) => {
    setShowScrollTop(e.target.scrollTop > 300);
  }, []);

  const scrollToTop = useCallback(() => {
    if (scrollRef.current) scrollRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    setShowScrollTop(false);
  }, []);

  const hasFilter = filters.rarity !== 'ALL' || filters.gender !== 'ALL' || filters.event !== 'ALL' || filters.cost !== 'ALL' || !!filters.search || filters.sort !== 'RARITY_DESC' || filters.onlyFavs;

  return (
    <div style={{ display:'flex', flexDirection:'column', height:'100%', minHeight:0, position:'relative' }}>
      <div style={{ display:'flex', alignItems:'center', gap:5, padding:'5px 8px', borderBottom:'1px solid rgba(255,255,255,0.05)', flexShrink:0 }}>
        <button onClick={() => setFilterOpen(true)} style={{ display:'flex', alignItems:'center', gap:5, padding:'5px 11px', borderRadius:8, fontSize:11, fontWeight:600, border:`1.5px solid ${hasFilter?'#7c3aed':'rgba(255,255,255,0.09)'}`, background:hasFilter?'rgba(124,58,237,0.15)':'rgba(255,255,255,0.04)', color:hasFilter?'#a78bfa':'#64748b', cursor:'pointer', flexShrink:0 }}>
          🔍 {hasFilter && !filters.search ? (filters.onlyFavs ? '⭐' : '●') : 'Filtre'}
        </button>
        <div style={{ flex:1, position:'relative', minWidth:0 }}>
          <input
            ref={searchRef}
            value={filters.search}
            onChange={handleSearchChange}
            placeholder="Ara…"
            style={{ width:'100%', background:'rgba(0,0,0,0.4)', border:'1px solid rgba(255,255,255,0.08)', borderRadius:7, padding:'5px 24px 5px 8px', fontSize:12, color:'#e2e8f0', outline:'none', boxSizing:'border-box' }}
          />
          {filters.search && (
            <button onClick={clearSearch} style={{ position:'absolute', right:5, top:'50%', transform:'translateY(-50%)', background:'none', border:'none', color:'#475569', cursor:'pointer', fontSize:12, padding:0, lineHeight:1 }}>✕</button>
          )}
        </div>
        {onToggleFav && itemType && (
          <button onClick={() => setFilters(p => ({ ...p, onlyFavs:!p.onlyFavs }))}
            style={{ padding:'5px 9px', borderRadius:8, fontSize:12, fontWeight:700, border:`1.5px solid ${filters.onlyFavs?'rgba(234,179,8,0.5)':'rgba(255,255,255,0.09)'}`, background:filters.onlyFavs?'rgba(234,179,8,0.15)':'rgba(255,255,255,0.04)', color:filters.onlyFavs?'#fbbf24':'#64748b', cursor:'pointer', flexShrink:0 }}>
            ⭐ {favIds.length}
          </button>
        )}
        {showScrollTop && (
          <button onClick={scrollToTop}
            style={{ padding:'5px 9px', borderRadius:8, fontSize:12, fontWeight:700, border:'1.5px solid rgba(255,255,255,0.09)', background:'rgba(255,255,255,0.04)', color:'#64748b', cursor:'pointer', flexShrink:0 }}>
            ↑
          </button>
        )}
        <span style={{ fontSize:10, color:'#334155', flexShrink:0 }}>{processed.length.toLocaleString()}</span>
        {canRemove && (
          <button onClick={onRemove} style={{ padding:'5px 10px', borderRadius:8, fontSize:11, fontWeight:600, border:'1px solid rgba(239,68,68,0.3)', background:'rgba(239,68,68,0.08)', color:'#f87171', cursor:'pointer', flexShrink:0 }}>✕</button>
        )}
      </div>
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        onTouchStart={onSwipeLeft ? (e => {
          const t = e.touches[0];
          scrollRef._swX = t.clientX;
          scrollRef._swY = t.clientY;
        }) : undefined}
        onTouchEnd={onSwipeLeft ? (e => {
          if (scrollRef._swX === undefined) return;
          const dx = e.changedTouches[0].clientX - scrollRef._swX;
          const dy = e.changedTouches[0].clientY - scrollRef._swY;
          scrollRef._swX = undefined;
          if (Math.abs(dx) > 80 && Math.abs(dx) > Math.abs(dy) * 1.8 && dx < 0) {
            onSwipeLeft();
          }
        }) : undefined}
        style={{ flex:1, overflowY:'auto', padding:'6px 8px 12px' }}>
        <div className="thumb-grid" style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:6 }}>
          {processed.slice(0, visible).map(item => (
            <ItemCard key={item.id} item={item} selected={item.id === selectedId}
              onClick={() => onSelect(item.id === selectedId ? null : item.id)}
              isFav={isFav ? isFav(itemType, item.id) : false}
              onToggleFav={onToggleFav ? () => onToggleFav(itemType, item.id) : null}
              onShareItem={onShareItem ? () => onShareItem(item.id, slugFromImageUrl(item.imageUrl)) : null}
            />
          ))}
        </div>
        {visible < processed.length && (
          <div ref={loaderRef} style={{ padding:10, textAlign:'center', fontSize:10, color:'#1e293b' }}>{visible} / {processed.length}</div>
        )}
        {processed.length === 0 && (
          <div style={{ padding:32, textAlign:'center', fontSize:12, color:'#1e293b' }}>{filters.onlyFavs ? '⭐ Henüz favori item yok' : 'Sonuç bulunamadı'}</div>
        )}
      </div>
      <FilterModal open={filterOpen} onClose={() => setFilterOpen(false)} filters={filters} setFilters={setFilters} totalCount={items.length} filteredCount={processed.length} />
    </div>
  );
}

function DetailPanel({ item, onRemove, canRemove }) {
  if (!item) return (
    <div style={{ flex:1, display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:10, opacity:0.3 }}>
      <span style={{ fontSize:40 }}>🎭</span>
      <span style={{ fontSize:12, color:'#475569' }}>Bir item seçin</span>
    </div>
  );
  const slug   = slugFromImageUrl(item.imageUrl);
  const rarity = item.rarity || 'COMMON';
  return (
    <div style={{ flex:1, overflowY:'auto', padding:16, display:'flex', flexDirection:'column', gap:12 }}>
      <div style={{ borderRadius:16, padding:24, background:RARITY_BG[rarity], border:`2px solid ${RARITY_BORDER[rarity]}`, boxShadow:RARITY_GLOW[rarity], display:'flex', alignItems:'center', justifyContent:'center' }}>
        <img src={getThumbnailUrl(slug) || item.imageUrl} alt="" style={{ width:100, height:100, objectFit:'contain' }} />
      </div>
      <div style={{ display:'flex', alignItems:'center', gap:8 }}>
        <span style={{ padding:'3px 11px', borderRadius:20, fontSize:11, fontWeight:700, background:RARITY_BG[rarity], border:`1px solid ${RARITY_BORDER[rarity]}`, color:RARITY_COLOR[rarity]||'#64748b' }}>{rarity}</span>
        <span style={{ fontSize:11, color:'#475569', fontFamily:'monospace' }}>{item.type}</span>
        {item.gender && <span style={{ fontSize:13 }}>{item.gender==='MALE'?'👨':'👩'}</span>}
      </div>
      {[['ID',item.id],['Slug',slug]].map(([k,v]) => v && (
        <div key={k} style={{ background:'rgba(0,0,0,0.3)', borderRadius:10, padding:'9px 12px' }}>
          <p style={{ fontSize:9, color:'#334155', fontWeight:700, textTransform:'uppercase', marginBottom:3 }}>{k}</p>
          <p style={{ fontSize:13, color:'#e2e8f0', fontFamily:'monospace', wordBreak:'break-all' }}>{v}</p>
        </div>
      ))}
      {(item.costInGold>0||item.costInGems>0||item.costInRoses>0) && (
        <div style={{ display:'flex', gap:7 }}>
          {item.costInGold  > 0 && <div style={{ flex:1, background:'rgba(234,179,8,0.1)', border:'1px solid rgba(234,179,8,0.3)', borderRadius:10, padding:'8px 10px', textAlign:'center' }}><p style={{ fontSize:9, color:'#a16207', marginBottom:2 }}>ALTIN</p><p style={{ fontSize:14, fontWeight:700, color:'#fbbf24' }}>🪙 {item.costInGold.toLocaleString()}</p></div>}
          {item.costInGems  > 0 && <div style={{ flex:1, background:'rgba(59,130,246,0.1)', border:'1px solid rgba(59,130,246,0.3)', borderRadius:10, padding:'8px 10px', textAlign:'center' }}><p style={{ fontSize:9, color:'#1d4ed8', marginBottom:2 }}>GEM</p><p style={{ fontSize:14, fontWeight:700, color:'#60a5fa' }}>💎 {item.costInGems}</p></div>}
          {item.costInRoses > 0 && <div style={{ flex:1, background:'rgba(244,63,94,0.1)', border:'1px solid rgba(244,63,94,0.3)', borderRadius:10, padding:'8px 10px', textAlign:'center' }}><p style={{ fontSize:9, color:'#9f1239', marginBottom:2 }}>GÜL</p><p style={{ fontSize:14, fontWeight:700, color:'#fb7185' }}>🌹 {item.costInRoses}</p></div>}
        </div>
      )}
      {item.event    && <div style={{ background:'rgba(168,85,247,0.1)', border:'1px solid rgba(168,85,247,0.3)', borderRadius:10, padding:'9px 12px' }}><p style={{ fontSize:11, color:'#a78bfa' }}>🎉 Event: <strong>{item.event}</strong></p></div>}
      {item.minLevel > 0 && <div style={{ background:'rgba(34,197,94,0.1)', border:'1px solid rgba(34,197,94,0.3)', borderRadius:10, padding:'9px 12px' }}><p style={{ fontSize:11, color:'#4ade80' }}>⚡ Min. Seviye: <strong>{item.minLevel}</strong></p></div>}
      {canRemove && (
        <button onClick={onRemove} style={{ padding:'10px 0', borderRadius:12, border:'1px solid rgba(239,68,68,0.3)', background:'rgba(239,68,68,0.08)', color:'#f87171', fontSize:12, fontWeight:600, cursor:'pointer' }}>✕ Kaldır</button>
      )}
    </div>
  );
}

function PresetsPanel({ setEquipped, typeGroups }) {
  const [randomOpen, setRandomOpen] = useState(false);
  const PRESET_SETS = [
    {
      id:'default', label:'Varsayılan', emoji:'⭐', desc:'SWLCET default skin',
      equipped:{ skinColor:1, bodyPaintSlug:'skin-1', avatarClothesBodyId:'upd', avatarEyesId:'tHC', avatarHairId:null, avatarHatId:null, avatarGlassesId:null, avatarFrontId:null, avatarBackId:null, avatarMaskId:null, avatarMouthId:null, gravestoneId:'yn6', badgeId:null },
    },
    {
      id:'naked', label:'Sadece Deri', emoji:'🟤', desc:'Tüm itemler temizlenir',
      equipped:{ skinColor:2, bodyPaintSlug:'skin-2', avatarClothesBodyId:null, avatarEyesId:null, avatarHairId:null, avatarHatId:null, avatarGlassesId:null, avatarFrontId:null, avatarBackId:null, avatarMaskId:null, avatarMouthId:null, gravestoneId:null, badgeId:null },
    },
  ];
  return (
    <div style={{ flex:1, overflowY:'auto', padding:14, display:'flex', flexDirection:'column', gap:10 }}>
      <button onClick={() => setRandomOpen(true)} style={{ width:'100%', padding:'15px 0', borderRadius:14, border:'1.5px solid rgba(124,58,237,0.5)', background:'linear-gradient(135deg,rgba(124,58,237,0.15),rgba(168,85,247,0.15))', color:'#a78bfa', fontSize:14, fontWeight:700, cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', gap:8 }}>
        <span style={{ fontSize:22 }}>🎲</span> Rastgele Kombinasyon
      </button>
      <p style={{ fontSize:10, fontWeight:700, color:'#334155', textTransform:'uppercase', letterSpacing:'0.1em', marginTop:4 }}>Hazır Setler</p>
      {PRESET_SETS.map(preset => (
        <button key={preset.id} onClick={() => setEquipped(p => ({ ...p, ...preset.equipped }))}
          style={{ display:'flex', alignItems:'center', gap:12, padding:'13px 15px', borderRadius:13, width:'100%', textAlign:'left', border:'1px solid rgba(255,255,255,0.08)', background:'rgba(255,255,255,0.04)', cursor:'pointer', transition:'all 0.14s' }}
          onMouseEnter={e => { e.currentTarget.style.background='rgba(124,58,237,0.1)'; e.currentTarget.style.borderColor='rgba(124,58,237,0.35)'; }}
          onMouseLeave={e => { e.currentTarget.style.background='rgba(255,255,255,0.04)'; e.currentTarget.style.borderColor='rgba(255,255,255,0.08)'; }}>
          <span style={{ fontSize:28 }}>{preset.emoji}</span>
          <div style={{ flex:1 }}>
            <p style={{ fontWeight:700, fontSize:13, color:'#e2e8f0', marginBottom:2 }}>{preset.label}</p>
            {preset.desc && <p style={{ fontSize:10, color:'#475569' }}>{preset.desc}</p>}
          </div>
          <span style={{ fontSize:20, color:'#334155' }}>›</span>
        </button>
      ))}
      <RandomModal open={randomOpen} onClose={() => setRandomOpen(false)} onApply={r => setEquipped(p => ({ ...p, ...r }))} typeGroups={typeGroups} />
    </div>
  );
}

function CodePanel({ equipped, setEquipped, bpSlugMap, bpIdMap }) {
  const [input,  setInput]  = useState('');
  const [busy,   setBusy]   = useState(false);
  const [msg,    setMsg]    = useState(null);
  const [myCode, setMyCode] = useState(null);
  const [copied, setCopied] = useState('');

  const flash = (type, text) => { setMsg({ type, text }); setTimeout(() => setMsg(null), 4000); };
  const copy  = async (t) => { await navigator.clipboard.writeText(t); setCopied(t); setTimeout(() => setCopied(''), 1500); };

  const handleImport = async () => {
    const code = input.trim().toUpperCase();
    if (code.length !== 6) { flash('err','6 haneli kod girin'); return; }
    setBusy(true);
    try {
      const local = decodeLocalCode(code);
      if (local) { setEquipped(local); flash('ok',`Lokal yüklendi: ${code}`); setInput(''); return; }
      const result = await resolveAvatarCode(code, bpSlugMap);
      setEquipped(result);
      flash('ok', `Yüklendi: ${code}`);
      setInput('');
    } catch (e) { flash('err', e.message); }
    finally { setBusy(false); }
  };

  const handleGenerate = async () => {
    if (!equipped.avatarClothesBodyId && !equipped.bodyPaintSlug) {
      flash('err', 'Kıyafet veya deri tonu seçili olmalı');
      return;
    }
    setBusy(true);
    setMyCode(null);
    try {
      const code = await generateShareCode(equipped, bpIdMap);
      if (!code || typeof code !== 'string' || code.length < 4) {
        throw new Error('API geçersiz kod döndürdü — tekrar deneyin');
      }
      setMyCode(code);
      flash('ok', 'Kod oluşturuldu! ✓');
    } catch (e) {
      const msg = e.message || '';
      if (msg.includes('403') || msg.includes('allowlist')) {
        flash('err', 'API erişim hatası — internet bağlantını kontrol et');
      } else {
        flash('err', msg || 'Kod üretilemedi');
      }
    }
    finally { setBusy(false); }
  };

  const handleShareMyCode = async () => {
    if (!myCode) return;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'WW Avatar Kodu', text: `Avatarım: ${myCode}` });
      } else {
        await navigator.clipboard.writeText(myCode);
        setCopied(myCode);
        setTimeout(() => setCopied(''), 1500);
      }
    } catch {}
  };

  const lbl = { fontSize:10, fontWeight:700, letterSpacing:'0.1em', color:'#475569', textTransform:'uppercase', marginBottom:8, display:'block' };

  return (
    <div style={{ flex:1, overflowY:'auto', padding:16, display:'flex', flexDirection:'column', gap:20 }}>
      <div>
        <span style={lbl}>İçe Aktar</span>
        <div style={{ display:'flex', gap:7 }}>
          <input value={input} onChange={e => setInput(e.target.value.replace(/[^a-zA-Z0-9]/g,'').toUpperCase().slice(0,6))}
            onKeyDown={e => e.key==='Enter' && !busy && input.length===6 && handleImport()}
            placeholder="UC3SN7" maxLength={6}
            style={{ flex:1, background:'rgba(0,0,0,0.5)', border:'1px solid rgba(255,255,255,0.12)', borderRadius:10, padding:'9px 13px', fontSize:16, fontFamily:'monospace', letterSpacing:'0.2em', color:'#e2e8f0', outline:'none' }} />
          <button onClick={handleImport} disabled={busy||input.length!==6}
            style={{ padding:'9px 16px', borderRadius:10, background:'#7c3aed', color:'#fff', fontSize:14, fontWeight:700, border:'none', cursor:'pointer', opacity:busy||input.length!==6?0.4:1 }}>
            {busy ? '⏳' : '→'}
          </button>
        </div>
        {msg && <p style={{ marginTop:6, fontSize:11, color:msg.type==='ok'?'#34d399':'#f87171' }}>{msg.type==='ok'?'✓':'✗'} {msg.text}</p>}
        <p style={{ marginTop:4, fontSize:10, color:'#334155' }}>WW oyun kodu (6 hane)</p>
      </div>
      <div>
        <span style={lbl}>Kod Üret</span>
        <p style={{ fontSize:10, color:'#334155', marginBottom:8 }}>⚠️ Kıyafet ve deri tonu seçili olmalı</p>
        <button onClick={handleGenerate} disabled={busy}
          style={{ width:'100%', padding:'10px 0', borderRadius:11, border:`1.5px solid ${busy?'rgba(124,58,237,0.2)':'rgba(124,58,237,0.5)'}`, background: busy ? 'rgba(124,58,237,0.05)' : 'rgba(124,58,237,0.12)', color:'#a78bfa', fontSize:13, fontWeight:700, cursor:busy?'default':'pointer', opacity:busy?0.6:1, transition:'all 0.15s' }}>
          {busy ? '⏳ alınıyor…' : '🔗 Paylaşım Kodu Üret'}
        </button>
        {myCode && (
          <div style={{ marginTop:10, display:'flex', alignItems:'center', gap:8, background:'rgba(0,0,0,0.5)', borderRadius:12, border:'1px solid rgba(124,58,237,0.35)', padding:'10px 14px' }}>
            <span style={{ flex:1, fontFamily:'monospace', fontSize:22, letterSpacing:'0.3em', color:'#fff', fontWeight:700 }}>{myCode}</span>
            <div style={{ display:'flex', flexDirection:'column', gap:4 }}>
              <button onClick={() => copy(myCode)} style={{ fontSize:11, color:'#475569', background:'none', border:'none', cursor:'pointer', fontWeight:600 }}>
                {copied===myCode ? '✓ Kopyalandı' : '📋 Kopyala'}
              </button>
              {navigator.share && (
                <button onClick={handleShareMyCode} style={{ fontSize:11, color:'#a78bfa', background:'none', border:'none', cursor:'pointer', fontWeight:600 }}>
                  🔗 Paylaş
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function CacheFooter({ onRefresh }) {
  const [meta, setMeta] = useState(null);
  useEffect(() => { getCacheMeta().then(setMeta); }, []);
  if (!meta) return null;
  return (
    <div style={{ flexShrink:0, display:'flex', alignItems:'center', gap:7, padding:'4px 12px', borderTop:'1px solid rgba(255,255,255,0.05)', fontSize:9, color:'#1e293b' }}>
      <span style={{ flex:1 }}>{meta.itemCount?.toLocaleString()||'—'} item · v{meta.itemsVersion?.slice(0,10)||'lokal'}</span>
      <button onClick={onRefresh} style={{ color:'#334155', background:'none', border:'none', cursor:'pointer', fontSize:9 }}>↺ Yenile</button>
    </div>
  );
}

function SlotButton({ active, onClick, title, variant='normal', children }) {
  const border = active ? (variant==='grave'?'#64748b':'#7c3aed') : 'rgba(255,255,255,0.08)';
  const bg     = active ? (variant==='grave'?'rgba(100,116,139,0.2)':'rgba(124,58,237,0.2)') : 'rgba(255,255,255,0.04)';
  return (
    <button onClick={onClick} title={title} style={{ width:44, height:44, borderRadius:11, flexShrink:0, border:`2px solid ${border}`, background:bg, cursor:'pointer', overflow:'hidden', display:'flex', alignItems:'center', justifyContent:'center', transition:'border-color 0.12s, background 0.12s' }}>
      {children}
    </button>
  );
}

// ─────────────────────────────────────────────────────────────
// Gardrop Listesi (ana ekran)
// ─────────────────────────────────────────────────────────────
function WardrobeList({ wardrobes, slots, slugMap, onSelect, onAdd, onDelete, onMove, onEdit, onExpand, userCoins, busy, SLOT_EXPAND_COST = 150 }) {
  return (
    <div style={{ height:'100dvh', display:'flex', flexDirection:'column', background:'#07070f', color:'#e2e8f0' }}>
      <div style={{ padding:'14px 16px 10px', borderBottom:'1px solid rgba(255,255,255,0.06)', display:'flex', alignItems:'center', gap:10, flexShrink:0 }}>
        <span style={{ fontSize:20 }}>👗</span>
        <div style={{ flex:1 }}>
          <p style={{ fontSize:16, fontWeight:800, color:'#e2e8f0' }}>Gardroplarım</p>
          <p style={{ fontSize:11, color:'#475569' }}>{wardrobes.length} / {slots} slot</p>
        </div>
        <button onClick={onAdd} disabled={busy || wardrobes.length >= slots}
          style={{ padding:'8px 16px', borderRadius:12, border:'none', background: wardrobes.length >= slots ? 'rgba(255,255,255,0.05)' : 'linear-gradient(135deg,#7c3aed,#a855f7)', color: wardrobes.length >= slots ? '#334155' : '#fff', fontSize:12, fontWeight:700, cursor: wardrobes.length >= slots ? 'default' : 'pointer' }}>
          ＋ Yeni
        </button>
      </div>

      <div style={{ flex:1, overflowY:'auto', padding:'12px 16px' }}>
        {wardrobes.length === 0 ? (
          <div style={{ display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:16, paddingTop:60 }}>
            <span style={{ fontSize:56, opacity:0.2 }}>👗</span>
            <p style={{ fontSize:14, color:'#334155', textAlign:'center' }}>Henüz gardrop yok.<br/>Yeni ekleyerek başla.</p>
            <button onClick={onAdd}
              style={{ padding:'11px 28px', borderRadius:14, border:'none', background:'linear-gradient(135deg,#7c3aed,#a855f7)', color:'#fff', fontSize:13, fontWeight:700, cursor:'pointer' }}>
              ＋ İlk Gardrobu Ekle
            </button>
          </div>
        ) : (
          <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
            {wardrobes.map((w, idx) => (
              <div key={w.id} onClick={() => onSelect(w)}
                style={{ display:'flex', alignItems:'center', gap:12, background: idx===0 ? 'rgba(124,58,237,0.08)' : 'rgba(255,255,255,0.02)', border:`1px solid ${idx===0 ? 'rgba(124,58,237,0.35)' : 'rgba(255,255,255,0.07)'}`, borderRadius:18, padding:'12px 14px', cursor:'pointer', transition:'all 0.15s' }}
                onMouseEnter={e => { e.currentTarget.style.borderColor = idx===0 ? 'rgba(124,58,237,0.6)' : 'rgba(255,255,255,0.15)'; }}
                onMouseLeave={e => { e.currentTarget.style.borderColor = idx===0 ? 'rgba(124,58,237,0.35)' : 'rgba(255,255,255,0.07)'; }}>
                <div style={{ width:56, height:72, position:'relative', flexShrink:0 }}>
                  <AvatarRender equippedItems={{...w.equippedItems, gravestoneId:null}} slugMap={slugMap} size={56} />
                </div>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ display:'flex', alignItems:'center', gap:6, marginBottom:3 }}>
                    {idx === 0 && <span style={{ fontSize:9, fontWeight:800, padding:'2px 7px', borderRadius:20, background:'rgba(124,58,237,0.2)', border:'1px solid rgba(124,58,237,0.4)', color:'#a78bfa' }}>AKTİF</span>}
                    <p style={{ fontSize:13, fontWeight:700, color:'#e2e8f0', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                      {w.name || `Gardrop ${idx + 1}`}
                    </p>
                  </div>
                  {(w.tags||[]).length > 0 && (
                    <div style={{ display:'flex', gap:4, flexWrap:'wrap' }}>
                      {w.tags.slice(0,3).map(t => (
                        <span key={t} style={{ fontSize:10, padding:'2px 7px', borderRadius:20, background:'rgba(100,116,139,0.12)', border:'1px solid rgba(100,116,139,0.25)', color:'#64748b' }}>#{t}</span>
                      ))}
                    </div>
                  )}
                </div>
                <div style={{ display:'flex', flexDirection:'column', gap:3, flexShrink:0 }} onClick={e => e.stopPropagation()}>
                  <button onClick={() => onMove(idx, -1)} disabled={idx===0}
                    style={{ width:26, height:26, borderRadius:7, border:'1px solid rgba(255,255,255,0.08)', background:'rgba(255,255,255,0.04)', color:idx===0?'#1e293b':'#94a3b8', fontSize:11, cursor:idx===0?'default':'pointer' }}>▲</button>
                  <button onClick={() => onMove(idx, 1)} disabled={idx===wardrobes.length-1}
                    style={{ width:26, height:26, borderRadius:7, border:'1px solid rgba(255,255,255,0.08)', background:'rgba(255,255,255,0.04)', color:idx===wardrobes.length-1?'#1e293b':'#94a3b8', fontSize:11, cursor:idx===wardrobes.length-1?'default':'pointer' }}>▼</button>
                </div>
                <div style={{ display:'flex', flexDirection:'column', gap:3, flexShrink:0 }} onClick={e => e.stopPropagation()}>
                  <button onClick={() => onEdit(w)}
                    style={{ width:30, height:30, borderRadius:'50%', background:'rgba(255,255,255,0.06)', border:'1px solid rgba(255,255,255,0.1)', color:'#94a3b8', fontSize:13, cursor:'pointer' }}>✏️</button>
                  <button onClick={() => onDelete(w.id)}
                    style={{ width:30, height:30, borderRadius:'50%', background:'rgba(239,68,68,0.06)', border:'1px solid rgba(239,68,68,0.2)', color:'#f87171', fontSize:13, cursor:'pointer' }}>🗑</button>
                </div>
              </div>
            ))}
          </div>
        )}

        {wardrobes.length >= slots && (
          <div style={{ marginTop:14, padding:'14px 16px', borderRadius:16, background:'rgba(124,58,237,0.06)', border:'1px solid rgba(124,58,237,0.2)', display:'flex', alignItems:'center', gap:12 }}>
            <div style={{ flex:1 }}>
              <p style={{ fontSize:13, fontWeight:700, color:'#e2e8f0', marginBottom:2 }}>Slot dolu ({slots}/{slots})</p>
              <p style={{ fontSize:11, color:'#475569' }}>+1 slot için {SLOT_EXPAND_COST} 🪙 harca</p>
            </div>
            <button onClick={onExpand} disabled={userCoins < SLOT_EXPAND_COST}
              style={{ padding:'9px 16px', borderRadius:12, border:'none', background: userCoins < SLOT_EXPAND_COST ? 'rgba(255,255,255,0.05)' : 'rgba(124,58,237,0.2)', color: userCoins < SLOT_EXPAND_COST ? '#334155' : '#a78bfa', fontSize:12, fontWeight:700, cursor:'pointer' }}>
              Genişlet
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// İsim/Tag düzenleme modalı
// ─────────────────────────────────────────────────────────────
function EditNameModal({ open, onClose, wardrobe, onSave, allTags }) {
  const [name,     setName]     = useState('');
  const [tags,     setTags]     = useState([]);
  const [tagInput, setTagInput] = useState('');
  const MAX_TAGS = 20;

  useEffect(() => {
    if (open && wardrobe) { setName(wardrobe.name || ''); setTags(wardrobe.tags || []); setTagInput(''); }
  }, [open, wardrobe]);

  const addTag = () => {
    const t = tagInput.trim().toLowerCase().replace(/\s+/g, '-');
    if (!t || tags.includes(t) || tags.length >= MAX_TAGS) return;
    setTags(p => [...p, t]); setTagInput('');
  };

  if (!open) return null;
  return (
    <div className="sheet" onClick={onClose} style={{ position:'fixed', inset:0, zIndex:9000, background:'rgba(0,0,0,0.7)', backdropFilter:'blur(5px)', display:'flex', alignItems:'flex-end', justifyContent:'center' }}>
      <div onClick={e => e.stopPropagation()} style={{ width:'100%', maxWidth:460, background:'#15151e', borderRadius:'20px 20px 0 0', border:'1px solid rgba(255,255,255,0.1)', maxHeight:'80vh', display:'flex', flexDirection:'column', animation:'slideUp 0.2s ease' }}>
        <style>{`@keyframes slideUp{from{transform:translateY(60px);opacity:0}to{transform:translateY(0);opacity:1}}`}</style>
        <div style={{ display:'flex', justifyContent:'center', padding:'10px 0 0' }}>
          <div style={{ width:36, height:4, borderRadius:2, background:'rgba(255,255,255,0.15)' }} />
        </div>
        <div style={{ display:'flex', alignItems:'center', padding:'10px 18px 14px' }}>
          <span style={{ flex:1, fontWeight:700, fontSize:15, color:'#e2e8f0' }}>✏️ Gardrop Düzenle</span>
          <button onClick={onClose} style={{ width:30, height:30, borderRadius:'50%', background:'rgba(255,255,255,0.08)', border:'none', color:'#94a3b8', cursor:'pointer' }}>✕</button>
        </div>
        <div style={{ flex:1, overflowY:'auto', padding:'0 18px 24px', display:'flex', flexDirection:'column', gap:16 }}>
          <div>
            <p style={{ fontSize:10, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:8 }}>İsim</p>
            <input value={name} onChange={e => setName(e.target.value.slice(0,30))} placeholder="Gardrop adı…"
              style={{ width:'100%', padding:'10px 13px', borderRadius:11, border:'1px solid rgba(255,255,255,0.1)', background:'rgba(255,255,255,0.05)', color:'#e2e8f0', fontSize:14, outline:'none', boxSizing:'border-box' }} />
          </div>
          <div>
            <div style={{ display:'flex', justifyContent:'space-between', marginBottom:8 }}>
              <p style={{ fontSize:10, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'0.1em' }}>Etiketler</p>
              <span style={{ fontSize:10, color:'#334155' }}>{tags.length} / {MAX_TAGS}</span>
            </div>
            <div style={{ display:'flex', gap:7 }}>
              <input value={tagInput} onChange={e => setTagInput(e.target.value.slice(0,20))}
                onKeyDown={e => { if (e.key==='Enter') { e.preventDefault(); addTag(); } }}
                placeholder="Etiket ekle…" disabled={tags.length >= MAX_TAGS}
                style={{ flex:1, padding:'9px 12px', borderRadius:10, border:'1px solid rgba(255,255,255,0.1)', background:'rgba(255,255,255,0.04)', color:'#e2e8f0', fontSize:13, outline:'none' }} />
              <button onClick={addTag} disabled={!tagInput.trim() || tags.length >= MAX_TAGS}
                style={{ padding:'9px 14px', borderRadius:10, border:'none', background:'rgba(124,58,237,0.2)', color:'#a78bfa', fontSize:13, fontWeight:700, cursor:'pointer' }}>+</button>
            </div>
            {allTags.filter(t => !tags.includes(t)).length > 0 && (
              <div style={{ marginTop:8 }}>
                <p style={{ fontSize:10, color:'#334155', marginBottom:5 }}>Mevcut etiketler:</p>
                <div style={{ display:'flex', flexWrap:'wrap', gap:5 }}>
                  {allTags.filter(t => !tags.includes(t)).slice(0,10).map(t => (
                    <button key={t} onClick={() => tags.length < MAX_TAGS && setTags(p => [...p, t])}
                      style={{ padding:'4px 10px', borderRadius:20, fontSize:11, border:'1px solid rgba(255,255,255,0.1)', background:'rgba(255,255,255,0.03)', color:'#64748b', cursor:'pointer' }}>
                      + {t}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {tags.length > 0 && (
              <div style={{ display:'flex', flexWrap:'wrap', gap:6, marginTop:10 }}>
                {tags.map(t => (
                  <div key={t} style={{ display:'flex', alignItems:'center', gap:5, padding:'4px 10px', borderRadius:20, background:'rgba(124,58,237,0.15)', border:'1px solid rgba(124,58,237,0.35)', fontSize:12, color:'#a78bfa' }}>
                    #{t}
                    <button onClick={() => setTags(p => p.filter(x => x !== t))} style={{ background:'none', border:'none', color:'#7c3aed', cursor:'pointer', fontSize:11, padding:0, lineHeight:1 }}>✕</button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <button onClick={() => onSave({ name:name.trim(), tags })}
            style={{ padding:'12px 0', borderRadius:13, border:'none', background:'linear-gradient(135deg,#7c3aed,#a855f7)', color:'#fff', fontSize:14, fontWeight:700, cursor:'pointer' }}>
            Kaydet
          </button>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Editör (tek gardrop için)
// ─────────────────────────────────────────────────────────────
export function WardrobeEditor({ wardrobe, onBack, onSave, slugMap, bpSlugMap, bpIdMap, typeGroups, backgrounds, itemsVersion, user, isFav, toggleFav, getFavIds, roomMode, onSuggestToOther, otherUid, onEquippedChange, onOutfitSetsOpen, onSwipeLeftToChat, onShareItemToChat, onShareAvatarToRoom, initialSlot, onInitialSlotConsumed, onBgChange }) {
  const [equipped,  setEquippedRaw] = useState({ ...DEFAULT_EQUIPPED, ...wardrobe.equippedItems });
  const [hist,      setHist]        = useState([{ ...DEFAULT_EQUIPPED, ...wardrobe.equippedItems }]);
  const [histIdx,   setHistIdx]     = useState(0);
  const [activeSlot,  setActiveSlot]  = useState(SLOTS[0].key);
  const [bottomTab,   setBottomTab]   = useState('items');

  // initialSlot: dışarıdan belirli bir slota atla (fav navigasyon)
  useEffect(() => {
    if (!initialSlot) return;
    const valid = SLOTS.find(s => s.key === initialSlot) || (initialSlot === 'gravestoneId' ? 'GRAVE' : null);
    if (valid) {
      setActiveSlot(initialSlot === 'gravestoneId' ? 'GRAVE' : initialSlot);
      setBottomTab('items');
    }
    onInitialSlotConsumed?.();
  }, [initialSlot]);
  const [bgMode,      setBgMode]      = useState('night');
  const [bgErr,       setBgErr]       = useState(false);
  const [selectedBgId,setSelectedBgId] = useState(null);
  const [dirty,       setDirty]       = useState(false);

  // Arka plan listesi yüklenince otomatik seç
  useEffect(() => {
    if (backgrounds.length > 0 && !selectedBgId) {
      const preferred = backgrounds.find(b => b.id === 'LOw') || backgrounds[0];
      setSelectedBgId(preferred.id);
      setBgErr(false);
    }
  }, [backgrounds, selectedBgId]);

  // selectedBgId değişince hata sıfırla
  useEffect(() => { setBgErr(false); }, [selectedBgId]);

  // roomMode: arka plan değişince dışarıya bildir
  useEffect(() => {
    if (!roomMode || !onBgChange) return;
    const bg = selectedBgId ? backgrounds.find(b => b.id === selectedBgId) : null;
    onBgChange({ bg, bgMode, bgColor, bgImageUrl: bg && !bgErr ? getBgUrl(bg, bgMode) : null });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedBgId, bgMode, bgErr, roomMode]);

  // roomMode: dışarıdan myEquipped değişince (undo/redo/giy) buraya yansıt
  const prevExternalRef = useRef(null);
  useEffect(() => {
    if (!roomMode) return;
    const eq = wardrobe.equippedItems;
    if (!eq) return;
    const key = JSON.stringify(eq);
    if (prevExternalRef.current === key) return;
    prevExternalRef.current = key;
    setEquippedRaw({ ...DEFAULT_EQUIPPED, ...eq });
  });

  const setEquipped = useCallback((updater) => {
    setEquippedRaw(prev => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      setHist(h => { const cut = h.slice(0, histIdx + 1); return [...cut, { ...next }].slice(-60); });
      setHistIdx(i => Math.min(i + 1, 59));
      setDirty(true);
      if (onEquippedChange) onEquippedChange(next);
      return next;
    });
  }, [histIdx, onEquippedChange]);

  const undo = useCallback(() => {
    if (histIdx <= 0) return;
    const ni = histIdx - 1; setHistIdx(ni); setEquippedRaw({ ...hist[ni] });
  }, [hist, histIdx]);

  const redo = useCallback(() => {
    if (histIdx >= hist.length - 1) return;
    const ni = histIdx + 1; setHistIdx(ni); setEquippedRaw({ ...hist[ni] });
  }, [hist, histIdx]);

  const handleBack = () => {
    onSave(equipped);
    onBack();
  };

  const isGrave = activeSlot === 'GRAVE';
  const isSkin  = activeSlot === 'SKIN';
  const activeSlotDef  = SLOTS.find(s => s.key === activeSlot) ?? null;
  const activeType     = isGrave ? 'GRAVESTONE' : (activeSlotDef?.type ?? null);
  const activeItems    = activeType ? (typeGroups[activeType] || []) : [];
  const activeValue    = isGrave ? equipped.gravestoneId : (activeSlot ? equipped[activeSlot] : null);
  const activeItem     = activeItems.find(x => x.id === activeValue) ?? null;
  const canRemove      = !NO_REMOVE_SLOTS.has(isGrave ? 'gravestoneId' : activeSlot);
  const activeItemType = isGrave ? 'GRAVESTONE' : (activeSlotDef ? SLOT_TO_TYPE[activeSlot] : null);

  const setSlotValue = (id) => { const key = isGrave ? 'gravestoneId' : activeSlot; if (!key) return; setEquipped(p => ({ ...p, [key]: id })); };
  const setSkin      = (n)  => setEquipped(p => ({ ...p, skinColor:n, bodyPaintSlug:`skin-${n}` }));

  const selectedBg = selectedBgId ? backgrounds.find(bg => bg.id === selectedBgId) : (backgrounds[0] ?? null);
  const getBgUrl = (bg, mode) => {
    if (!bg) return null;
    const night = bg.imageNight?.url ?? (typeof bg.imageNight === 'string' ? bg.imageNight : null) ?? bg.imageDay?.url ?? (typeof bg.imageDay === 'string' ? bg.imageDay : null) ?? null;
    const day   = bg.imageDay?.url ?? (typeof bg.imageDay === 'string' ? bg.imageDay : null) ?? bg.imageNight?.url ?? (typeof bg.imageNight === 'string' ? bg.imageNight : null) ?? null;
    return mode === 'night' ? night : day;
  };
  const bgImageUrl = selectedBg && !bgErr ? getBgUrl(selectedBg, bgMode) : null;
  const bgColor = selectedBg
    ? (bgMode==='night'
        ? (selectedBg.backgroundColorNight ?? selectedBg.backgroundColorDay ?? '#0d0d1a')
        : (selectedBg.backgroundColorDay ?? selectedBg.backgroundColorNight ?? '#0d0d1a'))
    : '#0d0d1a';

  const avatarSize     = Math.round(Math.min(window.innerHeight * 0.42, 340) * 0.88);
  const avatarEquipped = { ...equipped, gravestoneId: null };
  const tabLabel       = isGrave ? 'Mezar' : isSkin ? 'Deri' : (activeSlotDef?.label ?? 'İtem');

  return (
    <div className="wd-shell" style={{ height: roomMode ? '100%' : '100dvh', display:'flex', flexDirection:'column', overflow:'hidden', background:'#07070f', color:'#e2e8f0', userSelect:'none' }}>
      {/* Avatar alanı — room modunda gizli */}
      {!roomMode && (
      <div className="wd-stage" style={{ position:'relative', flex:'0 0 42vh', maxHeight:340, overflow:'hidden', background:'#0d0d1a', flexShrink:0 }}>
        <div style={{ position:'absolute', inset:0 }}>
          <div style={{ position:'absolute', inset:0, background:bgColor }} />
          {bgImageUrl && <img src={bgImageUrl} alt="" onError={() => setBgErr(true)} style={{ position:'absolute', inset:0, width:'100%', height:'100%', objectFit:'cover' }} />}
        </div>
        <div style={{ position:'absolute', top:10, left:10, display:'flex', gap:5, zIndex:20, alignItems:'center' }}>
          <button onClick={handleBack}
            style={{ padding:'5px 12px', borderRadius:18, background:'rgba(0,0,0,0.6)', border:'1px solid rgba(255,255,255,0.15)', color:'#e2e8f0', fontSize:11, fontWeight:700, cursor:'pointer', display:'flex', alignItems:'center', gap:5 }}>
            ← Geri {dirty && <span style={{ fontSize:9, color:'#4ade80' }}>●</span>}
          </button>
          <button onClick={undo} disabled={histIdx<=0}
            style={{ padding:'4px 10px', borderRadius:18, background:'rgba(0,0,0,0.6)', border:'1px solid rgba(255,255,255,0.12)', color:histIdx<=0?'#1e293b':'#94a3b8', fontSize:15, cursor:histIdx<=0?'default':'pointer' }}>↩</button>
          <button onClick={redo} disabled={histIdx>=hist.length-1}
            style={{ padding:'4px 10px', borderRadius:18, background:'rgba(0,0,0,0.6)', border:'1px solid rgba(255,255,255,0.12)', color:histIdx>=hist.length-1?'#1e293b':'#94a3b8', fontSize:15, cursor:histIdx>=hist.length-1?'default':'pointer' }}>↪</button>
        </div>
        <div style={{ position:'absolute', top:10, right:10, display:'flex', gap:6, zIndex:20, alignItems:'center' }}>
          <button onClick={() => { setBgMode(m => m==='night'?'day':'night'); setBgErr(false); }}
            style={{ width:36, height:36, borderRadius:'50%', background:'rgba(0,0,0,0.6)', border:'1px solid rgba(255,255,255,0.15)', fontSize:16, cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center' }}>
            {bgMode==='night'?'🌙':'☀️'}
          </button>
        </div>
        <div style={{ position:'absolute', top:10, left:'50%', transform:'translateX(-50%)', zIndex:20 }}>
          <p style={{ fontSize:11, fontWeight:700, color:'rgba(255,255,255,0.5)', textAlign:'center', whiteSpace:'nowrap' }}>
            {wardrobe.name || `Gardrop`}
          </p>
        </div>
        <div className="stage-avatar" style={{ position:'absolute', bottom:0, left:'50%', transform:'translateX(-50%)', zIndex:10 }}>
          {isGrave
            ? <AvatarRender equippedItems={equipped} slugMap={slugMap} size={avatarSize} onlyGrave />
            : <AvatarRender equippedItems={avatarEquipped} slugMap={slugMap} size={avatarSize} />
          }
        </div>
      </div>
      )}

      {/* Alt panel */}
      <div className="wd-panel" style={{ flex:1, display:'flex', flexDirection:'column', minHeight:0, background:'#111118', borderTop: roomMode ? 'none' : '2px solid rgba(255,255,255,0.07)' }}>
        {/* Tab bar */}
        <div style={{ display:'flex', flexShrink:0, borderBottom:'1px solid rgba(255,255,255,0.06)', overflowX:'auto' }}>
          {[['items',tabLabel],['detail','Detay'],['code','Kod'],...(roomMode ? [] : [['presets','Setler']])].map(([id,lbl]) => (
            <button key={id} onClick={() => setBottomTab(id)} style={{ flex:1, minWidth:55, padding:'10px 0', fontSize:11, fontWeight:700, letterSpacing:'0.06em', textTransform:'uppercase', border:'none', background:'none', cursor:'pointer', whiteSpace:'nowrap', color:bottomTab===id?'#a78bfa':'#334155', borderBottom:bottomTab===id?'2px solid #7c3aed':'2px solid transparent', transition:'color 0.12s' }}>{lbl}</button>
          ))}
          {roomMode && onShareAvatarToRoom && (
            <button onClick={onShareAvatarToRoom}
              title="Avatarını sohbete paylaş"
              style={{ padding:'10px 14px', fontSize:16, border:'none', background:'none', cursor:'pointer', color:'#a78bfa', flexShrink:0, borderBottom:'2px solid transparent' }}>
              👤
            </button>
          )}
        </div>

        {/* Slot bar */}
        {bottomTab === 'items' && (
          <div style={{ display:'flex', flexShrink:0, overflowX:'auto', padding:'5px 7px', gap:4, borderBottom:'1px solid rgba(255,255,255,0.05)', alignItems:'center' }}>
            <SlotButton active={isSkin} onClick={() => setActiveSlot('SKIN')} title="Deri Tonu">
              <div style={{ width:28, height:28, borderRadius:'50%', background:SKIN_COLOR_HEX[equipped.skinColor]||'#F5C28A', border:'1px solid rgba(255,255,255,0.2)' }} />
            </SlotButton>
            {SLOTS.map(slot => {
              const id    = equipped[slot.key];
              const slug  = id ? (slugMap[id]??null) : null;
              const thumb = slug ? getThumbnailUrl(slug) : null;
              return (
                <SlotButton key={slot.key} active={activeSlot===slot.key} onClick={() => setActiveSlot(slot.key)} title={slot.label}>
                  {thumb
                    ? <img src={thumb} alt="" style={{ width:'90%', height:'90%', objectFit:'contain' }} onError={e=>{e.target.style.display='none';}} />
                    : <span style={{ fontSize:18, opacity:0.3 }}>{slot.emoji}</span>
                  }
                </SlotButton>
              );
            })}
            <div style={{ width:1, background:'rgba(255,255,255,0.08)', margin:'4px 2px', alignSelf:'stretch', flexShrink:0 }} />
            {(() => {
              const bgThumb = selectedBg
                ? (() => {
                    const getNightUrl = (bg) =>
                      bg.imageNightSmall?.url ?? bg.imageNight?.url ??
                      bg.imageNightSmall ?? (typeof bg.imageNight === 'string' ? bg.imageNight : null) ??
                      bg.imageDaySmall?.url ?? bg.imageDay?.url ?? null;
                    const getDayUrl = (bg) =>
                      bg.imageDaySmall?.url ?? bg.imageDay?.url ??
                      bg.imageDaySmall ?? (typeof bg.imageDay === 'string' ? bg.imageDay : null) ??
                      bg.imageNightSmall?.url ?? bg.imageNight?.url ?? null;
                    return bgMode==='night' ? getNightUrl(selectedBg) : getDayUrl(selectedBg);
                  })()
                : null;
              return (
                <SlotButton active={activeSlot==='BACKGROUND'} onClick={() => setActiveSlot('BACKGROUND')} title="Arkaplan">
                  {selectedBgId
                    ? <div style={{ width:'100%', height:'100%', borderRadius:7, overflow:'hidden', background:bgColor, position:'relative' }}>
                        {bgThumb && <img src={bgThumb} alt="" style={{ width:'100%', height:'100%', objectFit:'cover' }} onError={e=>{e.target.style.display='none';}} />}
                      </div>
                    : <span style={{ fontSize:18, opacity:0.3 }}>🌄</span>
                  }
                </SlotButton>
              );
            })()}
            <div style={{ width:1, background:'rgba(255,255,255,0.08)', margin:'4px 2px', alignSelf:'stretch', flexShrink:0 }} />
            {(() => {
              const id    = equipped.gravestoneId;
              const slug  = id ? (slugMap[id]??null) : null;
              const thumb = slug ? getThumbnailUrl(slug) : null;
              return (
                <SlotButton active={isGrave} variant="grave" onClick={() => setActiveSlot(isGrave?SLOTS[0].key:'GRAVE')} title="Mezar Taşı">
                  {thumb
                    ? <img src={thumb} alt="" style={{ width:'90%', height:'90%', objectFit:'contain' }} onError={e=>{e.target.style.display='none';}} />
                    : <span style={{ fontSize:18, opacity:0.3 }}>🪦</span>
                  }
                </SlotButton>
              );
            })()}
          </div>
        )}

        {/* İtem sekmesi içeriği */}
        {bottomTab === 'items' && (
          <div style={{ flex:1, overflow:'hidden', display:'flex', flexDirection:'column', minHeight:0 }}>
            {isSkin && (
              <div style={{ padding:'12px 14px', overflowY:'auto', flex:1 }}>
                <p style={{ fontSize:10, fontWeight:700, color:'#334155', textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:12 }}>Deri Tonu</p>
                <div className="thumb-grid" style={{ display:'grid', gridTemplateColumns:'repeat(4,1fr)', gap:10 }}>
                  {SKIN_COLORS.map(n => (
                    <button key={n} onClick={() => setSkin(n)} style={{ aspectRatio:'1', borderRadius:12, background:SKIN_COLOR_HEX[n], border:`2px solid ${equipped.skinColor===n?'#fff':'transparent'}`, transform:equipped.skinColor===n?'scale(0.88)':'scale(1)', cursor:'pointer', transition:'all 0.12s' }} />
                  ))}
                </div>
              </div>
            )}
            {activeSlot==='BACKGROUND' && !isSkin && (
              <div style={{ flex:1, overflow:'hidden', display:'flex', flexDirection:'column', minHeight:0 }}>
                <div style={{ display:'flex', alignItems:'center', gap:8, padding:'6px 10px', borderBottom:'1px solid rgba(255,255,255,0.05)', flexShrink:0 }}>
                  <span style={{ flex:1, fontSize:11, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'0.08em' }}>Arkaplan</span>
                  <button onClick={() => { setBgMode(m => m==='night'?'day':'night'); setBgErr(false); }}
                    style={{ padding:'4px 10px', borderRadius:8, fontSize:11, border:'1px solid rgba(255,255,255,0.09)', background:'rgba(255,255,255,0.04)', color:'#94a3b8', cursor:'pointer' }}>
                    {bgMode==='night'?'🌙 Gece':'☀️ Gündüz'}
                  </button>
                  <span style={{ fontSize:10, color:'#334155' }}>{backgrounds.length}</span>
                </div>
                <div style={{ flex:1, overflowY:'auto', padding:'8px 10px' }}>
                  <div className="thumb-grid" style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:7 }}>
                    {backgrounds.map(bg => {
                      // API'nin farklı field formatlarını destekle
                      const getNightUrl = (bg) =>
                        bg.imageNightSmall?.url ?? bg.imageNight?.url ??
                        bg.imageNightSmall ?? (typeof bg.imageNight === 'string' ? bg.imageNight : null) ??
                        bg.imageDaySmall?.url ?? bg.imageDay?.url ??
                        bg.imageDaySmall ?? (typeof bg.imageDay === 'string' ? bg.imageDay : null) ?? null;
                      const getDayUrl = (bg) =>
                        bg.imageDaySmall?.url ?? bg.imageDay?.url ??
                        bg.imageDaySmall ?? (typeof bg.imageDay === 'string' ? bg.imageDay : null) ??
                        bg.imageNightSmall?.url ?? bg.imageNight?.url ??
                        bg.imageNightSmall ?? (typeof bg.imageNight === 'string' ? bg.imageNight : null) ?? null;
                      const thumb = bgMode==='night' ? getNightUrl(bg) : getDayUrl(bg);
                      const color = bgMode==='night' ? (bg.backgroundColorNight??'#0d0d1a') : (bg.backgroundColorDay??'#0d0d1a');
                      const sel   = selectedBgId===bg.id;
                      const rar   = bg.rarity||'COMMON';
                      return (
                        <button key={bg.id} onClick={() => setSelectedBgId(bg.id)}
                          style={{ aspectRatio:'4/3', borderRadius:10, overflow:'hidden', position:'relative', border:`2px solid ${sel?'#7c3aed':(RARITY_BORDER[rar]||'rgba(255,255,255,0.08)')}`, background:color, cursor:'pointer', transition:'all 0.12s', boxShadow:sel?'0 0 12px rgba(124,58,237,0.5)':(RARITY_GLOW[rar]||'none') }}>
                          {thumb && <img src={thumb} alt="" style={{ position:'absolute', inset:0, width:'100%', height:'100%', objectFit:'cover' }} onError={e=>{e.target.style.display='none';}} />}
                          {sel && <span style={{ position:'absolute', top:3, left:4, fontSize:9, color:'#a78bfa', fontWeight:700, zIndex:10 }}>✓</span>}
                          <span style={{ position:'absolute', bottom:2, right:3, fontSize:7, fontWeight:800, color:RARITY_COLOR[rar]||'#64748b', zIndex:10, textShadow:'0 1px 3px rgba(0,0,0,0.9)' }}>{RARITY_LABEL[rar]}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
            {!isSkin && activeSlot!==null && activeSlot!=='BACKGROUND' && (
              <div style={{ flex:1, overflow:'hidden', minHeight:0 }}>
                <ItemGrid items={activeItems} selectedId={activeValue} onSelect={setSlotValue}
                  onRemove={() => setSlotValue(null)} resetKey={activeSlot} canRemove={canRemove}
                  itemType={activeItemType} isFav={isFav} onToggleFav={user ? toggleFav : null} getFavIds={getFavIds}
                  onShareItem={
                    roomMode && otherUid && onSuggestToOther
                      ? (itemId, slug) => onSuggestToOther(isGrave ? 'gravestoneId' : activeSlot, itemId, slug, activeSlotDef?.label || 'Mezar')
                      : onShareItemToChat
                        ? (itemId, slug) => onShareItemToChat(isGrave ? 'gravestoneId' : activeSlot, itemId, slug, activeSlotDef?.label || activeSlot)
                        : null
                  }
                  onSwipeLeft={onSwipeLeftToChat || null}
                />
              </div>
            )}
          </div>
        )}

        {bottomTab === 'detail'  && <DetailPanel item={activeItem} onRemove={() => setSlotValue(null)} canRemove={canRemove && !!activeValue} />}
        {!roomMode && bottomTab === 'presets' && <PresetsPanel setEquipped={setEquipped} typeGroups={typeGroups} />}
        {bottomTab === 'code'    && <CodePanel equipped={equipped} setEquipped={setEquipped} bpSlugMap={bpSlugMap} bpIdMap={bpIdMap} />}

        {!roomMode && <CacheFooter onRefresh={() => {}} />}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// ANA BİLEŞEN
// ─────────────────────────────────────────────────────────────
export default function Wardrobe({ onEquippedChange, initialEquipped, userDoc, coins }) {
  const { user, itemsVersion } = useAuth();
  const { isFav, toggleFav, getFavIds } = useFavorites(user);

  const [loadState,   setLoadState]   = useState('idle');
  const [loadMsg,     setLoadMsg]     = useState('');
  const [loadPct,     setLoadPct]     = useState(0);
  const [error,       setError]       = useState(null);
  const [slugMap,     setSlugMap]     = useState({});
  const [bpSlugMap,   setBpSlugMap]   = useState({});
  const [bpIdMap,     setBpIdMap]     = useState({});
  const [typeGroups,  setTypeGroups]  = useState({});
  const [backgrounds, setBackgrounds] = useState([]);

  const [wardrobes,     setWardrobes]     = useState([]);
  const [wardrobeSlots, setWardrobeSlots] = useState(2);
  const [selectedWardrobe, setSelectedWardrobe] = useState(null);
  const [editModal,     setEditModal]     = useState(null);
  const [toast,         setToast]         = useState(null);
  const [busy,          setBusy]          = useState(false);

  const SLOT_EXPAND_COST = 150;
  const ready = loadState === 'ready';

  const showToast = (msg, ok = true) => { setToast({ msg, ok }); setTimeout(() => setToast(null), 3000); };

  const doLoad = useCallback(async (force = false) => {
    setLoadState('loading'); setError(null);
    try {
      const fn = force ? forceRefresh : loadItems;
      const { avatarItems, bodyPaints, backgrounds: bgs } = await fn(
        (pct, msg) => { setLoadPct(pct); setLoadMsg(msg); },
        itemsVersion
      );
      setSlugMap(buildSlugMap(avatarItems));
      setBpSlugMap(buildBodyPaintSlugMap(bodyPaints));
      setBpIdMap(buildBodyPaintIdMap(bodyPaints));
      setBackgrounds(bgs || []);
      setTypeGroups(groupItemsByType(avatarItems));
      setLoadState('ready');
    } catch (e) { setError(e.message); setLoadState('error'); }
  }, [itemsVersion]);

  useEffect(() => { doLoad(); }, [doLoad]);

  useEffect(() => {
    if (!userDoc) return;
    const dbWardrobes = userDoc.wardrobes || [];
    if (dbWardrobes.length === 0 && initialEquipped) {
      const defaultWardrobe = {
        id:           genId(),
        name:         'Varsayılan',
        tags:         [],
        equippedItems: { ...DEFAULT_EQUIPPED, ...initialEquipped },
        createdAt:    Date.now(),
        order:        0,
      };
      setWardrobes([defaultWardrobe]);
    } else {
      setWardrobes(dbWardrobes);
    }
    setWardrobeSlots(userDoc.wardrobeSlots || 2);
  }, [userDoc]);

  const wardrobesRef = useRef(wardrobes);
  const selectedWardrobeRef = useRef(selectedWardrobe);
  useEffect(() => { wardrobesRef.current = wardrobes; }, [wardrobes]);
  useEffect(() => { selectedWardrobeRef.current = selectedWardrobe; }, [selectedWardrobe]);

  const saveToFS = async (newWardrobes, newSlots) => {
    if (!user) return;
    try {
      await updateDoc(doc(db, 'users', user.uid), {
        wardrobes:     newWardrobes ?? wardrobesRef.current,
        wardrobeSlots: newSlots     ?? wardrobeSlots,
      });
    } catch {}
  };

  const handleSelectWardrobe = (w) => { setSelectedWardrobe(w); };
  const handleEditorBack = () => { setSelectedWardrobe(null); };

  const handleEditorSave = (newEquipped) => {
    const cur = wardrobesRef.current;
    const sel = selectedWardrobeRef.current;
    if (!sel) return;
    const updated = cur.map(w =>
      w.id === sel.id ? { ...w, equippedItems: newEquipped } : w
    );
    setWardrobes(updated);
    setSelectedWardrobe(prev => prev ? { ...prev, equippedItems: newEquipped } : prev);
    saveToFS(updated);
    if (sel.id === cur[0]?.id) {
      onEquippedChange?.(newEquipped);
    }
  };

  const handleAddWardrobe = () => {
    if (wardrobes.length >= wardrobeSlots) return;
    const newW = {
      id:           genId(),
      name:         '',
      tags:         [],
      equippedItems: { ...DEFAULT_EQUIPPED },
      createdAt:    Date.now(),
      order:        wardrobes.length,
    };
    const next = [...wardrobes, newW];
    setWardrobes(next);
    saveToFS(next);
    setSelectedWardrobe(newW);
  };

  const handleDeleteWardrobe = async (id) => {
    const next = wardrobes.filter(w => w.id !== id).map((w, i) => ({ ...w, order: i }));
    setWardrobes(next);
    await saveToFS(next);
    showToast('Gardrop silindi');
  };

  const handleMoveWardrobe = async (idx, dir) => {
    const next = [...wardrobes];
    const swap = idx + dir;
    if (swap < 0 || swap >= next.length) return;
    [next[idx], next[swap]] = [next[swap], next[idx]];
    next.forEach((w, i) => (w.order = i));
    setWardrobes(next);
    await saveToFS(next);
    if (next[0]) onEquippedChange?.(next[0].equippedItems);
  };

  const handleEditSave = async (data) => {
    const next = wardrobes.map(w => w.id === editModal.id ? { ...w, ...data } : w);
    setWardrobes(next);
    setEditModal(null);
    await saveToFS(next);
    showToast('Güncellendi ✓');
  };

  const handleExpandSlots = async () => {
    const userCoins = userDoc?.coins ?? 0;
    if (userCoins < SLOT_EXPAND_COST) { showToast(`Yetersiz altın (${SLOT_EXPAND_COST} 🪙 gerekli)`, false); return; }
    setBusy(true);
    try {
      await updateDoc(doc(db, 'users', user.uid), {
        wardrobeSlots: wardrobeSlots + 1,
        coins:         userCoins - SLOT_EXPAND_COST,
      });
      setWardrobeSlots(p => p + 1);
      showToast(`Slot genişletildi!`);
    } catch (e) { showToast(e.message, false); }
    finally { setBusy(false); }
  };

  const allTags = [...new Set(wardrobes.flatMap(w => w.tags || []))];

  if (loadState === 'loading') return (
    <div style={{ minHeight:'100vh', display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:18, background:'#07070f' }}>
      <span style={{ fontSize:48 }}>🎭</span>
      <div style={{ textAlign:'center' }}>
        <p style={{ color:'#fff', fontWeight:700, fontSize:14, marginBottom:4 }}>{loadMsg||'Hazırlanıyor…'}</p>
        <p style={{ color:'#334155', fontSize:11 }}>Item kataloğu yükleniyor</p>
      </div>
      <div style={{ width:220, height:4, background:'rgba(255,255,255,0.08)', borderRadius:99, overflow:'hidden' }}>
        <div style={{ height:'100%', background:'linear-gradient(90deg,#7c3aed,#a855f7)', borderRadius:99, width:`${loadPct}%`, transition:'width 0.3s' }} />
      </div>
      <p style={{ fontSize:10, color:'#334155' }}>{loadPct}%</p>
    </div>
  );

  if (loadState === 'error') return (
    <div style={{ minHeight:'100vh', display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:14, background:'#07070f' }}>
      <span style={{ fontSize:40 }}>⚠️</span>
      <p style={{ color:'#f87171', fontSize:13, maxWidth:280, textAlign:'center' }}>{error}</p>
      <button onClick={() => doLoad()} style={{ padding:'8px 22px', borderRadius:12, background:'#7c3aed', color:'#fff', fontSize:13, fontWeight:700, border:'none', cursor:'pointer' }}>Tekrar Dene</button>
    </div>
  );

  return (
    <div style={{ minHeight:'100dvh', background:'#07070f' }}>
      {toast && (
        <div style={{ position:'fixed', top:70, right:16, zIndex:9999, padding:'10px 18px', borderRadius:12, fontSize:13, fontWeight:700, background:toast.ok?'rgba(34,197,94,0.15)':'rgba(239,68,68,0.15)', border:`1px solid ${toast.ok?'rgba(34,197,94,0.4)':'rgba(239,68,68,0.4)'}`, color:toast.ok?'#4ade80':'#f87171', boxShadow:'0 4px 20px rgba(0,0,0,0.4)' }}>{toast.msg}</div>
      )}

      <EditNameModal open={!!editModal} onClose={() => setEditModal(null)} wardrobe={editModal} onSave={handleEditSave} allTags={allTags} />

      {selectedWardrobe ? (
        <WardrobeEditor
          wardrobe={selectedWardrobe}
          onBack={handleEditorBack}
          onSave={handleEditorSave}
          slugMap={slugMap}
          bpSlugMap={bpSlugMap}
          bpIdMap={bpIdMap}
          typeGroups={typeGroups}
          backgrounds={backgrounds}
          itemsVersion={itemsVersion}
          user={user}
          isFav={isFav}
          toggleFav={toggleFav}
          getFavIds={getFavIds}
        />
      ) : (
        <WardrobeList
          wardrobes={wardrobes}
          slots={wardrobeSlots}
          slugMap={slugMap}
          onSelect={handleSelectWardrobe}
          onAdd={handleAddWardrobe}
          onDelete={handleDeleteWardrobe}
          onMove={handleMoveWardrobe}
          onEdit={(w) => setEditModal(w)}
          onExpand={handleExpandSlots}
          userCoins={userDoc?.coins ?? 0}
          busy={busy}
          SLOT_EXPAND_COST={SLOT_EXPAND_COST}
        />
      )}
    </div>
  );
}