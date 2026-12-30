import { userRef } from './userRef';
import { useState, useEffect, useRef } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { auth, provider, db } from './firebase';
import { wwFetch, hasWwKey, NO_KEY_MESSAGE } from './wwApi';
import { saveSession, rememberName, getLastName, loginAsGuest, GUEST_REGION } from './session';
import {
  doc, getDoc, setDoc, serverTimestamp, collection, query,
  where, getDocs, addDoc,
} from 'firebase/firestore';
import './Login.css';

const WW_MODE = { LOGIN: 'login', REGISTER: 'register' };
const WW_STEP = { FORM: 'form', VERIFY: 'verify' };
const SCREEN  = { HOME: 'home', WW: 'ww', GUEST: 'guest' };

const COOLDOWN_KEY = 'ww_reg_cooldown';
const COOLDOWN_MS = 10 * 60 * 1000;

/** WW API: Oyuncu bilgilerini çek (biyografi + id + roses) */
async function fetchWWPlayer(nickname) {
  try {
    const res = await wwFetch(`/players/search?username=${encodeURIComponent(nickname)}`);
    if (!res.ok) return null;
    const data = await res.json();
    if (!data) return null;
    const sentRoses     = data.sentRosesCount     ?? data.sentRoses     ?? -1;
    const receivedRoses = data.receivedRosesCount ?? data.receivedRoses ?? -1;
    return {
      id: data.id ?? null,
      personalMessage: data.personalMessage ?? null,
      sentRoses, receivedRoses,
      rosesPrivate: sentRoses === -1 || receivedRoses === -1,
    };
  } catch {
    return null;
  }
}

function Spinner() {
  return (
    <>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
      <div style={{
        width: 18, height: 18, borderRadius: '50%',
        border: '2px solid rgba(255,255,255,0.2)',
        borderTopColor: '#fff',
        animation: 'spin 0.7s linear infinite',
        display: 'inline-block',
      }} />
    </>
  );
}

function inputStyle(extra = {}) {
  return {
    width: '100%', padding: '12px 14px', borderRadius: 12,
    border: '1px solid rgba(255,255,255,0.1)',
    background: 'rgba(255,255,255,0.04)',
    color: '#e2e8f0', fontSize: 14, outline: 'none',
    boxSizing: 'border-box', transition: 'border 0.2s',
    ...extra,
  };
}

// Yıldızlar sabit konumlu — her render'da yer değiştirmesin
const STARS = Array.from({ length: 46 }, (_, i) => ({
  left: (i * 61.8) % 100,
  top: (i * 37.3) % 62,
  size: 1 + (i % 3) * 0.6,
  delay: (i % 9) * 0.45,
}));

const FIREFLIES = Array.from({ length: 14 }, (_, i) => ({
  left: (i * 41.7 + 6) % 96,
  bottom: 30 + ((i * 53) % 190),
  delay: (i % 7) * 0.6,
  time: 4 + (i % 4),
}));

const TITLE = 'WW Gardrop';

function greeting() {
  const h = new Date().getHours();
  if (h < 5)  return 'İyi geceler';
  if (h < 12) return 'Günaydın';
  if (h < 18) return 'İyi günler';
  return 'İyi akşamlar';
}

function Scene() {
  return (
    <div className="lg-scene" aria-hidden="true">
      {STARS.map((s, i) => (
        <span key={i} className="lg-star" style={{ left: `${s.left}%`, top: `${s.top}%`, width: s.size, height: s.size, animationDelay: `${s.delay}s` }} />
      ))}
      <div className="lg-moon" />
      <span className="lg-shoot" /><span className="lg-shoot two" />
      <div className="lg-fog" />
      {FIREFLIES.map((f, i) => (
        <span key={`f${i}`} className="lg-firefly" style={{ left: `${f.left}%`, bottom: `${f.bottom}px`, animationDelay: `${f.delay}s`, animationDuration: `${f.time}s` }} />
      ))}
      <svg className="lg-village" viewBox="0 0 400 110" preserveAspectRatio="xMidYMax slice">
        <path fill="#14112b" d="M0 70 Q60 38 130 62 T270 52 T400 60 V110 H0Z" />
        <path fill="#0a0916" d="M0 110V88l14-30 14 30 10-22 12 24h16V70l18-16 18 16v20h16l12-38 12 38h14V66h8V54l9-14 9 14v12h8v24h20l13-28 13 28h16V74l20-18 20 18v16h14l11-34 11 34 10-20 12 26h24v20Z" />
        <g className="lg-windows" fill="#fbbf24">
          <rect x="79" y="74" width="5" height="6" /><rect x="91" y="74" width="5" height="6" />
          <rect x="175" y="60" width="4" height="7" /><rect x="279" y="78" width="5" height="6" />
          <rect x="291" y="78" width="5" height="6" />
        </g>
      </svg>
    </div>
  );
}

