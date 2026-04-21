import { useEffect, useState } from 'react';
import { collection, query, where, orderBy, limit, onSnapshot, addDoc, updateDoc, doc, serverTimestamp } from 'firebase/firestore';
import { db } from './firebase';
import { useAuth } from './App';
import AvatarRender from './AvatarRender';
import { loadItems } from './ItemCache';
import { buildSlugMap } from './utils';
import { NotificationBell } from './Notifications';
import { RoomBanner } from './Room';

const ROOM_COST = 10;
const ROOM_COST_PRIVATE = 25;

function hashPw(pw) {
  let h = 0;
  for (let i = 0; i < pw.length; i++) { h = (Math.imul(31, h) + pw.charCodeAt(i)) | 0; }
  return h.toString(16);
}

function CreateRoomModal({ onClose, onCreated, coins, userDoc, user }) {
  const [isPrivate, setIsPrivate] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const cost = isPrivate ? ROOM_COST_PRIVATE : ROOM_COST;
  const canAfford = (coins ?? 0) >= cost;

  const create = async () => {
    if (!canAfford) { setErr(`Yetersiz altın (${cost} 🪙)`); return; }
    if (isPrivate && password.trim().length < 4) { setErr('Şifre en az 4 karakter'); return; }
    setBusy(true);
    try {
      const ref = await addDoc(collection(db, 'rooms'), {
        ownerId: user.uid,
        ownerName: userDoc?.displayName || `user#${user.uid.slice(-4)}`,
        participantId: null, participantName: null,
        isActive: true, isPrivate,
        passwordHash: isPrivate ? hashPw(password.trim()) : null,
        type: 'design',
        createdAt: serverTimestamp(), lastActivity: serverTimestamp(),
      });
      await updateDoc(doc(db, 'users', user.uid), { coins: (coins ?? 0) - cost });
      onCreated(ref.id);
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <div onClick={onClose} style={{ position:'fixed', inset:0, zIndex:9000, background:'rgba(0,0,0,0.75)', backdropFilter:'blur(6px)', display:'flex', alignItems:'flex-end', justifyContent:'center' }}>
      <div onClick={e => e.stopPropagation()} style={{ width:'100%', maxWidth:420, background:'#13131f', borderRadius:'20px 20px 0 0', border:'1px solid rgba(255,255,255,0.1)', padding:'26px 22px 40px', display:'flex', flexDirection:'column', gap:14 }}>
        <div style={{ width:36, height:4, borderRadius:2, background:'rgba(255,255,255,0.15)', margin:'0 auto -4px' }} />
        <p style={{ fontSize:17, fontWeight:800, color:'#e2e8f0', textAlign:'center' }}>🎨 Oda Kur</p>
        <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
          {[{val:false,label:'Açık Oda',desc:`${ROOM_COST} 🪙`,icon:'🌐'},{val:true,label:'Şifreli Oda',desc:`${ROOM_COST_PRIVATE} 🪙`,icon:'🔒'}].map(opt => (
            <button key={String(opt.val)} onClick={() => setIsPrivate(opt.val)}
              style={{ display:'flex', alignItems:'center', gap:12, padding:'12px 15px', borderRadius:13, border:`2px solid ${isPrivate===opt.val?'#7c3aed':'rgba(255,255,255,0.08)'}`, background:isPrivate===opt.val?'rgba(124,58,237,0.15)':'rgba(255,255,255,0.03)', cursor:'pointer', textAlign:'left' }}>
              <span style={{ fontSize:20 }}>{opt.icon}</span>
              <p style={{ flex:1, fontSize:13, fontWeight:700, color:'#e2e8f0' }}>{opt.label}</p>
              <span style={{ fontSize:13, fontWeight:700, color:'#fbbf24' }}>{opt.desc}</span>
            </button>
          ))}
        </div>
        {isPrivate && (
          <input value={password} onChange={e => { setPassword(e.target.value); setErr(''); }}
            placeholder="Şifre (min 4 karakter)" type="password"
            style={{ padding:'11px 13px', borderRadius:12, border:`1.5px solid ${err?'rgba(239,68,68,0.5)':'rgba(255,255,255,0.12)'}`, background:'rgba(255,255,255,0.04)', color:'#e2e8f0', fontSize:14, outline:'none' }} />
        )}
        {err && <p style={{ fontSize:12, color:'#f87171', textAlign:'center' }}>{err}</p>}
        <div style={{ background:'rgba(234,179,8,0.08)', border:'1px solid rgba(234,179,8,0.2)', borderRadius:11, padding:'9px 13px', display:'flex', justifyContent:'space-between' }}>
          <span style={{ fontSize:13, color:'#94a3b8' }}>Bakiye: <strong style={{ color:'#fbbf24' }}>🪙 {coins??0}</strong></span>
          <span style={{ fontSize:13, fontWeight:700, color:canAfford?'#4ade80':'#f87171' }}>{canAfford?`Kalan: 🪙 ${(coins??0)-cost}`:'Yetersiz'}</span>
        </div>
        <button onClick={create} disabled={busy||!canAfford}
          style={{ padding:'13px 0', borderRadius:13, border:'none', background:canAfford?'linear-gradient(135deg,#7c3aed,#a855f7)':'rgba(255,255,255,0.06)', color:canAfford?'#fff':'#334155', fontSize:14, fontWeight:700, cursor:canAfford?'pointer':'default' }}>
          {busy?'Oluşturuluyor…':`Odayı Kur — ${cost} 🪙`}
        </button>
      </div>
    </div>
  );
}

function PasswordModal({ onClose, onJoin }) {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  return (
    <div onClick={onClose} style={{ position:'fixed', inset:0, zIndex:9100, background:'rgba(0,0,0,0.8)', backdropFilter:'blur(6px)', display:'flex', alignItems:'center', justifyContent:'center', padding:20 }}>
      <div onClick={e => e.stopPropagation()} style={{ width:'100%', maxWidth:320, background:'#13131f', border:'1px solid rgba(255,255,255,0.1)', borderRadius:20, padding:'24px 20px', display:'flex', flexDirection:'column', gap:12 }}>
        <p style={{ fontSize:15, fontWeight:800, color:'#e2e8f0', textAlign:'center' }}>🔒 Şifre Gir</p>
        <input value={pw} onChange={e => { setPw(e.target.value); setErr(''); }} type="password" placeholder="Oda şifresi"
          onKeyDown={e => e.key==='Enter' && onJoin(pw, setErr)}
          style={{ padding:'11px 13px', borderRadius:11, border:`1.5px solid ${err?'rgba(239,68,68,0.5)':'rgba(255,255,255,0.12)'}`, background:'rgba(255,255,255,0.04)', color:'#e2e8f0', fontSize:14, outline:'none' }} />
        {err && <p style={{ fontSize:11, color:'#f87171', textAlign:'center' }}>{err}</p>}
        <button onClick={() => onJoin(pw, setErr)}
          style={{ padding:'11px 0', borderRadius:11, border:'none', background:'linear-gradient(135deg,#7c3aed,#a855f7)', color:'#fff', fontSize:14, fontWeight:700, cursor:'pointer' }}>Gir →</button>
      </div>
    </div>
  );
}

function RoomCard({ room, onJoin }) {
  const tc = { design:'#7c3aed', radio:'#f59e0b', both:'#06b6d4' };
  const t = room.type || 'design';
  return (
    <div onClick={onJoin} style={{ padding:'12px 14px', borderRadius:16, background:'rgba(255,255,255,0.02)', border:'1px solid rgba(255,255,255,0.07)', display:'flex', alignItems:'center', gap:11, cursor:'pointer', transition:'border-color 0.15s' }}
      onMouseEnter={e => e.currentTarget.style.borderColor='rgba(124,58,237,0.35)'}
      onMouseLeave={e => e.currentTarget.style.borderColor='rgba(255,255,255,0.07)'}>
      <div style={{ width:38, height:38, borderRadius:10, background:`${tc[t]}18`, border:`1px solid ${tc[t]}30`, display:'flex', alignItems:'center', justifyContent:'center', fontSize:17, flexShrink:0 }}>
        {t==='design'?'🎨':t==='radio'?'🎵':'🎭'}
      </div>
      <div style={{ flex:1, minWidth:0 }}>
        <p style={{ fontSize:13, fontWeight:700, color:'#e2e8f0', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', marginBottom:2 }}>
          {room.ownerName || `Oda #${room.id?.slice(0,6)}`}
        </p>
        <div style={{ display:'flex', alignItems:'center', gap:6 }}>
          <div style={{ width:6, height:6, borderRadius:'50%', background:'#4ade80' }} />
          <span style={{ fontSize:10, color:'#475569' }}>Açık</span>
          {room.isPrivate && <span style={{ fontSize:9, padding:'1px 6px', borderRadius:20, background:'rgba(100,116,139,0.15)', color:'#64748b' }}>🔒</span>}
        </div>
      </div>
      <span style={{ fontSize:11, color:'#a78bfa', fontWeight:700 }}>Katıl →</span>
    </div>
  );
}

export default function Home() {
  const { user, userDoc, setView, VIEWS, itemsVersion, refreshUserDoc, equippedItems: ctxEquipped } = useAuth();
  const activeRoomId = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('ww_room') : null;
  const [slugMap, setSlugMap] = useState({});
  const [rooms, setRooms] = useState([]);
  const [roomsLoading, setRoomsLoading] = useState(true);
  const [createModal, setCreateModal] = useState(false);
  const [pwModal, setPwModal] = useState(null);

  useEffect(() => {
    loadItems(() => {}, itemsVersion).then(({ avatarItems }) => {
      setSlugMap(buildSlugMap(avatarItems));
    }).catch(() => {});
  }, [itemsVersion]);

  useEffect(() => {
    const q = query(collection(db, 'rooms'), where('isActive','==',true), limit(30));
    let unsub = null; let cancelled = false;
    const t = setTimeout(() => {
      if (cancelled) return;
      unsub = onSnapshot(q, snap => {
        const all = snap.docs.map(d => ({ id:d.id, ...d.data() }));
        setRooms(all.filter(r => !r.participantId).sort((a, b) => {
          const at = a.createdAt?.toMillis?.() ?? 0;
          const bt = b.createdAt?.toMillis?.() ?? 0;
          return bt - at;
        }));
        setRoomsLoading(false);
      }, () => setRoomsLoading(false));
    }, 0);
    return () => { cancelled=true; clearTimeout(t); if (unsub) unsub(); };
  }, []);

  const handleJoin = (room) => {
    if (!user) { setView(VIEWS.LOGIN); return; }
    if (room.isPrivate) { setPwModal(room); return; }
    sessionStorage.setItem('ww_join_room', room.id);
    setView(VIEWS.ROOM);
  };

  const handlePwJoin = (pw, setErr) => {
    if (!pwModal) return;
    if (hashPw(pw) !== pwModal.passwordHash) { setErr('Yanlış şifre'); return; }
    setPwModal(null);
    sessionStorage.setItem('ww_join_room', pwModal.id);
    setView(VIEWS.ROOM);
  };

  const handleRoomCreated = async (roomId) => {
    setCreateModal(false);
    sessionStorage.setItem('ww_room', roomId);
    if (refreshUserDoc) await refreshUserDoc();
    setView(VIEWS.ROOM);
  };

  const equipped = ctxEquipped || userDoc?.equippedItems || {};
  const equippedForAvatar = { ...equipped, gravestoneId:null };
  const coins = userDoc?.coins ?? 0;
  const name = userDoc?.displayName || user?.displayName || 'Kullanıcı';
  const isAdmin = userDoc?.isAdmin === true;
  const wwLinked = userDoc?.ww?.verified === true;

  if (!user) {
    return (
      <div style={{ minHeight:'100dvh', background:'#030712', display:'flex', flexDirection:'column' }}>
        <div style={{ padding:'14px 16px', display:'flex', alignItems:'center', justifyContent:'space-between', borderBottom:'1px solid rgba(255,255,255,0.06)' }}>
          <div style={{ display:'flex', alignItems:'center', gap:8 }}>
            <span style={{ fontSize:20 }}>🐺</span>
            <span style={{ fontSize:16, fontWeight:800, color:'#e2e8f0' }}>ikoncan avatar</span>
          </div>
          <button onClick={() => setView(VIEWS.LOGIN)} style={{ padding:'7px 16px', borderRadius:20, border:'1px solid rgba(124,58,237,0.4)', background:'rgba(124,58,237,0.1)', color:'#a78bfa', fontSize:12, fontWeight:700, cursor:'pointer' }}>Giriş Yap</button>
        </div>
        <div style={{ flex:1, display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:20, padding:24 }}>
          <span style={{ fontSize:64 }}>🐺</span>
          <div style={{ textAlign:'center' }}>
            <p style={{ fontSize:22, fontWeight:800, color:'#e2e8f0', marginBottom:8 }}>Hoş Geldin!</p>
            <p style={{ fontSize:14, color:'#475569', lineHeight:1.7 }}>gogıl ile girişyap</p>
          </div>
          <button onClick={() => setView(VIEWS.LOGIN)} style={{ padding:'14px 40px', borderRadius:16, border:'none', background:'linear-gradient(135deg,#7c3aed,#a855f7)', color:'#fff', fontSize:15, fontWeight:700, cursor:'pointer' }}>Giriş Yap</button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight:'100dvh', background:'#030712', display:'flex', flexDirection:'column' }}>
      {createModal && <CreateRoomModal onClose={() => setCreateModal(false)} onCreated={handleRoomCreated} coins={coins} userDoc={userDoc} user={user} />}
      {pwModal && <PasswordModal onClose={() => setPwModal(null)} onJoin={handlePwJoin} />}

      {/* Navbar */}
      <div style={{ padding:'12px 16px', display:'flex', alignItems:'center', justifyContent:'space-between', borderBottom:'1px solid rgba(255,255,255,0.06)', background:'rgba(3,7,18,0.97)', backdropFilter:'blur(12px)', position:'sticky', top:0, zIndex:100, flexShrink:0 }}>
        <div style={{ display:'flex', alignItems:'center', gap:10 }}>
          <span style={{ fontSize:20 }}>🐺</span>
          <div>
            <p style={{ fontSize:11, color:'#334155', lineHeight:1 }}>Merhaba,</p>
            <p style={{ fontSize:14, fontWeight:800, color:'#e2e8f0', lineHeight:1.2 }}>{name}</p>
          </div>
        </div>
        <div style={{ display:'flex', alignItems:'center', gap:8 }}>
          {isAdmin && <button onClick={() => setView(VIEWS.ADMIN)} style={{ padding:'5px 10px', borderRadius:20, fontSize:10, fontWeight:800, background:'rgba(239,68,68,0.12)', border:'1px solid rgba(239,68,68,0.3)', color:'#f87171', cursor:'pointer' }}>ADMIN</button>}
          <div style={{ display:'flex', alignItems:'center', gap:5, padding:'5px 11px', borderRadius:20, background:'rgba(234,179,8,0.1)', border:'1px solid rgba(234,179,8,0.25)' }}>
            <span style={{ fontSize:13 }}>🪙</span>
            <span style={{ fontSize:13, fontWeight:800, color:'#fbbf24' }}>{coins.toLocaleString()}</span>
          </div>
          <NotificationBell />
        </div>
      </div>

      <div style={{ flex:1, overflowY:'auto' }}>
        {/* Avatar */}
        <div style={{ margin:'16px 16px 0', padding:'13px 15px', borderRadius:18, background:'rgba(255,255,255,0.02)', border:'1px solid rgba(255,255,255,0.07)', display:'flex', alignItems:'center', gap:13 }}>
          <div style={{ width:50, height:66, position:'relative', flexShrink:0 }}>
            <AvatarRender equippedItems={equippedForAvatar} slugMap={slugMap} size={50} />
          </div>
          <div style={{ flex:1, minWidth:0 }}>
            <p style={{ fontSize:13, fontWeight:700, color:'#e2e8f0', marginBottom:2 }}>{name}</p>
            {wwLinked ? <p style={{ fontSize:11, color:'#4ade80' }}>🐺 {userDoc.ww.username}</p> : <p style={{ fontSize:11, color:'#334155' }}>Wolvesville bağlı değil</p>}
          </div>
          <button onClick={() => setView(VIEWS.WARDROBE)} style={{ padding:'8px 14px', borderRadius:11, border:'none', background:'linear-gradient(135deg,#7c3aed,#a855f7)', color:'#fff', fontSize:12, fontWeight:700, cursor:'pointer', flexShrink:0 }}>Gardrob →</button>
        </div>

        {/* Aktif oda banner */}
        {activeRoomId && (
          <RoomBanner roomId={activeRoomId} onEnter={() => setView(VIEWS.ROOM)} onLeave={() => { sessionStorage.removeItem('ww_room'); window.location.reload(); }} />
        )}

        {/* WW bağla */}
        {!wwLinked && (
          <div style={{ margin:'10px 16px 0', padding:'12px 15px', borderRadius:16, background:'rgba(124,58,237,0.07)', border:'1px solid rgba(124,58,237,0.2)', display:'flex', alignItems:'center', gap:11 }}>
            <span style={{ fontSize:20 }}>🐺</span>
            <div style={{ flex:1 }}>
              <p style={{ fontSize:13, fontWeight:700, color:'#e2e8f0', marginBottom:1 }}>Wolvesville'i bağla</p>
              <p style={{ fontSize:11, color:'#475569' }}>+100 🪙 kazan</p>
            </div>
            <button onClick={() => setView(VIEWS.PROFILE)} style={{ padding:'7px 12px', borderRadius:10, border:'none', background:'rgba(124,58,237,0.25)', color:'#a78bfa', fontSize:11, fontWeight:700, cursor:'pointer' }}>Bağla →</button>
          </div>
        )}

        {/* Açık Odalar */}
        <div style={{ margin:'18px 16px 0' }}>
          <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:10 }}>
            <div style={{ display:'flex', alignItems:'center', gap:7 }}>
              <p style={{ fontSize:11, fontWeight:700, color:'#334155', textTransform:'uppercase', letterSpacing:'0.1em' }}>Açık Odalar</p>
              <div style={{ display:'flex', alignItems:'center', gap:4 }}>
                <div style={{ width:6, height:6, borderRadius:'50%', background:'#4ade80' }} />
                <span style={{ fontSize:10, color:'#475569' }}>{rooms.length}</span>
              </div>
            </div>
            <button onClick={() => setCreateModal(true)} style={{ padding:'6px 14px', borderRadius:10, border:'none', background:'linear-gradient(135deg,#7c3aed,#a855f7)', color:'#fff', fontSize:11, fontWeight:700, cursor:'pointer' }}>+ Oda Kur</button>
          </div>

          <div style={{ display:'flex', flexDirection:'column', gap:7 }}>
            {roomsLoading && (
              <div style={{ padding:'28px 0', display:'flex', alignItems:'center', justifyContent:'center', gap:10 }}>
                <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
                <div style={{ width:18, height:18, borderRadius:'50%', border:'2px solid rgba(124,58,237,0.2)', borderTopColor:'#7c3aed', animation:'spin 0.8s linear infinite' }} />
                <span style={{ fontSize:12, color:'#334155' }}>Yükleniyor…</span>
              </div>
            )}
            {!roomsLoading && rooms.length === 0 && (
              <div style={{ padding:'32px 0', display:'flex', flexDirection:'column', alignItems:'center', gap:10, opacity:0.45 }}>
                <span style={{ fontSize:34 }}>🚪</span>
                <p style={{ fontSize:13, color:'#334155' }}>Açık oda yok. İlk odayı sen kur!</p>
              </div>
            )}
            {rooms.map(r => <RoomCard key={r.id} room={r} onJoin={() => handleJoin(r)} />)}
          </div>
        </div>

        <div style={{ height:32 }} />
      </div>
    </div>
  );
}