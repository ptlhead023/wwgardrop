import { useState, useEffect, useRef, useCallback } from 'react';
import {
  collection, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc,
  onSnapshot, query, orderBy, serverTimestamp, where, limit,
  runTransaction,
} from 'firebase/firestore';
import { db } from './firebase';
import { useAuth } from './App';
import AvatarRender from './AvatarRender';
import { WardrobeEditor, useFavorites } from './Wardrobe';
import { loadItems } from './ItemCache';
import {
  buildSlugMap, buildBodyPaintSlugMap, buildBodyPaintIdMap,
  groupItemsByType, getThumbnailUrl,
  DEFAULT_EQUIPPED,
} from './utils';

function guardedSnapshot(buildQuery, onData, onErr) {
  let unsub = null; let cancelled = false;
  const t = setTimeout(() => {
    if (cancelled) return;
    unsub = onSnapshot(buildQuery(), onData, onErr || (() => {}));
  }, 0);
  return () => { cancelled = true; clearTimeout(t); if (unsub) unsub(); };
}

const ROOM_COST = 10;
const ROOM_COST_PRIVATE = 25;
const HEARTBEAT_MS = 20000;
const HOLD_MS = 4000;

function timeAgo(ts) {
  if (!ts) return '';
  const diff = Date.now() - (ts.toMillis ? ts.toMillis() : ts);
  if (diff < 60000) return 'Az önce';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} dk`;
  return `${Math.floor(diff / 3600000)} sa`;
}

function hashPassword(pw) {
  let h = 0;
  for (let i = 0; i < pw.length; i++) h = (Math.imul(31, h) + pw.charCodeAt(i)) | 0;
  return h.toString(16);
}

function Toast({ msg, ok }) {
  return (
    <div style={{ position:'fixed', top:70, left:'50%', transform:'translateX(-50%)', zIndex:9999, padding:'10px 20px', borderRadius:14, background:ok?'rgba(34,197,94,0.15)':'rgba(239,68,68,0.15)', border:`1px solid ${ok?'rgba(34,197,94,0.4)':'rgba(239,68,68,0.4)'}`, color:ok?'#4ade80':'#f87171', fontSize:13, fontWeight:600, pointerEvents:'none', whiteSpace:'nowrap', boxShadow:'0 4px 20px rgba(0,0,0,0.4)' }}>{msg}</div>
  );
}

function CreateRoomModal({ onClose, onCreated, coins, userDoc, user }) {
  const [isPrivate, setIsPrivate] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const cost = isPrivate ? ROOM_COST_PRIVATE : ROOM_COST;
  const canAfford = (coins ?? 0) >= cost;
  const create = async () => {
    if (!canAfford) { setErr(`Yetersiz altın (${cost} gerekli)`); return; }
    if (isPrivate && password.trim().length < 4) { setErr('Şifre en az 4 karakter olmalı'); return; }
    setBusy(true);
    try {
      const roomRef = await addDoc(collection(db, 'rooms'), {
        ownerId: user.uid, ownerName: userDoc?.displayName || `user#${user.uid.slice(-4)}`,
        participantId: null, participantName: null,
        isActive: true, isPrivate, passwordHash: isPrivate ? hashPassword(password.trim()) : null,
        type: 'design', createdAt: serverTimestamp(), lastActivity: serverTimestamp(),
      });
      await updateDoc(doc(db, 'users', user.uid), { coins: (coins ?? 0) - cost });
      onCreated(roomRef.id);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div onClick={onClose} style={{ position:'fixed', inset:0, zIndex:9000, background:'rgba(0,0,0,0.75)', backdropFilter:'blur(6px)', display:'flex', alignItems:'flex-end', justifyContent:'center' }}>
      <div onClick={e=>e.stopPropagation()} style={{ width:'100%', maxWidth:420, background:'#13131f', borderRadius:'20px 20px 0 0', border:'1px solid rgba(255,255,255,0.1)', padding:'28px 24px 40px', display:'flex', flexDirection:'column', gap:18 }}>
        <div style={{ width:36, height:4, borderRadius:2, background:'rgba(255,255,255,0.15)', margin:'0 auto -8px' }} />
        <p style={{ fontSize:18, fontWeight:800, color:'#e2e8f0', textAlign:'center' }}>🎨 Oda Kur</p>
        <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
          {[{val:false,label:'Açık Oda',desc:`${ROOM_COST} 🪙`,icon:'🌐'},{val:true,label:'Şifreli Oda',desc:`${ROOM_COST_PRIVATE} 🪙`,icon:'🔒'}].map(opt=>(
            <button key={String(opt.val)} onClick={()=>setIsPrivate(opt.val)} style={{ display:'flex', alignItems:'center', gap:12, padding:'13px 16px', borderRadius:14, border:`2px solid ${isPrivate===opt.val?'#7c3aed':'rgba(255,255,255,0.08)'}`, background:isPrivate===opt.val?'rgba(124,58,237,0.15)':'rgba(255,255,255,0.03)', cursor:'pointer', textAlign:'left' }}>
              <span style={{ fontSize:22 }}>{opt.icon}</span>
              <div style={{ flex:1 }}><p style={{ fontSize:13, fontWeight:700, color:'#e2e8f0' }}>{opt.label}</p></div>
              <span style={{ fontSize:13, fontWeight:700, color:'#fbbf24' }}>{opt.desc}</span>
            </button>
          ))}
        </div>
        {isPrivate && <input value={password} onChange={e=>{setPassword(e.target.value);setErr('');}} placeholder="Şifre (min 4 karakter)" type="password" style={{ padding:'12px 14px', borderRadius:12, border:`1.5px solid ${err?'rgba(239,68,68,0.5)':'rgba(255,255,255,0.12)'}`, background:'rgba(255,255,255,0.04)', color:'#e2e8f0', fontSize:14, outline:'none' }} />}
        {err && <p style={{ fontSize:12, color:'#f87171', textAlign:'center' }}>{err}</p>}
        <div style={{ background:'rgba(234,179,8,0.08)', border:'1px solid rgba(234,179,8,0.2)', borderRadius:12, padding:'10px 14px', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
          <span style={{ fontSize:13, color:'#94a3b8' }}>Mevcut: <strong style={{ color:'#fbbf24' }}>🪙 {coins??0}</strong></span>
          <span style={{ fontSize:13, color:canAfford?'#4ade80':'#f87171', fontWeight:700 }}>{canAfford?`Bakiye: 🪙 ${(coins??0)-cost}`:'Yetersiz altın'}</span>
        </div>
        <button onClick={create} disabled={busy||!canAfford} style={{ padding:'14px 0', borderRadius:14, border:'none', background:canAfford?'linear-gradient(135deg,#7c3aed,#a855f7)':'rgba(255,255,255,0.06)', color:canAfford?'#fff':'#334155', fontSize:14, fontWeight:700, cursor:canAfford?'pointer':'default' }}>
          {busy?'Oluşturuluyor…':`Odayı Kur — ${cost} 🪙`}
        </button>
      </div>
    </div>
  );
}

function PasswordModal({ onClose, onSubmit }) {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  return (
    <div onClick={onClose} style={{ position:'fixed', inset:0, zIndex:9100, background:'rgba(0,0,0,0.8)', backdropFilter:'blur(6px)', display:'flex', alignItems:'center', justifyContent:'center', padding:20 }}>
      <div onClick={e=>e.stopPropagation()} style={{ width:'100%', maxWidth:340, background:'#13131f', border:'1px solid rgba(255,255,255,0.1)', borderRadius:20, padding:'28px 24px', display:'flex', flexDirection:'column', gap:14 }}>
        <p style={{ fontSize:16, fontWeight:800, color:'#e2e8f0', textAlign:'center' }}>🔒 Şifre Gir</p>
        <input value={pw} onChange={e=>{setPw(e.target.value);setErr('');}} type="password" placeholder="Oda şifresi"
          onKeyDown={e=>e.key==='Enter'&&onSubmit(pw,setErr)}
          style={{ padding:'12px 14px', borderRadius:12, border:`1.5px solid ${err?'rgba(239,68,68,0.5)':'rgba(255,255,255,0.12)'}`, background:'rgba(255,255,255,0.04)', color:'#e2e8f0', fontSize:14, outline:'none' }} />
        {err && <p style={{ fontSize:12, color:'#f87171', textAlign:'center' }}>{err}</p>}
        <button onClick={()=>onSubmit(pw,setErr)} style={{ padding:'12px 0', borderRadius:12, border:'none', background:'linear-gradient(135deg,#7c3aed,#a855f7)', color:'#fff', fontSize:14, fontWeight:700, cursor:'pointer' }}>Gir →</button>
      </div>
    </div>
  );
}