const GoogleIcon = () => (
  <svg width="20" height="20" viewBox="0 0 48 48">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.18 1.48-4.97 2.31-8.16 2.31-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>
);

function Choice({ icon, title, desc, onClick, disabled, className = '' }) {
  return (
    <button className={`lg-choice ${className}`} onClick={onClick} disabled={disabled}>
      <span className="lg-choice-icon">{icon}</span>
      <span className="lg-choice-text">
        <strong>{title}</strong>
        <small>{desc}</small>
      </span>
      <span className="lg-choice-arrow">›</span>
    </button>
  );
}

function GuestPanel({ config }) {
  const [name, setName]   = useState(() => getLastName() || '');
  const [busy, setBusy]   = useState(false);
  const [error, setError] = useState(null);
  const valid = name.trim().length >= 2;

  const submit = async (e) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true); setError(null);
    try {
      await loginAsGuest(name.trim(), config);
      window.location.reload();
    } catch (err) {
      setError(err.message || 'Giriş yapılamadı.');
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <input autoFocus value={name} maxLength={24} placeholder="Sana nasıl seslenelim?"
        onChange={e => { setName(e.target.value); setError(null); }} style={inputStyle({ textAlign: 'center', fontSize: 16 })} />
      <button type="submit" className="lg-primary" disabled={!valid || busy}>
        {busy ? <Spinner /> : 'Misafir olarak gir →'}
      </button>
      <p className="lg-note">
        Misafirler Bölge {GUEST_REGION}’ye yerleştirilir. Güvenlik için isim, cihaz ve IP bilgisi kaydedilir.
        Hesabın bu cihaza bağlıdır; istediğin zaman profilinden Google veya Wolvesville bağlayabilirsin.
      </p>
      {error && <ErrorBox msg={error} />}
    </form>
  );
}

export default function Login({ config, externalError, clearExternalError }) {
  const [screen, setScreen] = useState(SCREEN.HOME);
  const [busy, setBusy]     = useState(false);
  const [error, setError]   = useState(null);
  const lastName = getLastName();

  const googleOn = config?.googleAuthEnabled !== false;
  const wwOn     = config?.wwAuthEnabled !== false;
  const guestOn  = config?.guestAuthEnabled !== false;

  // Kayıt reddi gibi hatalarda butonu tekrar aç
  useEffect(() => { if (externalError) setBusy(false); }, [externalError]);

  const googleSignIn = async () => {
    setError(null); clearExternalError?.(); setBusy(true);
    try {
      await signInWithPopup(auth, provider);
    } catch (e) {
      if (e.code !== 'auth/popup-closed-by-user') {
        setError(e.code === 'auth/unauthorized-domain'
          ? 'Bu site adresinden Google girişine henüz izin verilmemiş (auth/unauthorized-domain).'
          : `Google girişi başarısız. Tekrar deneyin. (${e.code || 'bilinmeyen hata'})`);
      }
      setBusy(false);
    }
  };

  const go = (s) => { setError(null); clearExternalError?.(); setScreen(s); };

  return (
    <div className="lg-root">
      <Scene />
      <main className="lg-main">
        <header className="lg-header">
          <div className="lg-logo">🐺</div>
          <p className="lg-hello">{greeting()}{lastName ? `, ${lastName}` : ''}</p>
          <h1 aria-label={TITLE}>
            {[...TITLE].map((ch, i) => (
              <span key={i} aria-hidden="true" className="lg-letter" style={{ animationDelay: `${0.35 + i * 0.06}s` }}>{ch === ' ' ? '\u00a0' : ch}</span>
            ))}
          </h1>
          <p className="lg-tagline">Köyün kapısı açık. Kombinini kur, odana gel, arkadaşlarınla takıl.</p>
        </header>

        <section className="lg-card">
          {screen === SCREEN.HOME && (
            <>
              {googleOn && (
                <Choice className="lg-google" icon={busy ? <Spinner /> : <GoogleIcon />} disabled={busy}
                  title="Google ile devam et" desc="Tek dokunuş, ilerlemen her cihazda" onClick={googleSignIn} />
              )}
              {wwOn && (
                <Choice icon="🐺" title="Wolvesville hesabınla" desc="Nick + PIN, güllerin altına dönsün" onClick={() => go(SCREEN.WW)} />
              )}
              {guestOn && (
                <Choice icon="👋" title="Misafir olarak bak" desc="Sadece bir isim yeter" onClick={() => go(SCREEN.GUEST)} />
              )}
              {!googleOn && !wwOn && !guestOn && <p className="lg-note">Girişler şu an kapalı.</p>}
              <p className="lg-note">🔗 Google ve Wolvesville’i sonradan profilinden birbirine bağlayabilirsin.</p>
            </>
          )}

          {screen !== SCREEN.HOME && (
            <>
              <button className="lg-back" onClick={() => go(SCREEN.HOME)}>← Geri</button>
              {screen === SCREEN.WW && <WWPanel registrationEnabled={config?.registrationEnabled !== false} />}
              {screen === SCREEN.GUEST && <GuestPanel config={config} />}
            </>
          )}
          {(error || externalError) && <ErrorBox msg={error || externalError} />}
        </section>

        <footer className="lg-footer">
          Hiçbir hesabının şifresi istenmez. Uygulama test aşamasındadır; WW ile kayıt olurken uygulamayı arka plana al, tamamen kapatma. · v6
        </footer>
      </main>
    </div>
  );
}

