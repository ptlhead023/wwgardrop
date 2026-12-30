import { useEffect, useState } from 'react';
import { collection, query, where, limit, onSnapshot, addDoc, updateDoc, doc, getDoc, serverTimestamp, deleteDoc } from 'firebase/firestore';
import { db } from './firebase';
import { useAuth } from './App';
import AvatarRender from './AvatarRender';
import { loadItems } from './ItemCache';
import { buildSlugMap } from './utils';
import { NotificationBell } from './Notifications';
import { RoomBanner, CreateRoomModal } from './Room';
import { GameRoomBanner, CreateGameRoomModal, hashGamePassword } from './GameRoom';
import { settleGameBet } from './games/match';

/* ─── Şifre ile katılım modalı (design odaları) ─── */
function PasswordModal({ room, onClose, onJoin }) {
  const [pw, setPw]   = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const tryJoin = async () => {
    if (!pw.trim()) { setErr('Şifre boş olamaz'); return; }
    setBusy(true);
    const result = await onJoin(room, pw);
    if (result === 'wrong') { setErr('Yanlış şifre'); setBusy(false); }
  };

  return (
    <div onClick={onClose} style={{ position:'fixed', inset:0, zIndex:9100, background:'rgba(0,0,0,0.8)', backdropFilter:'blur(6px)', display:'flex', alignItems:'center', justifyContent:'center', padding:20 }}>
      <div onClick={e => e.stopPropagation()} style={{ width:'100%', maxWidth:320, background:'#13131f', border:'1px solid rgba(255,255,255,0.1)', borderRadius:20, padding:'28px 22px', display:'flex', flexDirection:'column', gap:14 }}>
        <p style={{ fontSize:16, fontWeight:800, color:'#e2e8f0', textAlign:'center' }}>🔒 Şifre Gir</p>
        <p style={{ fontSize:12, color:'#475569', textAlign:'center', marginTop:-8 }}>
          <strong style={{ color:'#a78bfa' }}>{room.roomName || `#${room.id?.slice(0,4).toUpperCase()}`}</strong> odasına katılmak için
        </p>
        <input
          value={pw} onChange={e => { setPw(e.target.value); setErr(''); }}
          type="password" placeholder="Oda şifresi" autoFocus
          onKeyDown={e => e.key === 'Enter' && tryJoin()}
          style={{ padding:'12px 14px', borderRadius:12, border:`1.5px solid ${err ? 'rgba(239,68,68,0.5)' : 'rgba(255,255,255,0.12)'}`, background:'rgba(255,255,255,0.04)', color:'#e2e8f0', fontSize:14, outline:'none' }}
        />
        {err && <p style={{ fontSize:11, color:'#f87171', textAlign:'center' }}>{err}</p>}
        <button onClick={tryJoin} disabled={busy}
          style={{ padding:'12px 0', borderRadius:12, border:'none', background:'linear-gradient(135deg,#7c3aed,#a855f7)', color:'#fff', fontSize:14, fontWeight:700, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.7 : 1 }}>
          {busy ? '…' : 'Gir →'}
        </button>
      </div>
    </div>
  );
}

