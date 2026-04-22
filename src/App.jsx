import { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { doc, getDoc, setDoc, serverTimestamp, onSnapshot } from 'firebase/firestore';
import { auth, db } from './firebase';
import Login    from './Login';
import Home     from './Home';
import Profile  from './Profile';
import Admin    from './Admin';
import Shop     from './Shop';
import Room     from './Room';
import GameRoom from './GameRoom';

export const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

export const VIEWS = {
  LOGIN:      'login',
  HOME:       'home',
  WARDROBE:   'wardrobe',
  PROFILE:    'profile',
  ADMIN:      'admin',
  SHOP:       'shop',
  ROOM:       'room',
  GAME_ROOM:  'game_room',
};

const NAV_ITEMS = [
  { view: VIEWS.HOME,    icon: '🏠', label: 'Ana Sayfa' },
  { view: VIEWS.SHOP,    icon: '🛒', label: 'Mağaza'    },
  { view: VIEWS.PROFILE, icon: '👤', label: 'Profil'    },
];

const LS_EQUIPPED_KEY = 'ww_equipped';

export function lsGetEquipped() {
  try { return JSON.parse(localStorage.getItem(LS_EQUIPPED_KEY) || 'null'); }
  catch { return null; }
}
export function lsSetEquipped(eq) {
  try { localStorage.setItem(LS_EQUIPPED_KEY, JSON.stringify(eq)); }
  catch {}
}

function LoadingScreen() {
  return (
    <div style={{ position:'fixed', inset:0, background:'#030712', display:'flex', alignItems:'center', justifyContent:'center' }}>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
      <div style={{ width:36, height:36, borderRadius:'50%', border:'3px solid rgba(124,58,237,0.2)', borderTopColor:'#7c3aed', animation:'spin 0.8s linear infinite' }} />
    </div>
  );
}

function MaintenanceBanner({ message }) {
  return (
    <div style={{ position:'fixed', inset:0, background:'#030712', display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:16, padding:32 }}>
      <span style={{ fontSize:52 }}>🔧</span>
      <p style={{ fontSize:20, fontWeight:700, color:'#e2e8f0', textAlign:'center' }}>Bakım Modu</p>
      <p style={{ fontSize:14, color:'#64748b', textAlign:'center', maxWidth:360 }}>{message || 'Sistem bakımda. Lütfen daha sonra tekrar deneyin.'}</p>
    </div>
  );
}

function BannedScreen({ onLogout }) {
  return (
    <div style={{ position:'fixed', inset:0, background:'#030712', display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:16 }}>
      <span style={{ fontSize:48 }}>🚫</span>
      <p style={{ fontSize:18, fontWeight:700, color:'#f87171' }}>Hesabınız askıya alındı.</p>
      <button onClick={onLogout} style={{ padding:'10px 24px', borderRadius:12, border:'none', background:'rgba(239,68,68,0.15)', color:'#f87171', fontSize:13, cursor:'pointer' }}>Çıkış Yap</button>
    </div>
  );
}

function UsernameModal({ onSave }) {
  const [val,  setVal]  = useState('');
  const [busy, setBusy] = useState(false);
  const [err,  setErr]  = useState('');
  const valid = val.trim().length >= 2;

  const submit = async () => {
    const trimmed = val.trim();
    if (trimmed.length < 2)  return setErr('En az 2 karakter girin.');
    if (trimmed.length > 24) return setErr('En fazla 24 karakter.');
    setBusy(true); setErr('');
    try { await onSave(trimmed); }
    catch { setErr('Kaydedilemedi, tekrar deneyin.'); setBusy(false); }
  };

  return (
    <div style={{ position:'fixed', inset:0, zIndex:9999, background:'rgba(3,7,18,0.95)', backdropFilter:'blur(6px)', display:'flex', alignItems:'center', justifyContent:'center', padding:20 }}>
      <div style={{ width:'100%', maxWidth:360, background:'#0f1117', border:'1px solid rgba(255,255,255,0.08)', borderRadius:24, padding:'36px 28px', display:'flex', flexDirection:'column', gap:18, alignItems:'center' }}>
        <span style={{ fontSize:48 }}>🐺</span>
        <div style={{ textAlign:'center' }}>
          <p style={{ fontSize:18, fontWeight:800, color:'#e2e8f0', marginBottom:6 }}>Hoş geldin!</p>
          <p style={{ fontSize:13, color:'#475569', lineHeight:1.6 }}>Kendine bir kullanıcı adı seç.</p>
        </div>
        <input
          autoFocus value={val}
          onChange={e => { setVal(e.target.value); setErr(''); }}
          onKeyDown={e => e.key === 'Enter' && submit()}
          maxLength={24} placeholder="Kullanıcı adı…"
          style={{ width:'100%', padding:'12px 16px', borderRadius:14, border:`1.5px solid ${err ? 'rgba(239,68,68,0.5)' : 'rgba(255,255,255,0.1)'}`, background:'rgba(255,255,255,0.04)', color:'#e2e8f0', fontSize:15, outline:'none', boxSizing:'border-box', textAlign:'center', fontWeight:700 }}
        />
        {err && <p style={{ fontSize:12, color:'#f87171', marginTop:-8 }}>{err}</p>}
        <button
          onClick={submit} disabled={busy || !valid}
          style={{ width:'100%', padding:'13px 0', borderRadius:14, border:'none', background: valid ? 'linear-gradient(135deg,#7c3aed,#a855f7)' : 'rgba(255,255,255,0.06)', color: valid ? '#fff' : '#334155', fontSize:14, fontWeight:700, cursor: valid ? 'pointer' : 'default', boxShadow: valid ? '0 4px 18px rgba(124,58,237,0.35)' : 'none', transition:'all 0.15s' }}
        >
          {busy ? 'Kaydediliyor…' : 'Devam Et →'}
        </button>
      </div>
    </div>
  );
}

function BottomNav({ view, setView }) {
  return (
    <div style={{ position:'fixed', bottom:0, left:0, right:0, zIndex:1000, background:'rgba(9,9,18,0.97)', backdropFilter:'blur(14px)', borderTop:'1px solid rgba(255,255,255,0.07)', display:'flex', height:60, paddingBottom:'env(safe-area-inset-bottom)' }}>
      {NAV_ITEMS.map(item => {
        const active = view === item.view;
        return (
          <button key={item.view} onClick={() => setView(item.view)}
            style={{ flex:1, display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:3, border:'none', background:'none', cursor:'pointer', color: active ? '#a78bfa' : '#334155', transition:'color 0.15s', position:'relative' }}>
            <span style={{ fontSize:20, filter: active ? 'none' : 'grayscale(1) opacity(0.35)', transition:'filter 0.15s' }}>{item.icon}</span>
            <span style={{ fontSize:9, fontWeight:700, letterSpacing:'0.06em', textTransform:'uppercase' }}>{item.label}</span>
            {active && <div style={{ position:'absolute', bottom:0, width:32, height:2, borderRadius:'1px 1px 0 0', background:'#7c3aed' }} />}
          </button>
        );
      })}
    </div>
  );
}

async function fetchClientIP() {
  try {
    const r = await fetch('https://api.ipify.org?format=json');
    const j = await r.json();
    return j.ip || null;
  } catch { return null; }
}

async function createUserDoc(firebaseUser) {
  const ref  = doc(db, 'users', firebaseUser.uid);
  const snap = await getDoc(ref);
  const ip   = await fetchClientIP();
  if (!snap.exists()) {
    await setDoc(ref, {
      displayName:    null,
      googleEmail:    firebaseUser.email || null,
      authType:       'google',
      coins:          50,
      friendSlots:    3,
      friends:        [],
      isAnonymous:    false,
      isBanned:       false,
      isAdmin:        false,
      fingerprint:    null,
      ipv4:           ip,
      ipv6:           null,
      createdAt:      serverTimestamp(),
      lastLoginAt:    serverTimestamp(),
      ww:             null,
      wardrobes:      [],
      wardrobeSlots:  2,
      wardrobeHidden: false,
      favorites:      {},
      favoriteSlots:  5,
      equippedItems: {
        bodyPaintSlug:'skin-2', skinColor:2,
        avatarClothesBodyId:null, avatarEyesId:null, avatarHairId:null,
        avatarHatId:null, avatarGlassesId:null, avatarFrontId:null,
        avatarBackId:null, avatarMaskId:null, avatarMouthId:null,
        gravestoneId:null, badgeId:null,
      },
    });
    return true;
  }
  await setDoc(ref, { lastLoginAt: serverTimestamp(), ipv4: ip }, { merge: true });
  return false;
}

export default function App() {
  const [authUser,     setAuthUser]     = useState(undefined);
  const [userDoc,      setUserDoc]      = useState(null);
  const [view,         setView]         = useState(VIEWS.HOME);
  const [maintenance,  setMaintenance]  = useState(null);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [needsName,    setNeedsName]    = useState(false);
  const [itemsVersion, setItemsVersion] = useState(null);

  const userDocUnsubRef = useRef(null);

  // ── Admin config dinleyici ──────────────────────────────────
  useEffect(() => {
    const unsub = onSnapshot(doc(db, 'admin', 'config'), (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        setMaintenance(data.maintenanceMode ? (data.maintenanceMessage || '') : null);
        setItemsVersion(data.itemsVersion || null);
      } else {
        setMaintenance(null);
      }
      setConfigLoaded(true);
    }, () => setConfigLoaded(true));
    return unsub;
  }, []);

  // ── userDoc gerçek zamanlı dinleyici ──────────────────────────────────
  const startUserDocListener = useCallback((uid) => {
    if (userDocUnsubRef.current) {
      userDocUnsubRef.current();
      userDocUnsubRef.current = null;
    }
    const unsub = onSnapshot(doc(db, 'users', uid), (snap) => {
      if (snap.exists()) {
        const data = { id: uid, ...snap.data() };
        setUserDoc(data);
        if (data.equippedItems) lsSetEquipped(data.equippedItems);
      }
    }, (err) => {
      console.error('userDoc listener error:', err);
    });
    userDocUnsubRef.current = unsub;
  }, []);

  const stopUserDocListener = useCallback(() => {
    if (userDocUnsubRef.current) {
      userDocUnsubRef.current();
      userDocUnsubRef.current = null;
    }
  }, []);

  // ── Auth state ──────────────────────────────────────────────
  useEffect(() => {
    const wwUid  = sessionStorage.getItem('ww_uid');
    const wwNick = sessionStorage.getItem('ww_nick');

    if (wwUid) {
      (async () => {
        try {
          const snap = await getDoc(doc(db, 'users', wwUid));
          if (snap.exists()) {
            const data = { id: wwUid, ...snap.data() };
            setAuthUser({ uid: wwUid, displayName: wwNick || data.displayName, isWW: true });
            setUserDoc(data);
            if (data.equippedItems) lsSetEquipped(data.equippedItems);
            startUserDocListener(wwUid);
            // Aktif oyun odası kontrolü
            const ssGameRoom = sessionStorage.getItem('ww_game_room') || sessionStorage.getItem('ww_game_join');
            const fsGameRoom = data?.activeGameRoomId;
            if (ssGameRoom || fsGameRoom) {
              if (fsGameRoom && !sessionStorage.getItem('ww_game_room') && !sessionStorage.getItem('ww_game_join'))
                sessionStorage.setItem('ww_game_room', fsGameRoom);
              setView(VIEWS.GAME_ROOM);
            } else {
              // Design odası kontrolü
              const ssRoom = sessionStorage.getItem('ww_room') || sessionStorage.getItem('ww_join_room');
              const fsRoom = data?.activeRoomId;
              if (ssRoom || fsRoom) {
                if (fsRoom && !sessionStorage.getItem('ww_room') && !sessionStorage.getItem('ww_join_room'))
                  sessionStorage.setItem('ww_room', fsRoom);
                setView(VIEWS.ROOM);
              } else {
                setView(VIEWS.HOME);
              }
            }
            fetchClientIP().then(ip => {
              if (ip) setDoc(doc(db, 'users', wwUid), { lastLoginAt: serverTimestamp(), ipv4: ip }, { merge: true }).catch(() => {});
            });
          } else {
            sessionStorage.removeItem('ww_uid');
            sessionStorage.removeItem('ww_nick');
          }
        } catch {
          sessionStorage.removeItem('ww_uid');
          sessionStorage.removeItem('ww_nick');
        }
      })();
      return;
    }

    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        await createUserDoc(firebaseUser);
        setAuthUser(firebaseUser);
        const snap = await getDoc(doc(db, 'users', firebaseUser.uid));
        const data = snap.exists() ? { id: firebaseUser.uid, ...snap.data() } : null;
        setUserDoc(data);
        if (!data?.displayName) setNeedsName(true);
        if (data?.equippedItems) lsSetEquipped(data.equippedItems);
        startUserDocListener(firebaseUser.uid);
        // Aktif oyun odası kontrolü (design odalarından önce)
        const ssGameRoom = sessionStorage.getItem('ww_game_room') || sessionStorage.getItem('ww_game_join');
        const fsGameRoom = data?.activeGameRoomId;
        if (ssGameRoom || fsGameRoom) {
          if (fsGameRoom && !sessionStorage.getItem('ww_game_room') && !sessionStorage.getItem('ww_game_join'))
            sessionStorage.setItem('ww_game_room', fsGameRoom);
          setView(VIEWS.GAME_ROOM);
        } else {
          const ssRoom = sessionStorage.getItem('ww_room') || sessionStorage.getItem('ww_join_room');
          const fsRoom = data?.activeRoomId;
          if (ssRoom || fsRoom) {
            if (fsRoom && !sessionStorage.getItem('ww_room') && !sessionStorage.getItem('ww_join_room'))
              sessionStorage.setItem('ww_room', fsRoom);
            setView(VIEWS.ROOM);
          } else {
            setView(VIEWS.HOME);
          }
        }
      } else {
        stopUserDocListener();
        setAuthUser(null);
        setUserDoc(null);
        setNeedsName(false);
      }
    });
    return () => { unsub(); stopUserDocListener(); };
  }, [startUserDocListener, stopUserDocListener]);

  // ── Çıkış ──────────────────────────────────────────────────
  const logout = async () => {
    stopUserDocListener();
    if (authUser?.isWW) {
      sessionStorage.removeItem('ww_uid');
      sessionStorage.removeItem('ww_nick');
    } else {
      await signOut(auth);
    }
    setAuthUser(null);
    setUserDoc(null);
    setNeedsName(false);
    setView(VIEWS.HOME);
  };

  const refreshUserDoc = useCallback(async () => {
    if (!authUser) return;
    const uid = authUser.uid;
    const snap = await getDoc(doc(db, 'users', uid));
    if (snap.exists()) {
      const data = { id: uid, ...snap.data() };
      setUserDoc(data);
      if (data.equippedItems) lsSetEquipped(data.equippedItems);
    }
  }, [authUser]);

  const saveUsername = async (name) => {
    await setDoc(doc(db, 'users', authUser.uid), { displayName: name }, { merge: true });
    setNeedsName(false);
  };

  useEffect(() => {
    if (!authUser) return;
    const flush = async () => {
      const eq = lsGetEquipped();
      if (!eq) return;
      try {
        await setDoc(doc(db, 'users', authUser.uid), { equippedItems: eq }, { merge: true });
      } catch {}
    };
    window.addEventListener('beforeunload', flush);
    return () => window.removeEventListener('beforeunload', flush);
  }, [authUser]);

  // ── Render ─────────────────────────────────────────────────
  if (!configLoaded || authUser === undefined) return <LoadingScreen />;
  if (maintenance !== null && !userDoc?.isAdmin) return <MaintenanceBanner message={maintenance} />;
  if (userDoc?.isBanned) return <BannedScreen onLogout={logout} />;

  const ctx = {
    user: authUser, userDoc, logout, refreshUserDoc,
    setView, VIEWS, itemsVersion,
  };
  const showNav = !!authUser && view !== VIEWS.LOGIN && view !== VIEWS.ADMIN && view !== VIEWS.ROOM && view !== VIEWS.GAME_ROOM;

  return (
    <AuthContext.Provider value={ctx}>
      {needsName && <UsernameModal onSave={saveUsername} />}
      <div style={{ paddingBottom: showNav ? 60 : 0, minHeight:'100dvh', background:'#030712' }}>
        {view === VIEWS.LOGIN     && <Login />}
        {view === VIEWS.HOME      && <Home />}
        {view === VIEWS.PROFILE   && <Profile />}
        {view === VIEWS.SHOP      && <Shop />}
        {view === VIEWS.ADMIN     && <Admin />}
        {view === VIEWS.ROOM      && <Room />}
        {view === VIEWS.GAME_ROOM && <GameRoom />}
      </div>
      {showNav && <BottomNav view={view} setView={setView} />}
    </AuthContext.Provider>
  );
}