function WWPanel({ registrationEnabled }) {
  const [mode, setMode] = useState(WW_MODE.LOGIN);
  const [step, setStep] = useState(WW_STEP.FORM);

  const [nick, setNick] = useState('');
  const [altNick, setAltNick] = useState('');
  const [pin, setPin] = useState('');

  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [info, setInfo] = useState(null);
  const [copied, setCopied] = useState(false);

  // Doğrulama sırasında çekilen oyuncu bilgisi
  const [playerData, setPlayerData] = useState(null);

  const [retryLeft, setRetryLeft] = useState(0);
  const retryRef = useRef(null);
  const [blocked, setBlocked] = useState(false);
  const [blockLeft, setBlockLeft] = useState(0);
  const blockRef = useRef(null);

  useEffect(() => {
    const stored = localStorage.getItem(COOLDOWN_KEY);
    if (!stored) return;
    try {
      const { until } = JSON.parse(stored);
      const left = until - Date.now();
      if (left > 0) startBlockCountdown(left);
      else localStorage.removeItem(COOLDOWN_KEY);
    } catch { localStorage.removeItem(COOLDOWN_KEY); }
  }, []);

  function startBlockCountdown(ms) {
    setBlocked(true);
    setBlockLeft(Math.ceil(ms / 1000));
    if (blockRef.current) clearInterval(blockRef.current);
    blockRef.current = setInterval(() => {
      setBlockLeft(prev => {
        if (prev <= 1) {
          clearInterval(blockRef.current);
          setBlocked(false);
          localStorage.removeItem(COOLDOWN_KEY);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  }

  function startRetryCountdown() {
    setRetryLeft(60);
    if (retryRef.current) clearInterval(retryRef.current);
    retryRef.current = setInterval(() => {
      setRetryLeft(prev => {
        if (prev <= 1) { clearInterval(retryRef.current); return 0; }
        return prev - 1;
      });
    }, 1000);
  }

  function generateCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    return Array.from({ length: 8 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  }

  const handlePinChange = (e) => {
    const value = e.target.value.replace(/\D/g, '').slice(0, 11);
    setPin(value);
    setError(null);
  };

  const doLogin = (uid, displayName) => {
    saveSession(uid, 'ww');
    rememberName(displayName);
    window.location.reload();
  };

  const handleLoginSubmit = async () => {
    setError(null); setInfo(null);
    const n = nick.trim();
    if (!n) return setError('Oyun nickini girin.');
    if (pin.length < 4) return setError('PIN kodunuz en az 4 haneli olmalıdır.');

    let success = false;
    setBusy(true);
    try {
      const usersRef = collection(db, 'users');
      const q = query(usersRef, where('ww.nick', '==', n.toLowerCase()));
      let snap = await getDocs(q);
      if (snap.empty) snap = await getDocs(query(collection(db, 'guests'), where('ww.nick', '==', n.toLowerCase())));

      if (snap.empty) {
        setError('Bu nick ile kayıtlı bir hesap bulunamadı.');
        return;
      }

      const userDocSnap = snap.docs[0];
      const userData = userDocSnap.data();

      if (!userData?.ww?.pin) {
        setError('Bu hesapta WW PIN’i yok. Google ile girip Profil → Bağlı Hesaplar’dan PIN belirle.');
        return;
      }
      if (userData.ww.pin !== pin) {
        setError('Hatalı PIN girdiniz.');
        return;
      }

      // Nick değişmiş olabilir — WW API'den güncel nick al
      const player = await fetchWWPlayer(n);
      const updateData = { lastLoginAt: serverTimestamp() };

      if (player?.id && userData.ww.id !== player.id) {
        // ID güncelle (aynı hesap farklı nick kullanıyor olabilir — ID sabit)
        updateData['ww.id'] = player.id;
      }
      // Nick güncelle (büyük/küçük harf değişikliği vs.)
      if (player) {
        updateData['ww.username'] = n;
      }

      await setDoc(userRef(userDocSnap.id), updateData, { merge: true });

      success = true;
      setInfo('✅ Giriş başarılı! Yönlendiriliyorsunuz...');
      setTimeout(() => doLogin(userDocSnap.id, userData.displayName || n), 600);

    } catch {
      setError('Giriş yapılırken bir hata oluştu.');
    } finally {
      if (!success) setBusy(false);
    }
  };

  const handleRegisterSubmit = async () => {
    setError(null); setInfo(null);
    const n = nick.trim();
    if (!n) return setError('Oyun nickini girin.');
    if (pin.length < 4) return setError('PIN kodu en az 4 haneli olmalıdır.');

    if (!registrationEnabled) return setError('Yeni kayıtlar şu an kapalı.');

    setBusy(true);
    try {
      const usersRef = collection(db, 'users');
      const q = query(usersRef, where('ww.nick', '==', n.toLowerCase()));
      let snap = await getDocs(q);
      if (snap.empty) snap = await getDocs(query(collection(db, 'guests'), where('ww.nick', '==', n.toLowerCase())));

      if (!snap.empty) {
        setError('Bu nick zaten kayıtlı. Lütfen giriş yapın.');
        setBusy(false);
        return;
      }

      const newCode = generateCode();
      setCode(newCode);
      setStep(WW_STEP.VERIFY);
    } catch {
      setError('Sistem hatası. Tekrar deneyin.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async () => {
    if (!hasWwKey()) return setError(NO_KEY_MESSAGE);
    setError(null); setInfo(null);
    let success = false;
    setBusy(true);

    try {
      const player = await fetchWWPlayer(nick.trim());

      if (player === null) {
        startRetryCountdown();
        setCode(generateCode());
        setError('Biyografi okunamadı. 1 dakika bekleyin, yeni kod üretilecek.');
        return;
      }

      const target = `wwkod:${code}`;
      if (!player.personalMessage?.toLowerCase().includes(target.toLowerCase())) {
        const until = Date.now() + COOLDOWN_MS;
        localStorage.setItem(COOLDOWN_KEY, JSON.stringify({ until, code }));
        startBlockCountdown(COOLDOWN_MS);
        startRetryCountdown();
        setCode(generateCode());
        setError('Doğrulama kodu bulunamadı. 10 dakika ceza aldınız.');
        return;
      }

      // Gül sayısı gizliyse uyar (hesap oluşturulacak ama gül geliri olmayabilir)
      if (player.rosesPrivate) {
        setPlayerData({ ...player, rosesPrivate: true });
      } else {
        setPlayerData(player);
      }

      let uid = `ww_${nick.trim().toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
      // Aynı id'de başka bir hesap varsa üzerine yazma
      if ((await getDoc(userRef(uid))).exists()) uid = `${uid}_${Date.now().toString(36)}`;
      const ref = userRef(uid);

      // Gül parası: gönderilen güller = 1 gül → 1 coin
      const sentRoses = player.rosesPrivate ? 0 : Math.max(0, player.sentRoses);
      const receivedRoses = player.rosesPrivate ? 0 : Math.max(0, player.receivedRoses);
      const roseCoins = sentRoses; // gönderilen gül = coin
      const totalCoins = 1000 + roseCoins * 2;

      await setDoc(ref, {
        displayName: nick.trim(),
        authType: 'ww',
        ww: {
          nick: nick.trim().toLowerCase(),
          username: nick.trim(),
          altNick: altNick.trim() || null,
          id: player.id ?? null,
          pin: pin,
          verified: true,
          verifiedAt: serverTimestamp(),
          lastSentRoses: sentRoses,
          lastReceivedRoses: receivedRoses,
          lastRoseUpdate: serverTimestamp(),
          rosesPrivate: player.rosesPrivate,
        },
        // Başlangıç coini: 500 (bağlama bonusu) + gül parası
        coins: totalCoins,
        friendSlots: 3, friends: [],
        isAnonymous: false, isBanned: false, isAdmin: false,
        createdAt: serverTimestamp(), lastLoginAt: serverTimestamp(),
        wardrobes: [], wardrobeSlots: 2, wardrobeHidden: false,
        favorites: {}, favoriteSlots: 5,
        radioFavorites: [],
        equippedItems: {
          bodyPaintSlug: 'skin-2', skinColor: 2,
          avatarClothesBodyId: null, avatarEyesId: null, avatarHairId: null,
          avatarHatId: null, avatarGlassesId: null, avatarFrontId: null,
          avatarBackId: null, avatarMaskId: null, avatarMouthId: null,
          gravestoneId: null, badgeId: null,
        },
      });

      // WW bağlama + kayıt bildirimi
      await addDoc(collection(db, 'notifications'), {
        userId: uid,
        type: 'ww_linked',
        read: false,
        createdAt: serverTimestamp(),
        data: {
          message: `WW hesabın bağlandı! +1000 🪙${roseCoins > 0 ? ` + ${(roseCoins * 2).toLocaleString()} 🪙 gül geliri` : ''} kazandın.`,
          coinsEarned: totalCoins,
        },
      });

      // Gül parası varsa ayrıca gül geliri bildirimi
      if (roseCoins > 0) {
        await addDoc(collection(db, 'notifications'), {
          userId: uid,
          type: 'rose_income',
          read: false,
          createdAt: serverTimestamp(),
          data: {
            sentRoses,
            receivedRoses,
            coinsEarned: roseCoins,
            message: `${sentRoses.toLocaleString()} gülün ${roseCoins.toLocaleString()} 🪙 altına dönüştürüldü!`,
          },
        });
      }

      success = true;
      setInfo('✅ Doğrulama başarılı! Yönlendiriliyorsunuz...');
      setTimeout(() => doLogin(uid, nick.trim()), 600);

    } catch (e) {
      setError('Doğrulama sırasında hata oluştu: ' + e.message);
    } finally {
      if (!success) setBusy(false);
    }
  };

  const bioCode = `wwkod:${code}`;
  const copyCode = () => {
    navigator.clipboard.writeText(bioCode).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  if (blocked) {
    const mins = Math.floor(blockLeft / 60);
    const secs = blockLeft % 60;
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16, alignItems: 'center', textAlign: 'center', padding: '8px 0' }}>
        <span style={{ fontSize: 40 }}>⏳</span>
        <p style={{ fontSize: 15, fontWeight: 700, color: '#f87171' }}>Geçici erişim kısıtı</p>
        <p style={{ fontSize: 13, color: '#64748b', lineHeight: 1.6 }}>
          Başarısız doğrulama girişimi.<br />
          <strong style={{ color: '#e2e8f0' }}>{mins}:{String(secs).padStart(2, '0')}</strong> sonra tekrar dene.
        </p>
      </div>
    );
  }

  if (step === WW_STEP.FORM) {
    const isLogin = mode === WW_MODE.LOGIN;
    const isFormValid = nick.trim() !== '' && pin.length >= 4;

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', gap: 10, marginBottom: 4 }}>
          <button onClick={() => { setMode(WW_MODE.LOGIN); setError(null); }}
            style={{
              flex: 1, padding: '8px 0', borderRadius: 8, fontSize: 13, fontWeight: 700,
              background: isLogin ? 'rgba(124,58,237,0.15)' : 'transparent',
              color: isLogin ? '#a78bfa' : '#64748b',
              border: `1px solid ${isLogin ? 'rgba(124,58,237,0.3)' : 'transparent'}`,
              cursor: 'pointer', transition: 'all 0.2s'
            }}>
            Giriş Yap
          </button>
          <button onClick={() => { setMode(WW_MODE.REGISTER); setError(null); }}
            style={{
              flex: 1, padding: '8px 0', borderRadius: 8, fontSize: 13, fontWeight: 700,
              background: !isLogin ? 'rgba(34,197,94,0.15)' : 'transparent',
              color: !isLogin ? '#4ade80' : '#64748b',
              border: `1px solid ${!isLogin ? 'rgba(34,197,94,0.3)' : 'transparent'}`,
              cursor: 'pointer', transition: 'all 0.2s'
            }}>
            Kayıt Ol
          </button>
        </div>

        <input
          value={nick} onChange={e => { setNick(e.target.value); setError(null); }}
          placeholder="Wolvesville Oyun Nickin" autoComplete="off"
          style={inputStyle()}
        />

        {!isLogin && (
          <input
            value={altNick} onChange={e => setAltNick(e.target.value)}
            placeholder="Ek nick (isteğe bağlı)" autoComplete="off"
            style={inputStyle({ opacity: 0.75 })}
          />
        )}

        <div style={{ position: 'relative' }}>
          <input
            type="password" value={pin} onChange={handlePinChange}
            placeholder="PIN (4-11 rakam)" autoComplete="new-password"
            style={inputStyle()}
          />
          <span style={{
            position: 'absolute', right: 14, top: 12, fontSize: 11,
            color: pin.length >= 4 ? '#4ade80' : '#64748b', fontWeight: 600
          }}>
            {pin.length}/11
          </span>
        </div>

        {/* Kayıt modunda gül geliri hakkında bilgi */}
        {!isLogin && (
          <div style={{ padding: '10px 14px', borderRadius: 10, background: 'rgba(251,191,36,0.07)', border: '1px solid rgba(251,191,36,0.2)', display: 'flex', alignItems: 'flex-start', gap: 8 }}>
            <span style={{ fontSize: 16, flexShrink: 0 }}>🌹</span>
            <p style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.6 }}>
              Kayıt olurken gönderilen gül sayısı kadar<span style={{ color: '#fbbf24', fontWeight: 700 }}>🪙 altın</span> kazanabilirsin.
              Gül istatistiklerini kayıt olmadan önce WW profilinde<strong style={{ color: '#e2e8f0' }}> herkese açık </strong> yap
            </p>
          </div>
        )}

        <button
          onClick={isLogin ? handleLoginSubmit : handleRegisterSubmit}
          disabled={busy || !isFormValid}
          style={{
            width: '100%', padding: '13px 0', borderRadius: 14, border: 'none',
            background: isFormValid && !busy
              ? (isLogin ? 'linear-gradient(135deg,#7c3aed,#a855f7)' : 'linear-gradient(135deg,#059669,#34d399)')
              : 'rgba(255,255,255,0.06)',
            color: isFormValid && !busy ? '#fff' : '#334155',
            fontSize: 14, fontWeight: 700, cursor: isFormValid && !busy ? 'pointer' : 'default',
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            transition: 'all 0.14s', marginTop: 4
          }}
        >
          {busy ? <><Spinner /> İşleniyor…</> : (isLogin ? 'Giriş Yap →' : 'Kayıt Ol ve Doğrula →')}
        </button>

        {error && <ErrorBox msg={error} />}
        {info && <InfoBox msg={info} />}
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
        <button onClick={() => { setStep(WW_STEP.FORM); setError(null); }}
          style={{ background: 'none', border: 'none', color: '#4ade80', fontSize: 12, cursor: 'pointer', padding: 0 }}>
          ← Geri
        </button>
        <span style={{ fontSize: 11, color: '#475569' }}>Kayıt — <strong style={{ color: '#4ade80' }}>{nick.trim()}</strong></span>
      </div>

      <div style={{
        background: 'rgba(34,197,94,0.07)', border: '1px solid rgba(34,197,94,0.2)',
        borderRadius: 14, padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 8,
      }}>
        <p style={{ fontSize: 12, color: '#4ade80', fontWeight: 700, marginBottom: 2 }}>
          📋 Hesabını doğrula
        </p>
        {[
          '1. Aşağıdaki kodu kopyala.',
          '2. Wolvesville\'i aç → Profil → Biyografi bölümüne yapıştır.',
          '3. Bu uygulamaya geri dön ve "Doğrula" butonuna bas.',
        ].map((s, i) => <p key={i} style={{ fontSize: 12, color: '#64748b', margin: 0 }}>{s}</p>)}
      </div>

      {/* Gül gizliyse uyarı */}
      <div style={{ padding: '10px 14px', borderRadius: 10, background: 'rgba(251,191,36,0.07)', border: '1px solid rgba(251,191,36,0.2)', display: 'flex', alignItems: 'flex-start', gap: 8 }}>
        <span style={{ fontSize: 14, flexShrink: 0 }}>🌹</span>
        <p style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.5 }}>
          Gül istatistiklerini <strong style={{ color: '#fbbf24' }}>herkese açık</strong> bırak!
          Gizliyse gül gelirine sahip olamazsın.
          (Profilin → Ayarlar → İstatistik Gizliliği)
        </p>
      </div>

      <div style={{
        background: '#1e1e2e', border: '1px dashed rgba(34,197,94,0.4)',
        borderRadius: 12, padding: '12px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
      }}>
        <code style={{ fontSize: 14, color: '#4ade80', fontWeight: 700, letterSpacing: '0.04em', wordBreak: 'break-all' }}>
          {bioCode}
        </code>
        <button onClick={copyCode} style={{
          flexShrink: 0,
          background: copied ? 'rgba(34,197,94,0.15)' : 'rgba(34,197,94,0.05)',
          border: `1px solid ${copied ? 'rgba(34,197,94,0.3)' : 'rgba(34,197,94,0.2)'}`,
          borderRadius: 8, padding: '6px 12px',
          color: copied ? '#86efac' : '#4ade80',
          fontSize: 12, fontWeight: 700, cursor: 'pointer', transition: 'all 0.2s',
        }}>
          {copied ? '✓ Kopyalandı' : 'Kopyala'}
        </button>
      </div>

      <button
        onClick={handleVerify} disabled={busy || retryLeft > 0}
        style={{
          width: '100%', padding: '13px 0', borderRadius: 14, border: 'none',
          background: (!busy && retryLeft === 0) ? 'linear-gradient(135deg,#059669,#34d399)' : 'rgba(255,255,255,0.06)',
          color: (!busy && retryLeft === 0) ? '#fff' : '#334155',
          fontSize: 14, fontWeight: 700, cursor: (!busy && retryLeft === 0) ? 'pointer' : 'default',
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, transition: 'all 0.14s',
        }}
      >
        {busy ? <><Spinner /> Kontrol ediliyor…</> : retryLeft > 0 ? `Yeni kod bekleniyor… (${retryLeft}s)` : '✓ Biyografiyi Doğrula'}
      </button>

      {error && <ErrorBox msg={error} />}
      {info && <InfoBox msg={info} style={{ background: 'rgba(34,197,94,0.1)', color: '#4ade80', borderColor: 'rgba(34,197,94,0.3)' }} />}
    </div>
  );
}

function ErrorBox({ msg }) {
  return (
    <div style={{
      padding: '10px 14px', borderRadius: 10, background: 'rgba(239,68,68,0.1)',
      border: '1px solid rgba(239,68,68,0.25)', color: '#f87171', fontSize: 12, textAlign: 'center', lineHeight: 1.5,
    }}>{msg}</div>
  );
}

function InfoBox({ msg, style }) {
  return (
    <div style={{
      padding: '10px 14px', borderRadius: 10, background: 'rgba(124,58,237,0.08)',
      border: '1px solid rgba(124,58,237,0.2)', color: '#a78bfa', fontSize: 12, textAlign: 'center', lineHeight: 1.5,
      ...style
    }}>{msg}</div>
  );
}