/* ─── Oyun odası şifre modalı ─── */
function GamePasswordModal({ room, onClose, onJoin }) {
  const [pw, setPw]   = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const tryJoin = async () => {
    if (!pw.trim()) { setErr('Şifre boş olamaz'); return; }
    setBusy(true);
    const result = await onJoin(room, pw);
    if (result === 'wrong') { setErr('Yanlış şifre'); setBusy(false); }
  };

  return (
    <div onClick={onClose} style={{ position:'fixed', inset:0, zIndex:9100, background:'rgba(0,0,0,0.8)', backdropFilter:'blur(6px)', display:'flex', alignItems:'center', justifyContent:'center', padding:20 }}>
      <div onClick={e => e.stopPropagation()} style={{ width:'100%', maxWidth:320, background:'#13131f', border:'1px solid rgba(255,255,255,0.1)', borderRadius:20, padding:'28px 22px', display:'flex', flexDirection:'column', gap:14 }}>
        <p style={{ fontSize:16, fontWeight:800, color:'#e2e8f0', textAlign:'center' }}>🔒 Oyun Odası Şifresi</p>
        <p style={{ fontSize:12, color:'#475569', textAlign:'center', marginTop:-8 }}>
          <strong style={{ color:'#a78bfa' }}>{room.roomName || `#${room.id?.slice(0,4).toUpperCase()}`}</strong>
        </p>
        <input
          value={pw} onChange={e => { setPw(e.target.value); setErr(''); }}
          type="password" placeholder="Şifre" autoFocus
          onKeyDown={e => e.key === 'Enter' && tryJoin()}
          style={{ padding:'12px 14px', borderRadius:12, border:`1.5px solid ${err ? 'rgba(239,68,68,0.5)' : 'rgba(255,255,255,0.12)'}`, background:'rgba(255,255,255,0.04)', color:'#e2e8f0', fontSize:14, outline:'none' }}
        />
        {err && <p style={{ fontSize:11, color:'#f87171', textAlign:'center' }}>{err}</p>}
        <button onClick={tryJoin} disabled={busy}
          style={{ padding:'12px 0', borderRadius:12, border:'none', background:'linear-gradient(135deg,#7c3aed,#a855f7)', color:'#fff', fontSize:14, fontWeight:700, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.7 : 1 }}>
          {busy ? '…' : 'Gir →'}
        </button>
      </div>
    </div>
  );
}

function hashPw(pw) {
  let h = 0;
  for (let i = 0; i < pw.length; i++) { h = (Math.imul(31, h) + pw.charCodeAt(i)) | 0; }
  return h.toString(16);
}

const GAME_TYPE_EMOJI = { tictactoe:'❌', memory:'🧠', chess:'♟️', default:'🎮' };
const GAME_TYPE_LABEL = { tictactoe:'XOX', memory:'Hafıza', chess:'Satranç', default:'Oyun' };