export function RoomBanner({ roomId, onEnter, onLeave }) {
  return (
    <div style={{ margin:'10px 16px 0', padding:'14px 16px', borderRadius:18, background:'rgba(124,58,237,0.1)', border:'1px solid rgba(124,58,237,0.3)', display:'flex', alignItems:'center', gap:12 }}>
      <span style={{ fontSize:22 }}>🎨</span>
      <div style={{ flex:1 }}>
        <p style={{ fontSize:13, fontWeight:700, color:'#e2e8f0', marginBottom:2 }}>Aktif odadasın</p>
        <p style={{ fontSize:11, color:'#a78bfa' }}>#{roomId?.slice(0,6)}</p>
      </div>
      <button onClick={onEnter} style={{ padding:'7px 14px', borderRadius:10, border:'none', background:'rgba(124,58,237,0.3)', color:'#a78bfa', fontSize:12, fontWeight:700, cursor:'pointer' }}>Geri Dön →</button>
      <button onClick={onLeave} style={{ padding:'7px 12px', borderRadius:10, border:'1px solid rgba(239,68,68,0.3)', background:'rgba(239,68,68,0.08)', color:'#f87171', fontSize:12, cursor:'pointer' }}>Çık</button>
    </div>
  );
}

function RadioComingSoon() {
  return (
    <div style={{ flex:1, display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:16, padding:'40px 24px' }}>
      <div style={{ width:72, height:72, borderRadius:24, background:'rgba(124,58,237,0.1)', border:'1px solid rgba(124,58,237,0.2)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:32 }}>🎵</div>
      <p style={{ fontSize:13, color:'#475569', lineHeight:1.6, maxWidth:260, textAlign:'center' }}>radyoyu henüz yazamadım ikragomutanım.</p>
    </div>
  );
}

function AddToWardrobeModal({ onClose, currentEquipped, wardrobes, onAdd }) {
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const handleAdd = async () => {
    if (selectedSlot === null) return;
    setBusy(true);
    await onAdd(selectedSlot, currentEquipped);
    setBusy(false);
    setDone(true);
    setTimeout(onClose, 1200);
  };
  return (
    <div onClick={onClose} style={{ position:'fixed', inset:0, zIndex:9200, background:'rgba(0,0,0,0.8)', backdropFilter:'blur(8px)', display:'flex', alignItems:'flex-end', justifyContent:'center' }}>
      <div onClick={e=>e.stopPropagation()} style={{ width:'100%', maxWidth:440, background:'#13131f', borderRadius:'20px 20px 0 0', border:'1px solid rgba(255,255,255,0.1)', padding:'20px 20px 36px', display:'flex', flexDirection:'column', gap:14, maxHeight:'70vh' }}>
        <div style={{ width:36, height:4, borderRadius:2, background:'rgba(255,255,255,0.15)', margin:'0 auto -4px' }} />
        <p style={{ fontSize:16, fontWeight:800, color:'#e2e8f0', textAlign:'center' }}>👗 Gardroba Ekle</p>
        <p style={{ fontSize:12, color:'#64748b', textAlign:'center' }}>Mevcut kostümü hangi gardroba kaydedelim?</p>
        {done ? (
          <div style={{ textAlign:'center', padding:'20px 0' }}>
            <span style={{ fontSize:40 }}>✅</span>
            <p style={{ fontSize:14, fontWeight:700, color:'#4ade80', marginTop:8 }}>Eklendi!</p>
          </div>
        ) : (
          <>
            <div style={{ overflowY:'auto', display:'flex', flexDirection:'column', gap:8, flex:1 }}>
              {wardrobes.length === 0 && <p style={{ fontSize:12, color:'#475569', textAlign:'center', padding:'20px 0' }}>Henüz gardrop yok</p>}
              {wardrobes.map((w,i)=>(
                <button key={w.id} onClick={()=>setSelectedSlot(i)} style={{ display:'flex', alignItems:'center', gap:12, padding:'13px 16px', borderRadius:14, border:`2px solid ${selectedSlot===i?'#7c3aed':'rgba(255,255,255,0.08)'}`, background:selectedSlot===i?'rgba(124,58,237,0.15)':'rgba(255,255,255,0.03)', cursor:'pointer', textAlign:'left' }}>
                  <span style={{ fontSize:22 }}>👗</span>
                  <div style={{ flex:1 }}>
                    <p style={{ fontSize:13, fontWeight:700, color:'#e2e8f0' }}>{w.name||`Gardrop ${i+1}`}</p>
                    <p style={{ fontSize:10, color:'#475569' }}>Üzerine yaz</p>
                  </div>
                  {selectedSlot===i && <span style={{ fontSize:18, color:'#a78bfa' }}>✓</span>}
                </button>
              ))}
            </div>
            <button onClick={handleAdd} disabled={busy||selectedSlot===null} style={{ padding:'14px 0', borderRadius:14, border:'none', background:selectedSlot!==null?'linear-gradient(135deg,#7c3aed,#a855f7)':'rgba(255,255,255,0.06)', color:selectedSlot!==null?'#fff':'#334155', fontSize:14, fontWeight:700, cursor:selectedSlot!==null?'pointer':'default' }}>
              {busy?'Kaydediliyor…':'Gardroba Kaydet'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function OutfitSetsModal({ onClose, typeGroups, onApply }) {
  const [mode, setMode] = useState('sets');
  const [gender, setGender] = useState('ALL');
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
  const PRESET_SETS = [
    { id:'default', label:'Varsayılan', emoji:'⭐', desc:'SWLCET default skin', equipped:{ skinColor:1, bodyPaintSlug:'skin-1', avatarClothesBodyId:'upd', avatarEyesId:'tHC', avatarHairId:null, avatarHatId:null, avatarGlassesId:null, avatarFrontId:null, avatarBackId:null, avatarMaskId:null, avatarMouthId:null, gravestoneId:'yn6', badgeId:null } },
    { id:'naked', label:'Sadece Deri', emoji:'🟤', desc:'Tüm itemler temizlenir', equipped:{ skinColor:2, bodyPaintSlug:'skin-2', avatarClothesBodyId:null, avatarEyesId:null, avatarHairId:null, avatarHatId:null, avatarGlassesId:null, avatarFrontId:null, avatarBackId:null, avatarMaskId:null, avatarMouthId:null, gravestoneId:null, badgeId:null } },
  ];
  const randItem = arr => arr.length ? arr[Math.floor(Math.random()*arr.length)] : null;
  const applyRandom = () => {
    const skinN = Math.ceil(Math.random()*8);
    const result = { skinColor:skinN, bodyPaintSlug:`skin-${skinN}`, avatarClothesBodyId:null, avatarEyesId:null, avatarHairId:null, avatarHatId:null, avatarGlassesId:null, avatarFrontId:null, avatarBackId:null, avatarMaskId:null, avatarMouthId:null, gravestoneId:null, badgeId:null };
    for (const [key, enabled] of Object.entries(slots)) {
      if (!enabled) continue;
      let pool = typeGroups[TYPE_MAP[key]] || [];
      if (gender !== 'ALL') pool = pool.filter(x => x.gender===gender||!x.gender);
      if (rarityPool !== 'ALL') pool = pool.filter(x => x.rarity===rarityPool);
      if (!pool.length) pool = typeGroups[TYPE_MAP[key]] || [];
      const picked = randItem(pool);
      if (picked) result[key] = picked.id;
    }
    onApply(result); onClose();
  };
  const Chip = ({ value, current, onChange, label }) => (
    <button onClick={()=>onChange(value)} style={{ padding:'5px 13px', borderRadius:20, fontSize:12, fontWeight:600, border:`1.5px solid ${current===value?'#7c3aed':'rgba(255,255,255,0.1)'}`, background:current===value?'rgba(124,58,237,0.2)':'rgba(255,255,255,0.04)', color:current===value?'#a78bfa':'#64748b', cursor:'pointer' }}>{label}</button>
  );
  return (
    <div onClick={onClose} style={{ position:'fixed', inset:0, zIndex:9200, background:'rgba(0,0,0,0.8)', backdropFilter:'blur(8px)', display:'flex', alignItems:'flex-end', justifyContent:'center' }}>
      <div onClick={e=>e.stopPropagation()} style={{ width:'100%', maxWidth:440, background:'#13131f', borderRadius:'20px 20px 0 0', border:'1px solid rgba(255,255,255,0.1)', maxHeight:'85vh', display:'flex', flexDirection:'column' }}>
        <div style={{ padding:'14px 18px 0', flexShrink:0 }}>
          <div style={{ width:36, height:4, borderRadius:2, background:'rgba(255,255,255,0.15)', margin:'0 auto 12px' }} />
          <p style={{ fontSize:16, fontWeight:800, color:'#e2e8f0', textAlign:'center', marginBottom:14 }}>🎲✨ Kostüm Setleri</p>
          <div style={{ display:'flex', gap:8, marginBottom:14 }}>
            <button onClick={()=>setMode('sets')} style={{ flex:1, padding:'9px 0', borderRadius:12, border:`2px solid ${mode==='sets'?'#7c3aed':'rgba(255,255,255,0.08)'}`, background:mode==='sets'?'rgba(124,58,237,0.15)':'transparent', color:mode==='sets'?'#a78bfa':'#475569', fontSize:12, fontWeight:700, cursor:'pointer' }}>📦 Hazır Setler</button>
            <button onClick={()=>setMode('random')} style={{ flex:1, padding:'9px 0', borderRadius:12, border:`2px solid ${mode==='random'?'#7c3aed':'rgba(255,255,255,0.08)'}`, background:mode==='random'?'rgba(124,58,237,0.15)':'transparent', color:mode==='random'?'#a78bfa':'#475569', fontSize:12, fontWeight:700, cursor:'pointer' }}>🎲 Rastgele</button>
          </div>
        </div>
        <div style={{ flex:1, overflowY:'auto', padding:'0 18px' }}>
          {mode==='sets' && (
            <div style={{ display:'flex', flexDirection:'column', gap:10, paddingBottom:24 }}>
              {PRESET_SETS.map(preset=>(
                <button key={preset.id} onClick={()=>{onApply(preset.equipped);onClose();}} style={{ display:'flex', alignItems:'center', gap:12, padding:'13px 15px', borderRadius:13, width:'100%', textAlign:'left', border:'1px solid rgba(255,255,255,0.08)', background:'rgba(255,255,255,0.04)', cursor:'pointer' }}>
                  <span style={{ fontSize:28 }}>{preset.emoji}</span>
                  <div style={{ flex:1 }}>
                    <p style={{ fontWeight:700, fontSize:13, color:'#e2e8f0', marginBottom:2 }}>{preset.label}</p>
                    {preset.desc && <p style={{ fontSize:10, color:'#475569' }}>{preset.desc}</p>}
                  </div>
                  <span style={{ fontSize:20, color:'#334155' }}>›</span>
                </button>
              ))}
            </div>
          )}
          {mode==='random' && (
            <div style={{ paddingBottom:24 }}>
              <div style={{ marginBottom:14 }}>
                <p style={{ fontSize:10, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:8 }}>Cinsiyet</p>
                <div style={{ display:'flex', gap:6 }}>
                  <Chip value="ALL" current={gender} onChange={setGender} label="Tümü" />
                  <Chip value="MALE" current={gender} onChange={setGender} label="Erkek 👨" />
                  <Chip value="FEMALE" current={gender} onChange={setGender} label="Kadın 👩" />
                </div>
              </div>
              <div style={{ marginBottom:14 }}>
                <p style={{ fontSize:10, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:8 }}>Nadirlik Havuzu</p>
                <div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>
                  {[['ALL','Tümü'],['LEGENDARY','Legendary'],['EPIC','Epic'],['RARE','Rare'],['COMMON','Common']].map(([v,l])=>(
                    <Chip key={v} value={v} current={rarityPool} onChange={setRarityPool} label={l} />
                  ))}
                </div>
              </div>
              <div style={{ marginBottom:16 }}>
                <p style={{ fontSize:10, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:10 }}>Seçilecek Slotlar</p>
                {Object.entries(LABELS).map(([key,label])=>{
                  const count=(typeGroups[TYPE_MAP[key]]||[]).length;
                  return (
                    <label key={key} style={{ display:'flex', alignItems:'center', gap:10, padding:'9px 12px', marginBottom:5, borderRadius:11, cursor:'pointer', background:slots[key]?'rgba(124,58,237,0.12)':'rgba(255,255,255,0.03)', border:`1px solid ${slots[key]?'rgba(124,58,237,0.4)':'rgba(255,255,255,0.06)'}` }}>
                      <input type="checkbox" checked={slots[key]} onChange={e=>setSlots(p=>({...p,[key]:e.target.checked}))} style={{ accentColor:'#7c3aed', width:16, height:16 }} />
                      <span style={{ fontSize:13, flex:1, color:slots[key]?'#e2e8f0':'#475569' }}>{label}</span>
                      <span style={{ fontSize:10, color:'#334155' }}>{count.toLocaleString()}</span>
                    </label>
                  );
                })}
              </div>
              <button onClick={applyRandom} style={{ width:'100%', padding:'13px 0', borderRadius:14, border:'none', background:'linear-gradient(135deg,#7c3aed,#a855f7)', color:'#fff', fontSize:14, fontWeight:700, cursor:'pointer', boxShadow:'0 4px 18px rgba(124,58,237,0.45)' }}>🎲 Rastgele Oluştur</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ─── Hold-to-send animasyonu için global style ─── */
const HOLD_STYLE = `
@keyframes holdRing {
  from { stroke-dashoffset: 100; }
  to   { stroke-dashoffset: 0; }
}
@keyframes holdPulse {
  0%,100% { transform: scale(1); }
  50%      { transform: scale(0.96); }
}
@keyframes bubbleIn {
  from { opacity:0; transform:translateX(-50%) translateY(8px); }
  to   { opacity:1; transform:translateX(-50%) translateY(0); }
}
`;

/* ─── ChatMessage: basılı tutarak gönder (4 sn) ─── */
function ChatMessage({ msg, myUid, onWearItem }) {
  const isMe = msg.uid === myUid;
  const isSystem = msg.uid === 'system';
  const isItem = msg.type === 'item';
  const holdTimerRef  = useRef(null);
  const animFrameRef  = useRef(null);
  const startTimeRef  = useRef(null);
  const [holdPct, setHoldPct] = useState(0); // 0-100
  const [holding, setHolding] = useState(false);

  const cancelHold = useCallback(() => {
    clearTimeout(holdTimerRef.current);
    cancelAnimationFrame(animFrameRef.current);
    setHolding(false);
    setHoldPct(0);
    startTimeRef.current = null;
  }, []);

  const startHold = useCallback(() => {
    if (!isItem || isMe) return;
    setHolding(true);
    startTimeRef.current = Date.now();

    const tick = () => {
      const elapsed = Date.now() - startTimeRef.current;
      const pct = Math.min((elapsed / HOLD_MS) * 100, 100);
      setHoldPct(pct);
      if (pct < 100) {
        animFrameRef.current = requestAnimationFrame(tick);
      }
    };
    animFrameRef.current = requestAnimationFrame(tick);

    holdTimerRef.current = setTimeout(() => {
      cancelAnimationFrame(animFrameRef.current);
      setHolding(false);
      setHoldPct(0);
      startTimeRef.current = null;
      onWearItem && onWearItem(msg.itemId, msg.itemSlot);
    }, HOLD_MS);
  }, [isItem, isMe, msg.itemId, msg.itemSlot, onWearItem]);

  useEffect(() => () => {
    clearTimeout(holdTimerRef.current);
    cancelAnimationFrame(animFrameRef.current);
  }, []);

  if (isSystem) return (
    <div style={{ textAlign:'center', padding:'4px 0' }}>
      <span style={{ fontSize:10, color:'#334155', background:'rgba(255,255,255,0.04)', padding:'3px 10px', borderRadius:20 }}>{msg.text}</span>
    </div>
  );

  if (isItem) {
    const thumb = msg.itemSlug ? getThumbnailUrl(msg.itemSlug) : null;
    /* SVG ring: r=16 → circumference ≈ 100.5 ≈ 100 */
    const R = 16;
    const C = 2 * Math.PI * R;
    return (
      <div style={{ display:'flex', flexDirection:'column', alignItems:isMe?'flex-end':'flex-start', gap:2 }}>
        <p style={{ fontSize:9, color:'#334155', paddingLeft:isMe?0:4, paddingRight:isMe?4:0 }}>
          {!isMe&&`${msg.displayName} · `}{timeAgo(msg.createdAt)}
        </p>
        <div
          onPointerDown={startHold}
          onPointerUp={cancelHold}
          onPointerLeave={cancelHold}
          onPointerCancel={cancelHold}
          style={{
            display:'flex', alignItems:'center', gap:8,
            padding:'8px 12px',
            borderRadius:isMe?'14px 14px 4px 14px':'14px 14px 14px 4px',
            background:isMe?'rgba(124,58,237,0.2)':'rgba(255,255,255,0.05)',
            border:`1px solid ${holding?'#a78bfa':(isMe?'rgba(124,58,237,0.35)':'rgba(255,255,255,0.08)')}`,
            cursor:isMe?'default':'pointer',
            transition:'border-color 0.15s',
            animation: holding ? `holdPulse 0.6s ease infinite` : 'none',
            userSelect:'none', WebkitUserSelect:'none',
            position:'relative',
          }}
        >
          {/* ring overlay */}
          {holding && !isMe && (
            <svg
              width={36} height={36}
              viewBox="0 0 36 36"
              style={{ position:'absolute', top:'50%', left:'50%', transform:'translate(-50%,-50%)', pointerEvents:'none', zIndex:10 }}
            >
              <circle cx={18} cy={18} r={R} fill="none" stroke="rgba(124,58,237,0.2)" strokeWidth={3}/>
              <circle
                cx={18} cy={18} r={R} fill="none"
                stroke="#a78bfa" strokeWidth={3}
                strokeDasharray={C}
                strokeDashoffset={C - (holdPct / 100) * C}
                strokeLinecap="round"
                transform="rotate(-90 18 18)"
                style={{ transition:'stroke-dashoffset 0.05s linear' }}
              />
            </svg>
          )}
          {thumb
            ? <img src={thumb} alt="" style={{ width:40, height:40, objectFit:'contain', borderRadius:8 }} />
            : <div style={{ width:40, height:40, borderRadius:8, background:'rgba(124,58,237,0.2)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:18 }}>🎭</div>
          }
          <div>
            <p style={{ fontSize:11, fontWeight:700, color:'#e2e8f0', marginBottom:2 }}>{msg.itemSlug||msg.itemId}</p>
            {!isMe && (
              <p style={{ fontSize:9, color: holding ? '#a78bfa' : '#7c3aed' }}>
                {holding ? `Giyiliyor… ${Math.round(holdPct)}%` : '4 sn basılı tutun'}
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display:'flex', flexDirection:'column', alignItems:isMe?'flex-end':'flex-start' }}>
      <p style={{ fontSize:9, color:'#334155', marginBottom:2, paddingLeft:!isMe?4:0, paddingRight:isMe?4:0 }}>
        {!isMe&&`${msg.displayName} · `}{timeAgo(msg.createdAt)}
      </p>
      <div style={{ maxWidth:'80%', padding:'8px 12px', borderRadius:isMe?'14px 14px 4px 14px':'14px 14px 14px 4px', background:isMe?'rgba(124,58,237,0.25)':'rgba(255,255,255,0.06)', border:`1px solid ${isMe?'rgba(124,58,237,0.4)':'rgba(255,255,255,0.08)'}`, fontSize:13, color:'#e2e8f0', lineHeight:1.5, wordBreak:'break-word' }}>
        {msg.text}
      </div>
    </div>
  );
}

function ChatTab({ roomId, myUid, myName, onWearItem }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const bottomRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!roomId) return;
    return guardedSnapshot(
      () => query(collection(db,'rooms',roomId,'messages'), orderBy('createdAt','asc'), limit(120)),
      snap => {
        setMessages(snap.docs.map(d=>({id:d.id,...d.data()})));
        requestAnimationFrame(()=>{ bottomRef.current?.scrollIntoView({behavior:'smooth'}); });
      },
    );
  }, [roomId]);

  const send = async () => {
    const text = input.trim();
    if (!text || text.length > 300) return;
    setInput('');
    try {
      await addDoc(collection(db,'rooms',roomId,'messages'), { uid:myUid, displayName:myName, text, type:'text', createdAt:serverTimestamp() });
    } catch {}
  };

  const focusInput = () => {
    requestAnimationFrame(()=>{ if(inputRef.current){ inputRef.current.focus({preventScroll:true}); inputRef.current.scrollIntoView({behavior:'smooth',block:'nearest'}); } });
  };

  return (
    <div style={{ display:'flex', flexDirection:'column', height:'100%', minHeight:0 }}>
      <div style={{ flex:1, overflowY:'auto', padding:'10px 12px', display:'flex', flexDirection:'column', gap:6, WebkitOverflowScrolling:'touch' }}>
        {messages.length===0 && (
          <div style={{ flex:1, display:'flex', alignItems:'center', justifyContent:'center' }}>
            <p style={{ fontSize:12, color:'#1e293b' }}>Henüz mesaj yok. İlk mesajı sen yaz!</p>
          </div>
        )}
        {messages.map(m=><ChatMessage key={m.id} msg={m} myUid={myUid} onWearItem={onWearItem} />)}
        <div ref={bottomRef} style={{ height:1 }} />
      </div>
      <div style={{ padding:'8px 10px', borderTop:'1px solid rgba(255,255,255,0.06)', background:'#0f0f1a', flexShrink:0, display:'flex', gap:8, alignItems:'center' }}>
        <div style={{ flex:1, background:'rgba(255,255,255,0.06)', borderRadius:20, border:'1px solid rgba(255,255,255,0.1)', display:'flex', alignItems:'center', minHeight:44, padding:'0 4px 0 14px' }}>
          <input
            ref={inputRef}
            value={input}
            onChange={e=>setInput(e.target.value)}
            onKeyDown={e=>{ if(e.key==='Enter'&&!e.shiftKey){ e.preventDefault(); send(); } }}
            onClick={focusInput}
            placeholder="Mesaj yaz…"
            maxLength={300}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            inputMode="text"
            enterKeyHint="send"
            style={{ flex:1, background:'none', border:'none', color:'#e2e8f0', fontSize:15, outline:'none', padding:'12px 0', lineHeight:'1.4', minWidth:0, WebkitAppearance:'none' }}
          />
        </div>
        <button onClick={send} disabled={!input.trim()}
          style={{ width:44, height:44, borderRadius:'50%', border:'none', background:input.trim()?'#7c3aed':'rgba(255,255,255,0.07)', color:input.trim()?'#fff':'#334155', fontSize:18, display:'flex', alignItems:'center', justifyContent:'center', cursor:input.trim()?'pointer':'default', flexShrink:0, transition:'background 0.15s' }}>
          ↑
        </button>
      </div>
    </div>
  );
}

/* ─── Swipe SADECE item grid alanında — filtre barının altında ─── */
function ItemAreaWithSwipe({ onSwipeLeft, children }) {
  const startXRef = useRef(null);
  const startYRef = useRef(null);

  const onTouchStart = e => {
    startXRef.current = e.touches[0].clientX;
    startYRef.current = e.touches[0].clientY;
  };
  const onTouchEnd = e => {
    if (startXRef.current === null) return;
    const dx = e.changedTouches[0].clientX - startXRef.current;
    const dy = e.changedTouches[0].clientY - startYRef.current;
    // Yalnızca belirgin yatay swipe (dikey değil) ve sola → sohbet
    if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.8) {
      if (dx < 0) onSwipeLeft();
    }
    startXRef.current = null;
  };

  return (
    <div
      style={{ flex:1, overflow:'hidden', display:'flex', flexDirection:'column', minHeight:0 }}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      {children}
    </div>
  );
}

function MessageBubble({ message, senderName }) {
  const [visible, setVisible] = useState(false);
  const [current, setCurrent] = useState(null);
  const timerRef = useRef(null);
  useEffect(() => {
    if (!message) return;
    setCurrent(message); setVisible(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(()=>setVisible(false), 3500);
    return ()=>clearTimeout(timerRef.current);
  }, [message?.id]);
  if (!current || !visible) return null;
  const isItem = current.type === 'item';
  return (
    <div style={{ position:'absolute', bottom:8, left:'50%', transform:'translateX(-50%)', zIndex:8000, padding:isItem?'8px 12px':'10px 14px', borderRadius:14, background:'rgba(15,15,28,0.96)', border:'1px solid rgba(124,58,237,0.45)', fontSize:12, color:'#e2e8f0', lineHeight:1.5, wordBreak:'break-word', boxShadow:'0 6px 28px rgba(0,0,0,0.6)', maxWidth:220, textAlign:'center', pointerEvents:'none', animation:'bubbleIn 0.2s ease', display:'flex', alignItems:'center', gap:8 }}>
      {isItem && current.itemSlug && <img src={getThumbnailUrl(current.itemSlug)} alt="" style={{ width:28, height:28, objectFit:'contain', borderRadius:6, flexShrink:0 }} />}
      <div>
        {senderName && <p style={{ fontSize:9, color:'#a78bfa', fontWeight:700, marginBottom:2 }}>{senderName}</p>}
        <p style={{ fontSize:11 }}>{isItem?(current.itemSlug||current.itemId):current.text?.split('\n').slice(0,4).join('\n')}</p>
      </div>
    </div>
  );
}

function RoomAdminTab({ roomId, roomData, myUid, myName, onClose }) {
  const [busy, setBusy] = useState(false);
  const [friends, setFriends] = useState([]);
  const [inviting, setInviting] = useState(null);
  const [inviteMsg, setInviteMsg] = useState(null);

  useEffect(() => {
    if (!myUid) return;
    const unsub = onSnapshot(doc(db,'users',myUid), snap=>{
      if (!snap.exists()) return;
      const d = snap.data();
      const friendIds = d.friends || [];
      if (!friendIds.length) { setFriends([]); return; }
      Promise.all(friendIds.map(fid=>getDoc(doc(db,'users',fid)).then(s=>s.exists()?{uid:fid,name:s.data().displayName||`user#${fid.slice(-4)}`}:null)))
        .then(res=>setFriends(res.filter(Boolean)));
    }, ()=>{});
    return unsub;
  }, [myUid]);

  const sendInvite = async friendUid => {
    setInviting(friendUid);
    try {
      await setDoc(doc(db,'roomInvites',`${roomId}_${friendUid}`), { invitedUid:friendUid, inviterUid:myUid, inviterName:myName, roomId, accepted:false, invitedAt:serverTimestamp() });
      setInviteMsg({uid:friendUid,ok:true});
    } catch { setInviteMsg({uid:friendUid,ok:false}); }
    setInviting(null);
    setTimeout(()=>setInviteMsg(null), 3000);
  };

  const kickParticipant = async () => {
    if (!roomData?.participantId) return;
    setBusy(true);
    try {
      await updateDoc(doc(db,'rooms',roomId), { participantId:null, participantName:null });
      await addDoc(collection(db,'rooms',roomId,'messages'), { uid:'system', displayName:'Sistem', text:`${roomData.participantName||'Katılımcı'} odadan çıkarıldı.`, createdAt:serverTimestamp() });
    } catch {}
    setBusy(false);
  };

  const closeRoom = async () => {
    setBusy(true);
    try { await updateDoc(doc(db,'rooms',roomId), { isActive:false }); onClose(); } catch {}
    setBusy(false);
  };

  return (
    <div style={{ padding:'14px', display:'flex', flexDirection:'column', gap:12, overflowY:'auto', flex:1 }}>
      <p style={{ fontSize:11, fontWeight:700, color:'#334155', textTransform:'uppercase', letterSpacing:'0.1em' }}>Oda Yönetimi</p>
      <div style={{ background:'rgba(124,58,237,0.05)', border:'1px solid rgba(124,58,237,0.2)', borderRadius:14, padding:'12px 14px' }}>
        <p style={{ fontSize:11, fontWeight:700, color:'#a78bfa', marginBottom:10 }}>👫 Arkadaş Davet Et</p>
        {friends.length===0 ? <p style={{ fontSize:11, color:'#334155' }}>Arkadaş listeniz boş</p> : friends.map(f=>(
          <div key={f.uid} style={{ display:'flex', alignItems:'center', gap:8, marginBottom:7 }}>
            <span style={{ flex:1, fontSize:12, color:'#e2e8f0', fontWeight:600 }}>{f.name}</span>
            {inviteMsg?.uid===f.uid ? (
              <span style={{ fontSize:11, color:inviteMsg.ok?'#4ade80':'#f87171', fontWeight:700 }}>{inviteMsg.ok?'✓ Gönderildi':'✗ Hata'}</span>
            ) : (
              <button onClick={()=>sendInvite(f.uid)} disabled={inviting===f.uid} style={{ padding:'5px 12px', borderRadius:9, border:'none', background:'rgba(124,58,237,0.25)', color:'#a78bfa', fontSize:11, fontWeight:700, cursor:'pointer' }}>
                {inviting===f.uid?'…':'📨 Davet'}
              </button>
            )}
          </div>
        ))}
      </div>
      <div style={{ background:'rgba(255,255,255,0.02)', border:'1px solid rgba(255,255,255,0.07)', borderRadius:14, padding:'12px 14px' }}>
        <p style={{ fontSize:12, color:'#94a3b8', marginBottom:8 }}>Katılımcı: <strong style={{ color:'#e2e8f0' }}>{roomData?.participantName||'Yok'}</strong></p>
        {roomData?.participantId && (
          <button onClick={kickParticipant} disabled={busy} style={{ padding:'8px 16px', borderRadius:10, border:'1px solid rgba(239,68,68,0.3)', background:'rgba(239,68,68,0.08)', color:'#f87171', fontSize:12, fontWeight:700, cursor:'pointer' }}>
            {busy?'…':'👢 Kullanıcıyı At'}
          </button>
        )}
      </div>
      <div style={{ background:'rgba(239,68,68,0.05)', border:'1px solid rgba(239,68,68,0.2)', borderRadius:14, padding:'12px 14px' }}>
        <p style={{ fontSize:12, color:'#f87171', marginBottom:8 }}>Odayı kalıcı olarak kapat:</p>
        <button onClick={closeRoom} disabled={busy} style={{ padding:'10px 0', width:'100%', borderRadius:10, border:'none', background:'rgba(239,68,68,0.15)', color:'#f87171', fontSize:13, fontWeight:700, cursor:'pointer' }}>
          {busy?'…':'🔒 Odayı Kapat'}
        </button>
      </div>
    </div>
  );
}

export default function Room() {
  const { user, userDoc, setView, VIEWS, itemsVersion, refreshUserDoc } = useAuth();
  const { isFav, toggleFav, getFavIds } = useFavorites(user);

  const [typeGroups, setTypeGroups] = useState({});
  const [slugMap, setSlugMap] = useState({});
  const [bpSlugMap, setBpSlugMap] = useState({});
  const [bpIdMap, setBpIdMap] = useState({});
  const [backgrounds, setBackgrounds] = useState([]);
  const [itemsReady, setItemsReady] = useState(false);

  const [activeRoomId, setActiveRoomId] = useState(()=>sessionStorage.getItem('ww_room')||null);
  const [roomData, setRoomData] = useState(null);

  const equippedInitRef = useRef(false);
  const [myEquipped, setMyEquipped] = useState(()=>({...DEFAULT_EQUIPPED,...(userDoc?.equippedItems||{})}));
  const [otherEquipped, setOtherEquipped] = useState({...DEFAULT_EQUIPPED});

  /* ─── Gardrop: gerçek zamanlı userDoc senkronu ─── */
  const [liveWardrobes, setLiveWardrobes] = useState([]);
  useEffect(() => {
    if (!user?.uid) return;
    const unsub = onSnapshot(doc(db, 'users', user.uid), snap => {
      if (snap.exists()) {
        setLiveWardrobes(snap.data().wardrobes || []);
      }
    });
    return unsub;
  }, [user?.uid]);

  useEffect(()=>{
    if (equippedInitRef.current) return;
    if (userDoc?.equippedItems) { setMyEquipped({...DEFAULT_EQUIPPED,...userDoc.equippedItems}); equippedInitRef.current=true; }
  }, [userDoc?.equippedItems]);

  const [otherOnline, setOtherOnline] = useState(false);
  const [tab, setTab] = useState('items');
  const tabRef = useRef('items');
  const setTabAndRef = t => { setTab(t); tabRef.current=t; };

  const [focusedSide, setFocusedSide] = useState('me');
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [pwModalOpen, setPwModalOpen] = useState(false);
  const [joiningRoomId, setJoiningRoomId] = useState(null);
  const [toast, setToast] = useState(null);
  const [publicRooms, setPublicRooms] = useState([]);
  const [unreadChat, setUnreadChat] = useState(0);
  const [lastMsgBubbles, setLastMsgBubbles] = useState({owner:null, participant:null});
  const lastSeenMsgIdRef = useRef(null);
  const showBubbles = userDoc?.showMessageBubbles !== false;

  const [outfitSetsOpen, setOutfitSetsOpen] = useState(false);
  const [addToWardrobeOpen, setAddToWardrobeOpen] = useState(false);

  const heartbeatRef = useRef(null);

  const isOwner = roomData?.ownerId === user?.uid;
  const isParticipant = roomData?.participantId === user?.uid;
  const inRoom = !!(activeRoomId && (isOwner || isParticipant));
  const otherUid = isOwner ? roomData?.participantId : roomData?.ownerId;
  const myName = userDoc?.displayName || `user#${user?.uid?.slice(-4)}`;

  const showToast = useCallback((msg, ok=true) => {
    setToast({msg,ok}); setTimeout(()=>setToast(null), 3500);
  }, []);

  useEffect(()=>{
    loadItems(()=>{}, itemsVersion).then(({avatarItems, bodyPaints, backgrounds:bgs})=>{
      setSlugMap(buildSlugMap(avatarItems));
      setBpSlugMap(buildBodyPaintSlugMap(bodyPaints));
      setBpIdMap(buildBodyPaintIdMap(bodyPaints));
      setTypeGroups(groupItemsByType(avatarItems));
      setBackgrounds(bgs||[]);
      setItemsReady(true);
    }).catch(()=>{});
  }, [itemsVersion]);

  useEffect(()=>{
    if (inRoom) return;
    let unsub=null, cancelled=false;
    const t = setTimeout(()=>{
      if (cancelled) return;
      const q = query(collection(db,'rooms'), where('isActive','==',true), limit(30));
      unsub = onSnapshot(q, snap=>{
        const all = snap.docs.map(d=>({id:d.id,...d.data()}));
        setPublicRooms(all.filter(r=>!r.participantId).sort((a,b)=>(b.createdAt?.toMillis?.()||0)-(a.createdAt?.toMillis?.()||0)));
      }, ()=>{});
    }, 0);
    return ()=>{ cancelled=true; clearTimeout(t); if(unsub)unsub(); };
  }, [inRoom]);

  useEffect(()=>{
    if (!activeRoomId) { setRoomData(null); return; }
    return guardedSnapshot(
      ()=>doc(db,'rooms',activeRoomId),
      snap=>{
        if (!snap.exists()||!snap.data().isActive) {
          sessionStorage.removeItem('ww_room'); sessionStorage.removeItem('ww_join_room');
          equippedInitRef.current=false;
          setActiveRoomId(null); setRoomData(null);
          showToast('Oda kapandı', false); setView(VIEWS.HOME);
          return;
        }
        setRoomData({id:snap.id,...snap.data()});
      },
    );
  }, [activeRoomId]);

  useEffect(()=>{
    if (!activeRoomId||!otherUid) { setOtherEquipped({...DEFAULT_EQUIPPED}); setOtherOnline(false); return; }
    return guardedSnapshot(
      ()=>doc(db,'rooms',activeRoomId,'equipped',otherUid),
      snap=>{ if(snap.exists()) setOtherEquipped({...DEFAULT_EQUIPPED,...snap.data()}); else setOtherEquipped({...DEFAULT_EQUIPPED}); },
    );
  }, [activeRoomId, otherUid]);

  useEffect(()=>{
    if (!activeRoomId||!otherUid) return;
    return guardedSnapshot(
      ()=>doc(db,'rooms',activeRoomId,'presence',otherUid),
      snap=>{ if(snap.exists()) setOtherOnline(snap.data().online===true); },
    );
  }, [activeRoomId, otherUid]);

  useEffect(()=>{
    if (!activeRoomId) return;
    return guardedSnapshot(
      ()=>query(collection(db,'rooms',activeRoomId,'messages'), orderBy('createdAt','desc'), limit(1)),
      snap=>{
        if (!snap.empty) {
          const msg={id:snap.docs[0].id,...snap.docs[0].data()};
          if (msg.id===lastSeenMsgIdRef.current) return;
          lastSeenMsgIdRef.current=msg.id;
          if (msg.uid!=='system') {
            setLastMsgBubbles(p=>({
              ...p,
              owner: msg.uid===roomData?.ownerId ? msg : p.owner,
              participant: msg.uid===roomData?.participantId ? msg : p.participant,
            }));
          }
          if (tabRef.current!=='chat' && msg.uid!==user?.uid && msg.uid!=='system') {
            setUnreadChat(p=>p+1);
          }
        }
      },
    );
  }, [activeRoomId, roomData?.ownerId, roomData?.participantId]);

  useEffect(()=>{
    if (!activeRoomId||!user?.uid) return;
    const writePresence = async (online=true) => {
      try { await setDoc(doc(db,'rooms',activeRoomId,'presence',user.uid), {online, lastSeen:serverTimestamp()}, {merge:true}); } catch {}
    };
    writePresence(true);
    heartbeatRef.current = setInterval(()=>writePresence(true), HEARTBEAT_MS);
    const onBlur = ()=>writePresence(false);
    const onFocus = ()=>writePresence(true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    return ()=>{ clearInterval(heartbeatRef.current); window.removeEventListener('blur',onBlur); window.removeEventListener('focus',onFocus); writePresence(false); };
  }, [activeRoomId, user?.uid]);

  const writeMyEquipped = useCallback(async eq=>{
    if (!activeRoomId||!user?.uid) return;
    try { await setDoc(doc(db,'rooms',activeRoomId,'equipped',user.uid), eq, {merge:true}); } catch {}
  }, [activeRoomId, user?.uid]);

  const handleMyEquippedChange = useCallback(eq=>{ setMyEquipped(eq); writeMyEquipped(eq); }, [writeMyEquipped]);

  /* ─── Gardroba ekle: liveWardrobes kullanır, anında sync ─── */
  const handleAddToWardrobe = useCallback(async (slotIndex, equipped) => {
    if (!user) return;
    const wardrobes = liveWardrobes;
    if (slotIndex === null || slotIndex >= wardrobes.length) return;
    const updated = wardrobes.map((w, i) =>
      i === slotIndex ? { ...w, equippedItems: { ...equipped } } : w
    );
    try {
      await updateDoc(doc(db, 'users', user.uid), { wardrobes: updated });
      showToast('Gardroba kaydedildi! 👗');
    } catch {
      showToast('Kayıt hatası', false);
    }
  }, [user, liveWardrobes, showToast]);

  const handleWearItemFromChat = useCallback((itemId, itemSlot)=>{
    if (!itemId||!itemSlot) return;
    const next = {...myEquipped, [itemSlot]:itemId};
    setMyEquipped(next); writeMyEquipped(next);
    showToast('Item giyildi! 🎭');
  }, [myEquipped, writeMyEquipped, showToast]);

  const handleRoomCreated = async roomId=>{
    setCreateModalOpen(false);
    sessionStorage.setItem('ww_room', roomId);
    setActiveRoomId(roomId);
    await setDoc(doc(db,'rooms',roomId,'equipped',user.uid), myEquipped, {merge:true});
    await refreshUserDoc();
    showToast('Oda oluşturuldu! 🎨');
  };

  const joinRoom = async (room, passwordInput=null)=>{
    if (!user) return;
    if (room.ownerId===user.uid) { sessionStorage.setItem('ww_room',room.id); setActiveRoomId(room.id); return; }
    if (room.isPrivate) {
      if (!passwordInput) { setJoiningRoomId(room.id); setPwModalOpen(true); return; }
      if (hashPassword(passwordInput)!==room.passwordHash) return 'wrong';
    }
    try {
      const roomRef = doc(db,'rooms',room.id);
      await runTransaction(db, async tx=>{
        const snap = await tx.get(roomRef);
        if (!snap.exists()||!snap.data().isActive) throw new Error('Oda mevcut değil');
        if (snap.data().participantId) throw new Error('ODA_DOLU');
        tx.update(roomRef, { participantId:user.uid, participantName:myName, joinedAt:serverTimestamp() });
      });
      await setDoc(doc(db,'rooms',room.id,'equipped',user.uid), myEquipped, {merge:true});
      sessionStorage.setItem('ww_room', room.id);
      setActiveRoomId(room.id);
      showToast('Odaya katıldın! 🎨');
    } catch (e) {
      if (e.message==='ODA_DOLU') showToast('Oda doldu 😔', false); else showToast(e.message, false);
    }
  };

  useEffect(()=>{
    const joinId = sessionStorage.getItem('ww_join_room');
    if (inRoom||!joinId||!user) return;
    sessionStorage.removeItem('ww_join_room');
    getDoc(doc(db,'rooms',joinId)).then(snap=>{
      if (!snap.exists()||!snap.data().isActive) { showToast('Oda artık mevcut değil', false); return; }
      joinRoom({id:snap.id,...snap.data()});
    }).catch(()=>{});
  }, [user, inRoom]);

  const leaveRoom = useCallback(async ()=>{
    if (!activeRoomId||!user?.uid) return;
    try {
      const snap = await getDoc(doc(db,'rooms',activeRoomId));
      if (!snap.exists()) { sessionStorage.removeItem('ww_room'); setActiveRoomId(null); setView(VIEWS.HOME); return; }
      const d = snap.data();
      if (d.ownerId===user.uid) {
        if (d.participantId) {
          await updateDoc(doc(db,'rooms',activeRoomId), { ownerId:d.participantId, ownerName:d.participantName, participantId:null, participantName:null });
          await addDoc(collection(db,'rooms',activeRoomId,'messages'), { uid:'system', displayName:'Sistem', text:`${myName} odayı terk etti. Yeni kurucu: ${d.participantName}`, createdAt:serverTimestamp() });
        } else {
          await updateDoc(doc(db,'rooms',activeRoomId), { ownerId:null, ownerName:null });
        }
      } else {
        await updateDoc(doc(db,'rooms',activeRoomId), { participantId:null, participantName:null });
        await addDoc(collection(db,'rooms',activeRoomId,'messages'), { uid:'system', displayName:'Sistem', text:`${myName} odayı terk etti.`, createdAt:serverTimestamp() });
      }
      await setDoc(doc(db,'rooms',activeRoomId,'presence',user.uid), {online:false,lastSeen:serverTimestamp()}, {merge:true});
      await deleteDoc(doc(db,'rooms',activeRoomId,'equipped',user.uid));
    } catch {}
    sessionStorage.removeItem('ww_room'); sessionStorage.removeItem('ww_join_room');
    equippedInitRef.current=false;
    setActiveRoomId(null); setRoomData(null); setView(VIEWS.HOME);
  }, [activeRoomId, user?.uid, myName, setView, VIEWS]);

  /* ─── Oda listesi ekranı ─── */
  if (!inRoom||!activeRoomId) {
    return (
      <div style={{ minHeight:'100dvh', background:'#030712', display:'flex', flexDirection:'column', color:'#e2e8f0' }}>
        {toast && <Toast {...toast} />}
        {createModalOpen && <CreateRoomModal onClose={()=>setCreateModalOpen(false)} onCreated={handleRoomCreated} coins={userDoc?.coins??0} userDoc={userDoc} user={user} />}
        {pwModalOpen && <PasswordModal onClose={()=>{setPwModalOpen(false);setJoiningRoomId(null);}} onSubmit={async (pw,setErr)=>{
          const room=publicRooms.find(r=>r.id===joiningRoomId);
          if (!room) return;
          const result=await joinRoom(room,pw);
          if (result==='wrong') setErr('Yanlış şifre'); else setPwModalOpen(false);
        }} />}
        <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
        <div style={{ padding:'14px 16px', display:'flex', alignItems:'center', justifyContent:'space-between', borderBottom:'1px solid rgba(255,255,255,0.06)', flexShrink:0 }}>
          <div style={{ display:'flex', alignItems:'center', gap:8 }}>
            <span style={{ fontSize:20 }}>🚪</span>
            <p style={{ fontSize:16, fontWeight:800, color:'#e2e8f0' }}>Odalar</p>
          </div>
          <button onClick={()=>setCreateModalOpen(true)} style={{ padding:'8px 16px', borderRadius:12, border:'none', background:'linear-gradient(135deg,#7c3aed,#a855f7)', color:'#fff', fontSize:12, fontWeight:700, cursor:'pointer' }}>+ Oda Kur</button>
        </div>
        <div style={{ flex:1, overflowY:'auto', padding:'14px 16px' }}>
          {publicRooms.length===0 ? (
            <div style={{ display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:14, paddingTop:60, opacity:0.45 }}>
              <span style={{ fontSize:40 }}>🚪</span>
              <p style={{ fontSize:13, color:'#334155', textAlign:'center' }}>Açık oda yok. İlk odayı sen kur!</p>
            </div>
          ) : (
            <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
              {publicRooms.map(r=>(
                <div key={r.id} onClick={()=>joinRoom(r)} style={{ padding:'12px 14px', borderRadius:16, background:'rgba(255,255,255,0.02)', border:'1px solid rgba(255,255,255,0.07)', display:'flex', alignItems:'center', gap:11, cursor:'pointer' }}>
                  <div style={{ width:38, height:38, borderRadius:10, background:'rgba(124,58,237,0.1)', border:'1px solid rgba(124,58,237,0.2)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:17, flexShrink:0 }}>🎨</div>
                  <div style={{ flex:1, minWidth:0 }}>
                    <p style={{ fontSize:13, fontWeight:700, color:'#e2e8f0', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', marginBottom:2 }}>{r.ownerName||`Oda #${r.id?.slice(0,6)}`}</p>
                    <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                      <div style={{ width:6, height:6, borderRadius:'50%', background:'#4ade80' }} />
                      <span style={{ fontSize:10, color:'#475569' }}>Açık</span>
                      {r.isPrivate && <span style={{ fontSize:9, padding:'1px 6px', borderRadius:20, background:'rgba(100,116,139,0.15)', color:'#64748b' }}>🔒</span>}
                    </div>
                  </div>
                  <span style={{ fontSize:11, color:'#a78bfa', fontWeight:700 }}>Katıl →</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  const ownerName = roomData?.ownerName || 'Kurucu';
  const partName  = roomData?.participantName || (otherUid ? '...' : 'Bekleniyor');
  const waitingForOther = !otherUid;
  const myEq    = {...myEquipped, gravestoneId:null};
  const otherEq = {...otherEquipped, gravestoneId:null};
  const bigEq   = focusedSide==='me' ? myEq : otherEq;
  const bigName  = focusedSide==='me' ? (isOwner?ownerName:partName) : (isOwner?partName:ownerName);
  const bigOnline = focusedSide==='me' ? true : otherOnline;
  const smallEq  = focusedSide==='me' ? otherEq : myEq;
  const smallName = focusedSide==='me' ? (isOwner?partName:ownerName) : (isOwner?ownerName:partName);
  const amIOwner = !!roomData && roomData.ownerId === user?.uid;

  const ownerMsg = lastMsgBubbles.owner;
  const partMsg = lastMsgBubbles.participant;
  const latestMsg = (!ownerMsg&&!partMsg)?null:(!ownerMsg)?partMsg:(!partMsg)?ownerMsg:
    ((ownerMsg?.createdAt?.toMillis?.()??ownerMsg?.createdAt??0)>=(partMsg?.createdAt?.toMillis?.()??partMsg?.createdAt??0)?ownerMsg:partMsg);
  const bubbleSenderName = latestMsg?.uid===roomData?.ownerId ? roomData?.ownerName : roomData?.participantName;

  const tabs = [
    {id:'items',    label:'🎭 İtem'},
    {id:'wardrobe', label:'👗 Gardrop'},
    {id:'chat',     label: unreadChat>0 ? `💬 (${unreadChat})` : '💬 Sohbet'},
    {id:'radio',    label:'🎵 Radyo'},
    ...(amIOwner ? [{id:'roomadmin', label:'⚙️ Oda'}] : []),
  ];

  return (
    <div style={{ height:'100dvh', display:'flex', flexDirection:'column', background:'#07070f', overflow:'hidden' }}>
      {/* Global CSS */}
      <style>{HOLD_STYLE}</style>

      {toast && <Toast {...toast} />}
      {outfitSetsOpen && <OutfitSetsModal onClose={()=>setOutfitSetsOpen(false)} typeGroups={typeGroups} onApply={eq=>{ const next={...myEquipped,...eq}; setMyEquipped(next); writeMyEquipped(next); }} />}
      {addToWardrobeOpen && <AddToWardrobeModal onClose={()=>setAddToWardrobeOpen(false)} currentEquipped={myEquipped} wardrobes={liveWardrobes} onAdd={handleAddToWardrobe} />}

      {/* Avatar alanı */}
      <div style={{ flexShrink:0, height:196, background:'#0a0a14', position:'relative', overflow:'hidden' }}>
        <div style={{ position:'absolute', inset:0, display:'flex', alignItems:'flex-end', justifyContent:'center' }}>
          <AvatarRender equippedItems={bigEq} slugMap={slugMap} size={168} />
        </div>
        <div style={{ position:'absolute', top:8, left:12, display:'flex', alignItems:'center', gap:5 }}>
          <div style={{ width:7, height:7, borderRadius:'50%', background:bigOnline?'#4ade80':'#ef4444' }} />
          <span style={{ fontSize:11, fontWeight:700, color:'rgba(255,255,255,0.7)' }}>{bigName}</span>
        </div>
        {showBubbles && <MessageBubble message={latestMsg} senderName={bubbleSenderName} />}
        <div onClick={()=>!waitingForOther&&setFocusedSide(s=>s==='me'?'other':'me')}
          style={{ position:'absolute', bottom:10, right:10, width:64, background:'#111120', borderRadius:14, border:'2px solid rgba(255,255,255,0.15)', overflow:'hidden', cursor:waitingForOther?'default':'pointer', boxShadow:'0 4px 16px rgba(0,0,0,0.5)', display:'flex', flexDirection:'column', alignItems:'center' }}>
          {waitingForOther
            ? <div style={{ height:78, display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:4, opacity:0.35 }}><span style={{ fontSize:20 }}>⌛</span><span style={{ fontSize:8, color:'#475569' }}>Bekliyor</span></div>
            : <AvatarRender equippedItems={smallEq} slugMap={slugMap} size={60} />
          }
          {!waitingForOther && (
            <div style={{ position:'absolute', top:4, left:5, display:'flex', alignItems:'center', gap:3 }}>
              <div style={{ width:5, height:5, borderRadius:'50%', background:otherOnline?'#4ade80':'#ef4444' }} />
              <span style={{ fontSize:7, fontWeight:700, color:'rgba(255,255,255,0.6)', maxWidth:42, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{smallName}</span>
            </div>
          )}
        </div>
        <div style={{ position:'absolute', top:8, right:10, display:'flex', gap:5, alignItems:'center' }}>
          <button onClick={()=>setAddToWardrobeOpen(true)} style={{ padding:'4px 10px', borderRadius:12, background:'rgba(34,197,94,0.15)', border:'1px solid rgba(34,197,94,0.3)', color:'#4ade80', fontSize:10, fontWeight:700, cursor:'pointer' }}>👗 Kaydet</button>
          <button onClick={()=>setView(VIEWS.HOME)} style={{ padding:'4px 10px', borderRadius:12, background:'rgba(124,58,237,0.2)', border:'1px solid rgba(124,58,237,0.4)', color:'#a78bfa', fontSize:10, fontWeight:700, cursor:'pointer' }}>🏠</button>
        </div>
        <span style={{ position:'absolute', top:30, right:12, fontSize:8, color:'rgba(255,255,255,0.2)' }}>#{activeRoomId?.slice(0,6)}</span>
      </div>

      {/* Tab bar */}
      <div style={{ display:'flex', borderBottom:'1px solid rgba(255,255,255,0.06)', background:'#111118', flexShrink:0, overflowX:'auto' }}>
        {tabs.map(t=>(
          <button key={t.id} onClick={()=>{ setTabAndRef(t.id); if(t.id==='chat')setUnreadChat(0); }}
            style={{ flex:1, minWidth:58, padding:'10px 3px', fontSize:10, fontWeight:700, textTransform:'uppercase', letterSpacing:'0.03em', border:'none', background:'none', cursor:'pointer', whiteSpace:'nowrap', color:tab===t.id?'#a78bfa':'#334155', borderBottom:tab===t.id?'2px solid #7c3aed':'2px solid transparent' }}>
            {t.label}
          </button>
        ))}
      </div>

      {/* ── Tab içerikleri — swipe YALNIZCA items tabındaki grid alanında ── */}
      <div style={{ flex:1, overflow:'hidden', display:'flex', flexDirection:'column', minHeight:0 }}>

        {/* ITEMS TAB */}
        {tab==='items' && !itemsReady && (
          <div style={{ flex:1, display:'flex', alignItems:'center', justifyContent:'center', gap:10, color:'#334155' }}>
            <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
            <div style={{ width:20, height:20, borderRadius:'50%', border:'2px solid rgba(124,58,237,0.2)', borderTopColor:'#7c3aed', animation:'spin 0.8s linear infinite' }} />
            <span style={{ fontSize:13 }}>İtemler yükleniyor…</span>
          </div>
        )}
        {tab==='items' && itemsReady && (
          <div style={{ flex:1, overflow:'hidden', display:'flex', flexDirection:'column', minHeight:0, position:'relative' }}>
            <WardrobeEditor
              wardrobe={{id:'room', name:'', equippedItems:myEquipped}}
              onBack={()=>{}} onSave={()=>{}}
              onEquippedChange={handleMyEquippedChange}
              slugMap={slugMap} bpSlugMap={bpSlugMap} bpIdMap={bpIdMap}
              typeGroups={typeGroups} backgrounds={backgrounds}
              itemsVersion={itemsVersion} user={user}
              isFav={isFav} toggleFav={toggleFav} getFavIds={getFavIds}
              roomMode={true}
              onOutfitSetsOpen={()=>setOutfitSetsOpen(true)}
              /* swipe callback: sola kaydırınca sohbet açılır */
              onSwipeLeftToChat={()=>{ setTabAndRef('chat'); setUnreadChat(0); }}
            />
          </div>
        )}

        {/* WARDROBE TAB */}
        {tab==='wardrobe' && (
          <div style={{ flex:1, overflowY:'auto', padding:'12px 14px' }}>
            <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:12 }}>
              <p style={{ fontSize:13, fontWeight:700, color:'#e2e8f0' }}>👗 Gardroplarım</p>
              <button onClick={()=>setAddToWardrobeOpen(true)} style={{ padding:'6px 14px', borderRadius:10, border:'none', background:'linear-gradient(135deg,#7c3aed,#a855f7)', color:'#fff', fontSize:11, fontWeight:700, cursor:'pointer' }}>+ Şimdi Ekle</button>
            </div>
            {liveWardrobes.length===0 ? (
              <div style={{ textAlign:'center', padding:'40px 0', opacity:0.4 }}>
                <span style={{ fontSize:36 }}>👗</span>
                <p style={{ fontSize:12, color:'#475569', marginTop:10 }}>Henüz gardrop yok</p>
              </div>
            ) : liveWardrobes.map((w,i)=>(
              <div key={w.id} style={{ marginBottom:10, padding:'14px 16px', borderRadius:16, background:'rgba(255,255,255,0.03)', border:'1px solid rgba(255,255,255,0.07)', display:'flex', alignItems:'center', gap:12 }}>
                <div style={{ width:48, height:48, borderRadius:12, background:'rgba(124,58,237,0.12)', border:'1px solid rgba(124,58,237,0.2)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:22, flexShrink:0 }}>👗</div>
                <div style={{ flex:1, minWidth:0 }}>
                  <p style={{ fontSize:13, fontWeight:700, color:'#e2e8f0', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{w.name||`Gardrop ${i+1}`}</p>
                  <p style={{ fontSize:10, color:'#475569' }}>{w.tags?.length?w.tags.join(', '):'Etiketsiz'}</p>
                </div>
                <button
                  onClick={()=>{
                    const next={...myEquipped,...(w.equippedItems||{})};
                    setMyEquipped(next);
                    writeMyEquipped(next);
                    showToast(`${w.name||'Gardrop'} giyildi!`);
                  }}
                  style={{ padding:'7px 14px', borderRadius:10, border:'none', background:'rgba(124,58,237,0.2)', color:'#a78bfa', fontSize:11, fontWeight:700, cursor:'pointer' }}>
                  Giy
                </button>
              </div>
            ))}
          </div>
        )}

        {/* CHAT TAB */}
        {tab==='chat' && (
          <ChatTab roomId={activeRoomId} myUid={user?.uid} myName={myName} onWearItem={handleWearItemFromChat} />
        )}

        {/* RADIO TAB */}
        {tab==='radio' && <RadioComingSoon />}

        {/* ROOM ADMIN TAB */}
        {tab==='roomadmin' && amIOwner && (
          <RoomAdminTab roomId={activeRoomId} roomData={roomData} myUid={user?.uid} myName={myName} onClose={leaveRoom} />
        )}
      </div>
      {/* ── swipe hint kaldırıldı ── */}
    </div>
  );
}