export default function Home() {
  const { user, userDoc, setView, VIEWS, itemsVersion, refreshUserDoc, equippedItems: ctxEquipped } = useAuth();
  const activeRoomId     = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('ww_room') : null;
  const activeGameRoomId = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('ww_game_room') : null;

  const [slugMap, setSlugMap]                 = useState({});
  const [rooms,   setRooms]                   = useState([]);
  const [roomsLoading, setRoomsLoading]       = useState(true);
  const [gameRooms, setGameRooms]             = useState([]);
  const [gameRoomsLoading, setGameRoomsLoading] = useState(true);
  const [searchQuery, setSearchQuery]         = useState('');
  const [gameSearchQuery, setGameSearchQuery] = useState('');
  const [createModal, setCreateModal]         = useState(() => sessionStorage.getItem('ww_open_create') === '1');
  useEffect(() => { sessionStorage.removeItem('ww_open_create'); }, []);
  const [createGameModal, setCreateGameModal] = useState(false);
  const [pwModal, setPwModal]                 = useState(null);
  const [gamePwModal, setGamePwModal]         = useState(null);
  const [toast, setToast]                     = useState(null);

  const showToast = (msg, ok = true) => { setToast({ msg, ok }); setTimeout(() => setToast(null), 3000); };

  useEffect(() => {
    loadItems(() => {}, itemsVersion).then(({ avatarItems }) => {
      setSlugMap(buildSlugMap(avatarItems));
    }).catch(() => {});
  }, [itemsVersion]);

  // Design odaları
  useEffect(() => {
    let unsub = null; let cancelled = false;
    const t = setTimeout(() => {
      if (cancelled) return;
      const q = query(collection(db, 'rooms'), where('isActive','==',true), limit(60));
      unsub = onSnapshot(q, snap => {
        const all = snap.docs.map(d => ({ id:d.id, ...d.data() }));
        setRooms(all.filter(r => !r.participantId).sort((a,b) => (b.createdAt?.toMillis?.()??0)-(a.createdAt?.toMillis?.()??0)));
        setRoomsLoading(false);
      }, () => setRoomsLoading(false));
    }, 0);
    return () => { cancelled = true; clearTimeout(t); if (unsub) unsub(); };
  }, []);

  // Oyun odaları
  useEffect(() => {
    let unsub = null; let cancelled = false;
    const t = setTimeout(() => {
      if (cancelled) return;
      const q = query(collection(db, 'game_rooms'), where('isActive','==',true), limit(60));
      unsub = onSnapshot(q, snap => {
        const all = snap.docs.map(d => ({ id:d.id, ...d.data() }));
        // Dolu olmayan odalar (katılımcısı yok)
        setGameRooms(all.filter(r => !r.participantId).sort((a,b) => (b.createdAt?.toMillis?.()??0)-(a.createdAt?.toMillis?.()??0)));
        setGameRoomsLoading(false);
      }, () => setGameRoomsLoading(false));
    }, 0);
    return () => { cancelled = true; clearTimeout(t); if (unsub) unsub(); };
  }, []);

  const doJoin     = (roomId) => { sessionStorage.setItem('ww_join_room', roomId);  setView(VIEWS.ROOM); };
  const doGameJoin = (roomId) => { sessionStorage.setItem('ww_game_join', roomId); setView(VIEWS.GAME_ROOM); };

  const handleJoin = (room) => {
    if (!user) { setView(VIEWS.LOGIN); return; }
    if (room.isPrivate) { setPwModal(room); return; }
    doJoin(room.id);
  };

  const handleGameJoin = (room) => {
    if (!user) { setView(VIEWS.LOGIN); return; }
    if (room.isPrivate) { setGamePwModal(room); return; }
    doGameJoin(room.id);
  };

  const handlePwJoin = async (room, pw) => {
    if (hashPw(pw) !== room.passwordHash) return 'wrong';
    setPwModal(null);
    doJoin(room.id);
    return true;
  };

  const handleGamePwJoin = async (room, pw) => {
    if (hashGamePassword(pw) !== room.passwordHash) return 'wrong';
    setGamePwModal(null);
    doGameJoin(room.id);
    return true;
  };

  const handleRoomCreated = async (roomId) => {
    setCreateModal(false);
    sessionStorage.setItem('ww_room', roomId);
    if (refreshUserDoc) await refreshUserDoc();
    setView(VIEWS.ROOM);
  };

  const handleGameRoomCreated = async (roomId) => {
    setCreateGameModal(false);
    sessionStorage.setItem('ww_game_room', roomId);
    if (refreshUserDoc) await refreshUserDoc();
    setView(VIEWS.GAME_ROOM);
  };

  const handleBannerLeave = async () => {
    if (!user || !activeRoomId) { sessionStorage.removeItem('ww_room'); window.location.reload(); return; }
    try {
      const snap = await getDoc(doc(db, 'rooms', activeRoomId));
      if (snap.exists()) {
        const d = snap.data();
        if (d.ownerId === user.uid) {
          await updateDoc(doc(db, 'rooms', activeRoomId), { isActive: false });
          addDoc(collection(db,'rooms',activeRoomId,'messages'), { uid:'system', displayName:'Sistem', text:'Oda sahibi odayı kapattı.', createdAt:serverTimestamp() }).catch(() => {});
          if (d.participantId) {
            updateDoc(doc(db,'users',d.participantId), { activeRoomId:null }).catch(() => {});
          }
        } else if (d.participantId === user.uid) {
          // Katılımcı çıkınca oda kapanır, owner mahsur kalmaz
          await updateDoc(doc(db,'rooms',activeRoomId), { isActive: false, participantId:null, participantName:null });
          addDoc(collection(db,'rooms',activeRoomId,'messages'), { uid:'system', displayName:'Sistem', text:`${userDoc?.displayName || 'Kullanıcı'} odayı terk etti. Oda kapatıldı.`, createdAt:serverTimestamp() }).catch(() => {});
          if (d.ownerId) {
            updateDoc(doc(db,'users',d.ownerId), { activeRoomId:null }).catch(() => {});
          }
        }
        updateDoc(doc(db,'rooms',activeRoomId,'presence',user.uid), { online:false }).catch(() => {});
        deleteDoc(doc(db,'rooms',activeRoomId,'equipped',user.uid)).catch(() => {});
      }
      await updateDoc(doc(db,'users',user.uid), { activeRoomId:null });
    } catch {}
    sessionStorage.removeItem('ww_room');
    sessionStorage.removeItem('ww_join_room');
    if (refreshUserDoc) await refreshUserDoc();
    window.location.reload();
  };

  const handleGameBannerLeave = async () => {
    if (!user || !activeGameRoomId) { sessionStorage.removeItem('ww_game_room'); window.location.reload(); return; }
    try {
      const snap = await getDoc(doc(db,'game_rooms',activeGameRoomId));
      if (snap.exists()) {
        const d = snap.data();
        // Masada bahis varsa oda kapanmadan dağıtılır
        const myRole = d.ownerId === user.uid ? 'X' : d.participantId === user.uid ? 'O' : null;
        if (myRole) await settleGameBet(activeGameRoomId, myRole, { close: true });
        if (d.ownerId === user.uid) {
          await updateDoc(doc(db,'game_rooms',activeGameRoomId), { isActive:false });
          if (d.participantId)
            await updateDoc(doc(db,'users',d.participantId), { activeGameRoomId:null }).catch(() => {});
        } else if (d.participantId === user.uid) {
          // Katılımcı çıkınca oyun odası da kapanır
          await updateDoc(doc(db,'game_rooms',activeGameRoomId), { isActive:false, participantId:null, participantName:null, playerO:null });
          if (d.ownerId)
            updateDoc(doc(db,'users',d.ownerId), { activeGameRoomId:null }).catch(() => {});
        }
        updateDoc(doc(db,'game_rooms',activeGameRoomId,'presence',user.uid), { online:false }).catch(() => {});
      }
      await updateDoc(doc(db,'users',user.uid), { activeGameRoomId:null });
    } catch { window.alert('Odadan çıkılamadı, tekrar dene'); return; }
    sessionStorage.removeItem('ww_game_room');
    sessionStorage.removeItem('ww_game_join');
    if (refreshUserDoc) await refreshUserDoc();
    window.location.reload();
  };

  const equipped          = ctxEquipped || userDoc?.equippedItems || {};
  const equippedForAvatar = { ...equipped, gravestoneId:null };
  const coins    = userDoc?.coins ?? 0;
  const name     = userDoc?.displayName || user?.displayName || 'Kullanıcı';
  const isAdmin  = userDoc?.isAdmin === true;
  const wwLinked = userDoc?.ww?.verified === true || userDoc?.authType === 'ww';
  const isWWUser = userDoc?.authType === 'ww';

  const userRegions = userDoc?.regions ?? [1];

  // Design odaları filtrele
  const regionFilteredRooms = isAdmin ? rooms : rooms.filter(r => userRegions.includes(r.region ?? 1));
  const filteredRooms = searchQuery.trim()
    ? regionFilteredRooms.filter(r => (r.roomName||'').toLowerCase() === searchQuery.trim().toLowerCase())
    : regionFilteredRooms.filter(r => !r.isHidden);

  // Oyun odaları filtrele
  const regionFilteredGameRooms = isAdmin ? gameRooms : gameRooms.filter(r => userRegions.includes(r.region ?? 1));
  const filteredGameRooms = gameSearchQuery.trim()
    ? regionFilteredGameRooms.filter(r => (r.roomName||'').toLowerCase() === gameSearchQuery.trim().toLowerCase())
    : regionFilteredGameRooms.filter(r => !r.isHidden);

  /* ─── Giriş yapmamış ─── */
  if (!user) {
    return (
      <div style={{ minHeight:'100dvh', background:'#030712', display:'flex', flexDirection:'column' }}>
        <div style={{ padding:'14px 16px', display:'flex', alignItems:'center', justifyContent:'space-between', borderBottom:'1px solid rgba(255,255,255,0.06)' }}>
          <div style={{ display:'flex', alignItems:'center', gap:8 }}>
            <span style={{ fontSize:20 }}>🐺</span>
            <span style={{ fontSize:16, fontWeight:800, color:'#e2e8f0' }}>wwgardrop</span>
          </div>
          <button onClick={() => setView(VIEWS.LOGIN)} style={{ padding:'7px 16px', borderRadius:20, border:'1px solid rgba(124,58,237,0.4)', background:'rgba(124,58,237,0.1)', color:'#a78bfa', fontSize:12, fontWeight:700, cursor:'pointer' }}>Giriş Yap</button>
        </div>
        <div style={{ flex:1, display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:20, padding:24 }}>
          <span style={{ fontSize:64 }}>🐺</span>
          <div style={{ textAlign:'center' }}>
            <p style={{ fontSize:22, fontWeight:800, color:'#e2e8f0', marginBottom:8 }}>Hoş Geldin!</p>
            <p style={{ fontSize:14, color:'#475569', lineHeight:1.7 }}>gogıl veya ww ile kayıt/giriş yap</p>
          </div>
          <button onClick={() => setView(VIEWS.LOGIN)} style={{ padding:'14px 40px', borderRadius:16, border:'none', background:'linear-gradient(135deg,#7c3aed,#a855f7)', color:'#fff', fontSize:15, fontWeight:700, cursor:'pointer' }}>Giriş Yap</button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight:'100dvh', background:'#030712', display:'flex', flexDirection:'column' }}>
      {/* Toast */}
      {toast && (
        <div style={{ position:'fixed', top:70, left:'50%', transform:'translateX(-50%)', zIndex:9999, padding:'10px 20px', borderRadius:14, background: toast.ok ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)', border:`1px solid ${toast.ok ? 'rgba(34,197,94,0.4)' : 'rgba(239,68,68,0.4)'}`, color: toast.ok ? '#4ade80' : '#f87171', fontSize:13, fontWeight:600, pointerEvents:'none', whiteSpace:'nowrap' }}>
          {toast.msg}
        </div>
      )}

      {/* Modaller */}
      {createModal     && <CreateRoomModal     onClose={() => setCreateModal(false)}     onCreated={handleRoomCreated}     coins={coins} userDoc={userDoc} user={user} />}
      {createGameModal && <CreateGameRoomModal onClose={() => setCreateGameModal(false)} onCreated={handleGameRoomCreated} coins={coins} userDoc={userDoc} user={user} />}
      {pwModal     && <PasswordModal     room={pwModal}     onClose={() => setPwModal(null)}     onJoin={handlePwJoin} />}
      {gamePwModal && <GamePasswordModal room={gamePwModal} onClose={() => setGamePwModal(null)} onJoin={handleGamePwJoin} />}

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

      <div className="home-body" style={{ flex:1, overflowY:'auto' }}>
        {/* Avatar kartı */}
        <div style={{ margin:'16px 16px 0', padding:'13px 15px', borderRadius:18, background:'rgba(255,255,255,0.02)', border:'1px solid rgba(255,255,255,0.07)', display:'flex', alignItems:'center', gap:13 }}>
          <div style={{ width:50, height:66, position:'relative', flexShrink:0 }}>
            <AvatarRender equippedItems={equippedForAvatar} slugMap={slugMap} size={50} />
          </div>
          <div style={{ flex:1, minWidth:0 }}>
            <p style={{ fontSize:13, fontWeight:700, color:'#e2e8f0', marginBottom:2 }}>{name}</p>
            {wwLinked
              ? <p style={{ fontSize:11, color:'#4ade80' }}>🐺 {userDoc?.ww?.username || userDoc?.displayName}</p>
              : <p style={{ fontSize:11, color:'#334155' }}>Wolvesville bağlı değil</p>
            }
          </div>
          <button onClick={() => setCreateModal(true)} style={{ padding:'8px 14px', borderRadius:11, border:'none', background:'linear-gradient(135deg,#7c3aed,#a855f7)', color:'#fff', fontSize:12, fontWeight:700, cursor:'pointer', flexShrink:0 }}>+ Oda Kur</button>
        </div>

        {/* Aktif design oda banner */}
        {activeRoomId && <RoomBanner roomId={activeRoomId} onEnter={() => setView(VIEWS.ROOM)} onLeave={handleBannerLeave} />}

        {/* Aktif oyun odası banner */}
        {activeGameRoomId && <GameRoomBanner roomId={activeGameRoomId} onEnter={() => setView(VIEWS.GAME_ROOM)} onLeave={handleGameBannerLeave} />}

        {/* WW bağla */}
        {!wwLinked && !isWWUser && (
          <div style={{ margin:'10px 16px 0', padding:'12px 15px', borderRadius:16, background:'rgba(124,58,237,0.07)', border:'1px solid rgba(124,58,237,0.2)', display:'flex', alignItems:'center', gap:11 }}>
            <span style={{ fontSize:20 }}>🐺</span>
            <div style={{ flex:1 }}>
              <p style={{ fontSize:13, fontWeight:700, color:'#e2e8f0', marginBottom:1 }}>Wolvesville'i bağla</p>
              <p style={{ fontSize:11, color:'#475569' }}>+1000 🪙 + gül geliri kazan</p>
            </div>
            <button onClick={() => setView(VIEWS.PROFILE)} style={{ padding:'7px 12px', borderRadius:10, border:'none', background:'rgba(124,58,237,0.25)', color:'#a78bfa', fontSize:11, fontWeight:700, cursor:'pointer' }}>Bağla →</button>
          </div>
        )}

        {/* ── Design Odaları ── */}
        <div className="home-sec" style={{ margin:'18px 16px 0' }}>
          <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:10 }}>
            <div style={{ display:'flex', alignItems:'center', gap:7 }}>
              <p style={{ fontSize:11, fontWeight:700, color:'#334155', textTransform:'uppercase', letterSpacing:'0.1em' }}>🎨 Açık Odalar</p>
              <div style={{ display:'flex', alignItems:'center', gap:4 }}>
                <div style={{ width:6, height:6, borderRadius:'50%', background:'#4ade80' }} />
                <span style={{ fontSize:10, color:'#475569' }}>{filteredRooms.length}</span>
              </div>
            </div>
            <button onClick={() => setCreateModal(true)} style={{ padding:'6px 14px', borderRadius:10, border:'none', background:'linear-gradient(135deg,#7c3aed,#a855f7)', color:'#fff', fontSize:11, fontWeight:700, cursor:'pointer' }}>
              + Oda Kur
            </button>
          </div>

          {/* Arama */}
          <div style={{ display:'flex', alignItems:'center', gap:8, background:'rgba(255,255,255,0.04)', borderRadius:12, border:'1px solid rgba(255,255,255,0.08)', padding:'0 12px', marginBottom:10 }}>
            <span style={{ fontSize:13, color:'#334155' }}>🔍</span>
            <input value={searchQuery} onChange={e => setSearchQuery(e.target.value)} placeholder="Oda adı ara…"
              style={{ flex:1, background:'none', border:'none', color:'#e2e8f0', fontSize:13, outline:'none', padding:'10px 0' }} />
            {searchQuery && <button onClick={() => setSearchQuery('')} style={{ background:'none', border:'none', color:'#475569', cursor:'pointer', fontSize:15 }}>✕</button>}
          </div>
          {searchQuery && <p style={{ fontSize:10, color:'#334155', marginBottom:8 }}>Tam oda adı aranıyor (gizli odalar dahil)</p>}

          {/* Design oda kartları */}
          <div style={{ display:'flex', flexDirection:'column', gap:7 }}>
            {roomsLoading && (
              <div style={{ padding:'28px 0', display:'flex', alignItems:'center', justifyContent:'center', gap:10 }}>
                <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
                <div style={{ width:18, height:18, borderRadius:'50%', border:'2px solid rgba(124,58,237,0.2)', borderTopColor:'#7c3aed', animation:'spin 0.8s linear infinite' }} />
                <span style={{ fontSize:12, color:'#334155' }}>Yükleniyor…</span>
              </div>
            )}
            {!roomsLoading && filteredRooms.length === 0 && (
              <div style={{ padding:'28px 0', display:'flex', flexDirection:'column', alignItems:'center', gap:10, opacity:0.45 }}>
                <span style={{ fontSize:34 }}>🚪</span>
                <p style={{ fontSize:13, color:'#334155' }}>
                  {searchQuery ? 'Arama sonucu bulunamadı' : 'Açık oda yok. İlk odayı sen kur!'}
                </p>
              </div>
            )}
            {filteredRooms.map(r => (
              <div key={r.id} onClick={() => handleJoin(r)}
                style={{ padding:'12px 14px', borderRadius:16, background:'rgba(255,255,255,0.02)', border:'1px solid rgba(255,255,255,0.07)', display:'flex', alignItems:'center', gap:11, cursor:'pointer', transition:'border-color 0.15s' }}
                onMouseEnter={e => e.currentTarget.style.borderColor = 'rgba(124,58,237,0.35)'}
                onMouseLeave={e => e.currentTarget.style.borderColor = 'rgba(255,255,255,0.07)'}
              >
                <div style={{ width:36, height:36, borderRadius:10, background:'rgba(124,58,237,0.1)', border:'1px solid rgba(124,58,237,0.2)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:16, flexShrink:0 }}>🎨</div>
                <div style={{ flex:1, minWidth:0 }}>
                  <p style={{ fontSize:13, fontWeight:700, color:'#e2e8f0', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', marginBottom:2 }}>
                    {r.roomName || `#${r.id?.slice(0,4).toUpperCase()}`}
                  </p>
                  <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                    <div style={{ width:6, height:6, borderRadius:'50%', background:'#4ade80' }} />
                    <span style={{ fontSize:10, color:'#475569' }}>
                      {r.isAnon ? 'Anonim' : (r.ownerDisplayName || r.ownerName || '?')}
                    </span>
                    {r.isPrivate && <span style={{ fontSize:9, padding:'1px 6px', borderRadius:20, background:'rgba(100,116,139,0.15)', color:'#64748b' }}>🔒 Şifreli</span>}
                    {r.isHidden && searchQuery && <span style={{ fontSize:9, padding:'1px 6px', borderRadius:20, background:'rgba(251,191,36,0.1)', color:'#fbbf24' }}>👁 Gizli</span>}
                  </div>
                </div>
                <span style={{ fontSize:11, color:'#a78bfa', fontWeight:700 }}>Katıl →</span>
              </div>
            ))}
          </div>
        </div>

        {/* ── Oyun Odaları ── */}
        <div className="home-sec" style={{ margin:'24px 16px 0' }}>
          <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:10 }}>
            <div style={{ display:'flex', alignItems:'center', gap:7 }}>
              <p style={{ fontSize:11, fontWeight:700, color:'#334155', textTransform:'uppercase', letterSpacing:'0.1em' }}>🎮 Oyun Odaları</p>
              <div style={{ display:'flex', alignItems:'center', gap:4 }}>
                <div style={{ width:6, height:6, borderRadius:'50%', background:'#f59e0b' }} />
                <span style={{ fontSize:10, color:'#475569' }}>{filteredGameRooms.length}</span>
              </div>
            </div>
            <button onClick={() => setCreateGameModal(true)}
              style={{ padding:'6px 14px', borderRadius:10, border:'none', background:'linear-gradient(135deg,#d97706,#f59e0b)', color:'#fff', fontSize:11, fontWeight:700, cursor:'pointer' }}>
              + Oyun Kur
            </button>
          </div>

          {/* Arama */}
          <div style={{ display:'flex', alignItems:'center', gap:8, background:'rgba(255,255,255,0.04)', borderRadius:12, border:'1px solid rgba(255,255,255,0.08)', padding:'0 12px', marginBottom:10 }}>
            <span style={{ fontSize:13, color:'#334155' }}>🔍</span>
            <input value={gameSearchQuery} onChange={e => setGameSearchQuery(e.target.value)} placeholder="Oyun odası ara…"
              style={{ flex:1, background:'none', border:'none', color:'#e2e8f0', fontSize:13, outline:'none', padding:'10px 0' }} />
            {gameSearchQuery && <button onClick={() => setGameSearchQuery('')} style={{ background:'none', border:'none', color:'#475569', cursor:'pointer', fontSize:15 }}>✕</button>}
          </div>
          {gameSearchQuery && <p style={{ fontSize:10, color:'#334155', marginBottom:8 }}>Tam oda adı aranıyor (gizli odalar dahil)</p>}

          {/* Oyun oda kartları */}
          <div style={{ display:'flex', flexDirection:'column', gap:7 }}>
            {gameRoomsLoading && (
              <div style={{ padding:'28px 0', display:'flex', alignItems:'center', justifyContent:'center', gap:10 }}>
                <div style={{ width:18, height:18, borderRadius:'50%', border:'2px solid rgba(245,158,11,0.2)', borderTopColor:'#f59e0b', animation:'spin 0.8s linear infinite' }} />
                <span style={{ fontSize:12, color:'#334155' }}>Yükleniyor…</span>
              </div>
            )}
            {!gameRoomsLoading && filteredGameRooms.length === 0 && (
              <div style={{ padding:'28px 0', display:'flex', flexDirection:'column', alignItems:'center', gap:10, opacity:0.45 }}>
                <span style={{ fontSize:34 }}>🎮</span>
                <p style={{ fontSize:13, color:'#334155' }}>
                  {gameSearchQuery ? 'Arama sonucu bulunamadı' : 'Açık oyun odası yok. İlk odayı sen kur!'}
                </p>
              </div>
            )}
            {filteredGameRooms.map(r => {
              const gEmoji = GAME_TYPE_EMOJI[r.gameType] || GAME_TYPE_EMOJI.default;
              const gLabel = GAME_TYPE_LABEL[r.gameType] || GAME_TYPE_LABEL.default;
              return (
                <div key={r.id} onClick={() => handleGameJoin(r)}
                  style={{ padding:'12px 14px', borderRadius:16, background:'rgba(255,255,255,0.02)', border:'1px solid rgba(255,255,255,0.07)', display:'flex', alignItems:'center', gap:11, cursor:'pointer', transition:'border-color 0.15s' }}
                  onMouseEnter={e => e.currentTarget.style.borderColor = 'rgba(245,158,11,0.35)'}
                  onMouseLeave={e => e.currentTarget.style.borderColor = 'rgba(255,255,255,0.07)'}
                >
                  <div style={{ width:36, height:36, borderRadius:10, background:'rgba(245,158,11,0.1)', border:'1px solid rgba(245,158,11,0.2)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:18, flexShrink:0 }}>{gEmoji}</div>
                  <div style={{ flex:1, minWidth:0 }}>
                    <p style={{ fontSize:13, fontWeight:700, color:'#e2e8f0', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', marginBottom:2 }}>
                      {r.roomName || `#${r.id?.slice(0,4).toUpperCase()}`}
                    </p>
                    <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                      <span style={{ fontSize:9, padding:'1px 7px', borderRadius:20, background:'rgba(245,158,11,0.12)', color:'#fbbf24', fontWeight:700 }}>{gLabel}</span>
                      <span style={{ fontSize:10, color:'#475569' }}>
                        {r.isAnon ? 'Anonim' : (r.ownerDisplayName || r.ownerName || '?')}
                      </span>
                      {r.isPrivate && <span style={{ fontSize:9, padding:'1px 6px', borderRadius:20, background:'rgba(100,116,139,0.15)', color:'#64748b' }}>🔒</span>}
                      {r.pendingBet > 0 && <span style={{ fontSize:10, color:'#fbbf24', fontWeight:700 }}>🪙 {r.pendingBet}</span>}
                      {r.isHidden && gameSearchQuery && <span style={{ fontSize:9, padding:'1px 6px', borderRadius:20, background:'rgba(251,191,36,0.1)', color:'#fbbf24' }}>👁</span>}
                    </div>
                  </div>
                  <span style={{ fontSize:11, color:'#fbbf24', fontWeight:700 }}>Oyna →</span>
                </div>
              );
            })}
          </div>
        </div>

        <div style={{ height:32 }} />
      </div>
    </div>
  );
}