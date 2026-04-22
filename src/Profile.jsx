import { useState, useEffect, useRef } from 'react';
import {
  doc, onSnapshot, setDoc, getDoc, collection, query,
  where, getDocs, serverTimestamp, increment, addDoc, writeBatch,
} from 'firebase/firestore';
import { db } from './firebase';
import { useAuth } from './App';
import AvatarRender from './AvatarRender';
import { loadItems } from './ItemCache';
import { buildSlugMap } from './utils';
import Friends from './Friends';

const WW_API_HEADERS = { Authorization: 'Bot SkwmB22hkrioXrfrr18FyDKS2fURYBKXhY0ZoacrPmKOyMaZdnm2a0WVmq2AKzO2' };
const WW_API_BASE    = 'https://api.wolvesville.com';

const SYNC_COOLDOWN_MS = 5 * 60 * 1000;
const SYNC_LS_KEY      = 'ww_last_sync';

function getLastSync()      { try { return parseInt(localStorage.getItem(SYNC_LS_KEY) || '0', 10); } catch { return 0; } }
function setLastSync()      { try { localStorage.setItem(SYNC_LS_KEY, Date.now().toString()); } catch {} }
function syncCooldownLeft() { return Math.max(0, SYNC_COOLDOWN_MS - (Date.now() - getLastSync())); }

/** WW API: ID ile oyuncu verisi. sentRosesCount / receivedRosesCount (API dökümanına göre) */
async function fetchWWPlayerById(wwId) {
  try {
    const res = await fetch(`${WW_API_BASE}/players/${wwId}`, { headers: WW_API_HEADERS });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data) return null;
    const sentRoses     = data.sentRosesCount     ?? data.sentRoses     ?? -1;
    const receivedRoses = data.receivedRosesCount ?? data.receivedRoses ?? -1;
    return {
      id: data.id ?? wwId, username: data.username ?? null, level: data.level ?? null,
      sentRoses, receivedRoses, rosesPrivate: sentRoses === -1 || receivedRoses === -1,
    };
  } catch { return null; }
}

/** WW API: Nick ile oyuncu ara */
async function fetchWWPlayerByNick(nickname) {
  try {
    const res = await fetch(
      `${WW_API_BASE}/players/search?username=${encodeURIComponent(nickname)}`,
      { headers: WW_API_HEADERS }
    );
    if (!res.ok) return null;
    const data = await res.json();
    if (!data) return null;
    const sentRoses     = data.sentRosesCount     ?? data.sentRoses     ?? -1;
    const receivedRoses = data.receivedRosesCount ?? data.receivedRoses ?? -1;
    return {
      id: data.id ?? null, username: data.username ?? nickname,
      personalMessage: data.personalMessage ?? null, level: data.level ?? null,
      sentRoses, receivedRoses, rosesPrivate: sentRoses === -1 || receivedRoses === -1,
    };
  } catch { return null; }
}

function generateCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 8 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

// ── Hesap Silme Modalı ───────────────────────────────────────────────────────
function DeleteAccountModal({ user, userDoc, onClose, onDeleted }) {
  const [confirm, setConfirm] = useState('');
  const [busy,    setBusy]    = useState(false);
  const [error,   setError]   = useState('');
  const WORD = 'SİL';

  const handleDelete = async () => {
    if (confirm !== WORD) return setError(`Lütfen tam olarak "${WORD}" yazın.`);
    setBusy(true);
    try {
      const uid   = user.uid;
      const batch = writeBatch(db);

      // Arkadaş listelerinden çıkar
      for (const fid of (userDoc?.friends || [])) {
        const fSnap = await getDoc(doc(db, 'users', fid));
        if (fSnap.exists()) {
          batch.update(doc(db, 'users', fid), {
            friends: (fSnap.data().friends || []).filter(id => id !== uid),
          });
        }
      }

      // Arkadaşlık isteklerini sil
      const [s1, s2] = await Promise.all([
        getDocs(query(collection(db, 'friendRequests'), where('from', '==', uid))),
        getDocs(query(collection(db, 'friendRequests'), where('to',   '==', uid))),
      ]);
      [...s1.docs, ...s2.docs].forEach(d => batch.delete(d.ref));

      // Bildirimleri sil
      const nSnap = await getDocs(query(collection(db, 'notifications'), where('userId', '==', uid)));
      nSnap.docs.forEach(d => batch.delete(d.ref));

      // Kullanıcı dokümanı sil
      batch.delete(doc(db, 'users', uid));
      await batch.commit();

      sessionStorage.removeItem('ww_uid');
      sessionStorage.removeItem('ww_nick');
      onDeleted();
    } catch (e) {
      setError('Silme başarısız: ' + e.message);
      setBusy(false);
    }
  };

  return (
    <div
      onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}
      style={{ position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(3,7,18,0.95)', backdropFilter: 'blur(8px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}
    >
      <div style={{ width: '100%', maxWidth: 360, background: '#0f1117', border: '1px solid rgba(239,68,68,0.3)', borderRadius: 24, padding: '32px 26px', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ textAlign: 'center' }}>
          <span style={{ fontSize: 40 }}>⚠️</span>
          <p style={{ fontSize: 17, fontWeight: 800, color: '#f87171', marginTop: 10 }}>Hesabı Sil</p>
          <p style={{ fontSize: 12, color: '#64748b', marginTop: 6, lineHeight: 1.6 }}>
            Bu işlem <strong style={{ color: '#e2e8f0' }}>geri alınamaz.</strong><br />
            Tüm verileriniz kalıcı olarak silinecek.
          </p>
        </div>

        <div style={{ padding: '12px 14px', borderRadius: 12, background: 'rgba(239,68,68,0.07)', border: '1px solid rgba(239,68,68,0.18)' }}>
          <p style={{ fontSize: 11, color: '#f87171', lineHeight: 1.6 }}>
            Silinecekler: Profil, gardrob, altın, arkadaş listesi, bildirimler.
          </p>
        </div>

        <div>
          <p style={{ fontSize: 12, color: '#94a3b8', marginBottom: 8 }}>
            Onaylamak için <strong style={{ color: '#f87171' }}>"{WORD}"</strong> yazın:
          </p>
          <input
            autoFocus value={confirm}
            onChange={e => { setConfirm(e.target.value.toUpperCase()); setError(''); }}
            onKeyDown={e => e.key === 'Enter' && handleDelete()}
            placeholder={WORD}
            style={{ width: '100%', padding: '11px 14px', borderRadius: 12, border: `1.5px solid ${error ? 'rgba(239,68,68,0.6)' : 'rgba(239,68,68,0.25)'}`, background: 'rgba(239,68,68,0.05)', color: '#f87171', fontSize: 15, fontWeight: 800, outline: 'none', boxSizing: 'border-box', letterSpacing: '0.1em', textAlign: 'center' }}
          />
        </div>

        {error && <p style={{ fontSize: 12, color: '#f87171', textAlign: 'center' }}>{error}</p>}

        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={onClose} disabled={busy}
            style={{ flex: 1, padding: '11px 0', borderRadius: 12, border: '1px solid rgba(255,255,255,0.08)', background: 'transparent', color: '#475569', fontSize: 13, cursor: busy ? 'default' : 'pointer' }}>
            Vazgeç
          </button>
          <button onClick={handleDelete} disabled={busy || confirm !== WORD}
            style={{ flex: 2, padding: '11px 0', borderRadius: 12, border: 'none', background: (confirm === WORD && !busy) ? 'rgba(239,68,68,0.85)' : 'rgba(255,255,255,0.06)', color: (confirm === WORD && !busy) ? '#fff' : '#334155', fontSize: 13, fontWeight: 700, cursor: (confirm === WORD && !busy) ? 'pointer' : 'default', transition: 'all 0.15s' }}>
            {busy ? '⏳ Siliniyor…' : '🗑 Kalıcı Olarak Sil'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── WW Bağlama Modalı (sadece Google kullanıcıları) ──────────────────────────
function WWLinkModal({ userId, onClose, onLinked }) {
  const [nick, setNick]     = useState('');
  const [code, setCode]     = useState(() => generateCode());
  const [step, setStep]     = useState('form');
  const [busy, setBusy]     = useState(false);
  const [error, setError]   = useState('');
  const [copied, setCopied] = useState(false);
  const [retryLeft, setRetryLeft] = useState(0);

  const bioCode = `wwkod:${code}`;
  const copyCode = () => navigator.clipboard.writeText(bioCode).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); });

  const handleNext = async () => {
    setError('');
    const n = nick.trim();
    if (!n) return setError('Wolvesville nickini gir.');
    const snap = await getDocs(query(collection(db, 'users'), where('ww.nick', '==', n.toLowerCase())));
    if (!snap.empty && snap.docs[0].id !== userId) return setError('Bu nick başka bir hesaba bağlı.');
    setStep('verify');
  };

  const handleVerify = async () => {
    setError(''); setBusy(true);
    let success = false;
    try {
      const player = await fetchWWPlayerByNick(nick.trim());
      if (!player) {
        setCode(generateCode()); setRetryLeft(60);
        const t = setInterval(() => setRetryLeft(p => { if (p <= 1) { clearInterval(t); return 0; } return p - 1; }), 1000);
        setError('Biyografi okunamadı. Yeni kod üretildi, 1 dk bekleyin.');
        return;
      }
      if (!player.personalMessage?.toLowerCase().includes(`wwkod:${code}`.toLowerCase())) {
        return setError('Biyografinde kod bulunamadı.');
      }
      const sentRoses     = player.rosesPrivate ? 0 : Math.max(0, player.sentRoses);
      const receivedRoses = player.rosesPrivate ? 0 : Math.max(0, player.receivedRoses);
      const roseCoins     = sentRoses;

      await setDoc(doc(db, 'users', userId), {
        ww: { nick: nick.trim().toLowerCase(), username: nick.trim(), id: player.id ?? null, verified: true, verifiedAt: serverTimestamp(), lastSentRoses: sentRoses, lastReceivedRoses: receivedRoses, lastRoseUpdate: serverTimestamp(), rosesPrivate: player.rosesPrivate },
        coins: increment(500 + roseCoins),
      }, { merge: true });

      await addDoc(collection(db, 'notifications'), {
        userId, type: 'ww_linked', read: false, createdAt: serverTimestamp(),
        data: { message: `WW hesabın bağlandı! +500 🪙${roseCoins > 0 ? ` + ${roseCoins.toLocaleString()} 🪙 gül geliri` : ''} kazandın.`, coinsEarned: 500 + roseCoins },
      });
      if (roseCoins > 0) {
        await addDoc(collection(db, 'notifications'), {
          userId, type: 'rose_income', read: false, createdAt: serverTimestamp(),
          data: { sentRoses, receivedRoses, coinsEarned: roseCoins, message: `${sentRoses.toLocaleString()} gülün ${roseCoins.toLocaleString()} 🪙 altına dönüştürüldü!` },
        });
      }
      success = true; onLinked(nick.trim());
    } catch (e) { setError('Hata: ' + e.message); }
    finally { if (!success) setBusy(false); }
  };

  return (
    <div onClick={e => { if (e.target === e.currentTarget) onClose(); }} style={{ position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(3,7,18,0.92)', backdropFilter: 'blur(8px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ width: '100%', maxWidth: 380, background: '#0f1117', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 24, padding: '32px 26px', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ fontSize: 32 }}>🐺</span>
          <div>
            <p style={{ fontSize: 16, fontWeight: 800, color: '#e2e8f0' }}>WW Hesabını Bağla</p>
            <p style={{ fontSize: 12, color: '#475569' }}>+<span style={{ color: '#fbbf24', fontWeight: 700 }}>500 🪙</span> + gül geliri</p>
          </div>
          <button onClick={onClose} style={{ marginLeft: 'auto', background: 'none', border: 'none', color: '#475569', fontSize: 18, cursor: 'pointer' }}>✕</button>
        </div>

        {step === 'form' ? (
          <>
            <input autoFocus value={nick} onChange={e => { setNick(e.target.value); setError(''); }} onKeyDown={e => e.key === 'Enter' && handleNext()} placeholder="Wolvesville oyun nickin"
              style={{ padding: '12px 14px', borderRadius: 12, border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(255,255,255,0.04)', color: '#e2e8f0', fontSize: 14, outline: 'none', width: '100%', boxSizing: 'border-box' }} />
            <div style={{ padding: '10px 14px', borderRadius: 10, background: 'rgba(251,191,36,0.07)', border: '1px solid rgba(251,191,36,0.2)', display: 'flex', gap: 8 }}>
              <span>🌹</span>
              <p style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.5 }}>Gül istatistiklerini <strong style={{ color: '#fbbf24' }}>herkese açık</strong> tut — gizliyse gül geliri olmaz.</p>
            </div>
            {error && <p style={{ fontSize: 12, color: '#f87171', textAlign: 'center' }}>{error}</p>}
            <button onClick={handleNext} disabled={!nick.trim()} style={{ padding: '12px 0', borderRadius: 12, border: 'none', background: nick.trim() ? 'linear-gradient(135deg,#7c3aed,#a855f7)' : 'rgba(255,255,255,0.06)', color: nick.trim() ? '#fff' : '#334155', fontSize: 14, fontWeight: 700, cursor: nick.trim() ? 'pointer' : 'default' }}>Devam →</button>
          </>
        ) : (
          <>
            <div style={{ background: 'rgba(34,197,94,0.07)', border: '1px solid rgba(34,197,94,0.2)', borderRadius: 12, padding: '12px 14px' }}>
              <p style={{ fontSize: 12, color: '#4ade80', fontWeight: 700, marginBottom: 6 }}>📋 Doğrulama</p>
              <p style={{ fontSize: 11, color: '#64748b' }}>1. Kodu kopyala → 2. WW → Profil → Biyografi → yapıştır → 3. Doğrula</p>
            </div>
            <div style={{ background: '#1e1e2e', border: '1px dashed rgba(34,197,94,0.4)', borderRadius: 10, padding: '10px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <code style={{ fontSize: 13, color: '#4ade80', fontWeight: 700 }}>{bioCode}</code>
              <button onClick={copyCode} style={{ background: copied ? 'rgba(34,197,94,0.15)' : 'transparent', border: '1px solid rgba(34,197,94,0.3)', borderRadius: 8, padding: '5px 10px', color: '#4ade80', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>{copied ? '✓' : 'Kopyala'}</button>
            </div>
            {error && <p style={{ fontSize: 12, color: '#f87171', textAlign: 'center' }}>{error}</p>}
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={() => { setStep('form'); setError(''); }} style={{ flex: 1, padding: '10px 0', borderRadius: 12, border: '1px solid rgba(255,255,255,0.08)', background: 'transparent', color: '#475569', fontSize: 13, cursor: 'pointer' }}>← Geri</button>
              <button onClick={handleVerify} disabled={busy || retryLeft > 0}
                style={{ flex: 2, padding: '10px 0', borderRadius: 12, border: 'none', background: (!busy && !retryLeft) ? 'linear-gradient(135deg,#059669,#34d399)' : 'rgba(255,255,255,0.06)', color: (!busy && !retryLeft) ? '#fff' : '#334155', fontSize: 13, fontWeight: 700, cursor: (!busy && !retryLeft) ? 'pointer' : 'default' }}>
                {busy ? '⏳' : retryLeft > 0 ? `Bekle (${retryLeft}s)` : '✓ Doğrula'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Row({ label, children }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', padding: '13px 0', borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
      <span style={{ flex: 1, fontSize: 13, color: '#94a3b8' }}>{label}</span>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>{children}</div>
    </div>
  );
}

function Section({ title, children }) {
  return (
    <div style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.06)', borderRadius: 18, padding: '4px 16px 4px', marginBottom: 12 }}>
      {title && <p style={{ fontSize: 10, fontWeight: 700, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.1em', padding: '14px 0 4px' }}>{title}</p>}
      {children}
    </div>
  );
}

function Toggle({ on, onToggle }) {
  return (
    <div onClick={onToggle} style={{ width: 40, height: 22, borderRadius: 11, background: on ? '#7c3aed' : 'rgba(255,255,255,0.1)', position: 'relative', cursor: 'pointer', transition: 'background 0.2s', flexShrink: 0 }}>
      <div style={{ position: 'absolute', top: 3, borderRadius: '50%', width: 16, height: 16, background: '#fff', transition: 'left 0.2s', left: on ? 21 : 3 }} />
    </div>
  );
}

function Spinner() {
  return (
    <>
      <style>{`@keyframes _sp{to{transform:rotate(360deg)}}`}</style>
      <div style={{ width: 14, height: 14, borderRadius: '50%', border: '2px solid rgba(255,255,255,0.15)', borderTopColor: '#a78bfa', animation: '_sp 0.7s linear infinite', display: 'inline-block' }} />
    </>
  );
}

export default function Profile() {
  const { user, userDoc, logout, refreshUserDoc, setView, VIEWS, itemsVersion, equippedItems: ctxEquipped } = useAuth();

  const [liveDoc,      setLiveDoc]      = useState(userDoc);
  const [slugMap,      setSlugMap]      = useState({});
  const [nameEdit,     setNameEdit]     = useState(false);
  const [nameVal,      setNameVal]      = useState('');
  const [nameBusy,     setNameBusy]     = useState(false);
  const [nameErr,      setNameErr]      = useState('');
  const [wwLinkOpen,   setWwLinkOpen]   = useState(false);
  const [deleteOpen,   setDeleteOpen]   = useState(false);
  const [syncBusy,     setSyncBusy]     = useState(false);
  const [syncResult,   setSyncResult]   = useState(null);
  const [syncError,    setSyncError]    = useState('');
  const [cooldownLeft, setCooldownLeft] = useState(() => syncCooldownLeft());
  const cooldownRef = useRef(null);

  // Cooldown sayacı
  useEffect(() => {
    const tick = () => {
      const left = syncCooldownLeft();
      setCooldownLeft(left);
      if (left <= 0 && cooldownRef.current) { clearInterval(cooldownRef.current); cooldownRef.current = null; }
    };
    tick();
    if (syncCooldownLeft() > 0) cooldownRef.current = setInterval(tick, 1000);
    return () => { if (cooldownRef.current) clearInterval(cooldownRef.current); };
  }, []);

  useEffect(() => {
    if (!user) return;
    let unsub = null; let cancelled = false;
    const t = setTimeout(() => {
      if (cancelled) return;
      unsub = onSnapshot(doc(db, 'users', user.uid), snap => {
        if (snap.exists()) setLiveDoc({ id: user.uid, ...snap.data() });
      }, () => {});
    }, 0);
    return () => { cancelled = true; clearTimeout(t); if (unsub) unsub(); };
  }, [user]);

  useEffect(() => {
    loadItems(() => {}, itemsVersion)
      .then(({ avatarItems }) => setSlugMap(buildSlugMap(avatarItems)))
      .catch(() => {});
  }, [itemsVersion]);

  if (!user) {
    return (
      <div style={{ minHeight: '100dvh', background: '#030712', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 }}>
        <span style={{ fontSize: 48 }}>👤</span>
        <p style={{ fontSize: 14, color: '#64748b' }}>Profil görüntülemek için giriş yapın.</p>
        <button onClick={() => setView(VIEWS.LOGIN)} style={{ padding: '11px 28px', borderRadius: 12, border: 'none', background: 'linear-gradient(135deg,#7c3aed,#a855f7)', color: '#fff', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>Giriş Yap</button>
      </div>
    );
  }

  const d              = liveDoc || userDoc;
  const coins          = d?.coins ?? 0;
  const isAdmin        = d?.isAdmin === true;
  const wwLinked       = d?.ww?.verified === true || d?.authType === 'ww';
  const isWWUser       = d?.authType === 'ww';
  const isAnon         = d?.isAnonymous === true;
  const hideFromSearch = d?.hideFromSearch === true;
  const wardrobeHidden = d?.wardrobeHidden === true;
  const bubblesOn      = d?.showMessageBubbles !== false;
  const activeWardrobe = (d?.wardrobes || [])[0] || null;

  const rawEquipped       = ctxEquipped || d?.equippedItems || {};
  const equippedForAvatar = { ...rawEquipped, gravestoneId: null };
  const displayEquipped   = activeWardrobe
    ? { ...activeWardrobe.equippedItems, gravestoneId: null }
    : equippedForAvatar;

  // WW Profil Güncelle
  const syncWWProfile = async () => {
    if (!d?.ww || syncBusy || cooldownLeft > 0) return;
    setSyncBusy(true); setSyncResult(null); setSyncError('');
    try {
      const wwData = d.ww;
      let player = null;
      if (wwData.id)                          player = await fetchWWPlayerById(wwData.id);
      if (!player && (wwData.username || wwData.nick)) player = await fetchWWPlayerByNick(wwData.username || wwData.nick);
      if (!player) { setSyncError('WW profiline ulaşılamadı.'); return; }

      const newUsername = player.username || wwData.username;
      const nickChanged = newUsername && newUsername.toLowerCase() !== (wwData.nick || '').toLowerCase();
      const updateData  = { 'ww.lastRoseUpdate': serverTimestamp(), 'ww.rosesPrivate': player.rosesPrivate };
      if (nickChanged)                       { updateData['ww.nick'] = newUsername.toLowerCase(); updateData['ww.username'] = newUsername; }
      if (player.id && player.id !== wwData.id) updateData['ww.id'] = player.id;

      let coinsEarned = 0, sentDiff = 0;

      if (!player.rosesPrivate) {
        const newSent  = Math.max(0, player.sentRoses);
        const newRecv  = Math.max(0, player.receivedRoses);
        const prevSent = wwData.lastSentRoses ?? 0;
        sentDiff       = Math.max(0, newSent - prevSent);
        coinsEarned    = sentDiff;
        updateData['ww.lastSentRoses']     = newSent;
        updateData['ww.lastReceivedRoses'] = newRecv;

        if (coinsEarned > 0) {
          await setDoc(doc(db, 'users', user.uid), { ...updateData, coins: increment(coinsEarned) }, { merge: true });
          await addDoc(collection(db, 'notifications'), {
            userId: user.uid, type: 'rose_income', read: false, createdAt: serverTimestamp(),
            data: { sentRoses: newSent, sentDiff, coinsEarned, nickChanged, newNick: nickChanged ? newUsername : null,
              message: `${sentDiff.toLocaleString()} yeni gülün ${coinsEarned.toLocaleString()} 🪙 altına dönüştürüldü!${nickChanged ? ` Nick: ${newUsername}` : ''}` },
          });
        } else {
          await setDoc(doc(db, 'users', user.uid), updateData, { merge: true });
        }
        setSyncResult({ coinsEarned, sentDiff, sentRoses: newSent, rosesPrivate: false, nickChanged, newNick: nickChanged ? newUsername : null });
      } else {
        await setDoc(doc(db, 'users', user.uid), updateData, { merge: true });
        setSyncResult({ rosesPrivate: true, coinsEarned: 0, nickChanged, newNick: nickChanged ? newUsername : null });
      }

      setLastSync();
      setCooldownLeft(SYNC_COOLDOWN_MS);
      if (cooldownRef.current) clearInterval(cooldownRef.current);
      cooldownRef.current = setInterval(() => {
        const left = syncCooldownLeft();
        setCooldownLeft(left);
        if (left <= 0 && cooldownRef.current) { clearInterval(cooldownRef.current); cooldownRef.current = null; }
      }, 1000);

      await refreshUserDoc();
    } catch (e) { setSyncError('Güncelleme başarısız: ' + e.message); }
    finally { setSyncBusy(false); }
  };

  const saveName = async () => {
    const t = nameVal.trim();
    if (t.length < 2)  return setNameErr('En az 2 karakter.');
    if (t.length > 24) return setNameErr('En fazla 24 karakter.');
    setNameBusy(true); setNameErr('');
    try { await setDoc(doc(db, 'users', user.uid), { displayName: t }, { merge: true }); await refreshUserDoc(); setNameEdit(false); }
    catch { setNameErr('Kaydedilemedi.'); }
    finally { setNameBusy(false); }
  };

  const toggleField = (field, cur) => setDoc(doc(db, 'users', user.uid), { [field]: !cur }, { merge: true });

  const wwData       = d?.ww;
  const rosesPrivate = wwData?.rosesPrivate === true;
  const sentRoses    = wwData?.lastSentRoses ?? 0;
  const cooldownMins = Math.floor(cooldownLeft / 60000);
  const cooldownSecs = Math.ceil((cooldownLeft % 60000) / 1000);

  return (
    <div style={{ minHeight: '100dvh', background: '#030712', overflowY: 'auto' }}>
      {wwLinkOpen && !wwLinked && (
        <WWLinkModal userId={user.uid} onClose={() => setWwLinkOpen(false)} onLinked={() => { setWwLinkOpen(false); refreshUserDoc(); }} />
      )}
      {deleteOpen && (
        <DeleteAccountModal user={user} userDoc={d} onClose={() => setDeleteOpen(false)} onDeleted={logout} />
      )}

      <div style={{ maxWidth: 480, margin: '0 auto', padding: '20px 16px 32px', display: 'flex', flexDirection: 'column', gap: 0 }}>
        <p style={{ fontSize: 20, fontWeight: 800, color: '#e2e8f0', marginBottom: 16 }}>Profil</p>

        {/* Avatar Kartı */}
        <div style={{ borderRadius: 24, overflow: 'hidden', background: 'linear-gradient(160deg,#0d0d1a,#12101e)', border: '1px solid rgba(124,58,237,0.18)', marginBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'center', minHeight: 180, position: 'relative', padding: '12px 0 0' }}>
            <div style={{ position: 'absolute', inset: 0, background: 'radial-gradient(ellipse at 50% 110%,rgba(124,58,237,0.15),transparent 65%)' }} />
            <AvatarRender equippedItems={displayEquipped} slugMap={slugMap} size={140} />
            {activeWardrobe && (
              <div style={{ position: 'absolute', top: 10, right: 10, fontSize: 9, fontWeight: 800, padding: '3px 8px', borderRadius: 20, background: 'rgba(124,58,237,0.3)', border: '1px solid rgba(124,58,237,0.5)', color: '#a78bfa' }}>
                {activeWardrobe.name || 'Aktif Gardrop'}
              </div>
            )}
          </div>
          <div style={{ padding: '14px 20px 18px', borderTop: '1px solid rgba(255,255,255,0.06)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
            {nameEdit ? (
              <div style={{ display: 'flex', gap: 8, width: '100%', maxWidth: 280 }}>
                <input autoFocus value={nameVal} onChange={e => { setNameVal(e.target.value); setNameErr(''); }} onKeyDown={e => { if (e.key === 'Enter') saveName(); if (e.key === 'Escape') setNameEdit(false); }} maxLength={24}
                  style={{ flex: 1, background: 'rgba(0,0,0,0.4)', border: `1px solid ${nameErr ? 'rgba(239,68,68,0.5)' : 'rgba(124,58,237,0.4)'}`, borderRadius: 10, padding: '8px 12px', fontSize: 14, color: '#e2e8f0', outline: 'none' }} />
                <button onClick={saveName} disabled={nameBusy} style={{ padding: '8px 14px', borderRadius: 10, border: 'none', background: '#7c3aed', color: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>{nameBusy ? <Spinner /> : '✓'}</button>
                <button onClick={() => setNameEdit(false)} style={{ padding: '8px 10px', borderRadius: 10, border: '1px solid rgba(255,255,255,0.08)', background: 'transparent', color: '#475569', fontSize: 12, cursor: 'pointer' }}>✕</button>
              </div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 17, fontWeight: 800, color: '#e2e8f0' }}>
                  {isAnon ? `user#${user.uid.slice(-4)}` : (d?.displayName || user.displayName || 'Kullanıcı')}
                </span>
                {!isAnon && <button onClick={() => { setNameVal(d?.displayName || ''); setNameEdit(true); }} style={{ background: 'none', border: 'none', fontSize: 14, cursor: 'pointer', opacity: 0.5 }}>✏️</button>}
              </div>
            )}
            {nameErr && <p style={{ fontSize: 11, color: '#f87171' }}>{nameErr}</p>}
            {isAdmin && <span style={{ padding: '3px 10px', borderRadius: 20, fontSize: 10, fontWeight: 700, background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.3)', color: '#f87171' }}>ADMIN</span>}
          </div>
        </div>

        {/* İstatistik Kutucukları */}
        <div style={{ display: 'flex', gap: 10, marginBottom: 12 }}>
          {[
            { label: 'Altın',      val: `🪙 ${coins.toLocaleString()}`, color: '#fbbf24' },
            { label: 'Arkadaşlar', val: `${(d?.friends || []).length} / ${d?.friendSlots || 3}`, color: '#60a5fa' },
          ].map(s => (
            <div key={s.label} style={{ flex: 1, padding: '14px 16px', borderRadius: 16, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)', textAlign: 'center' }}>
              <p style={{ fontSize: 18, fontWeight: 800, color: s.color, marginBottom: 4 }}>{s.val}</p>
              <p style={{ fontSize: 10, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.08em', fontWeight: 700 }}>{s.label}</p>
            </div>
          ))}
        </div>

        {/* WW Bağlantı Kartı */}
        {wwLinked && wwData && (
          <div style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.06)', borderRadius: 18, padding: '16px', marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: rosesPrivate ? 10 : 14 }}>
              <span style={{ fontSize: 22 }}>🐺</span>
              <div style={{ flex: 1 }}>
                <p style={{ fontSize: 13, fontWeight: 700, color: '#e2e8f0' }}>{wwData.username || wwData.nick}</p>
                <p style={{ fontSize: 11, color: '#475569' }}>
                  {rosesPrivate ? '⚠️ Gül istatistikleri gizli' : `🌹 ${sentRoses.toLocaleString()} gönderilen gül`}
                </p>
              </div>
              {wwData.id && <span style={{ fontSize: 9, color: '#334155', background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.06)', padding: '3px 8px', borderRadius: 6 }}>ID bağlı</span>}
            </div>

            {rosesPrivate && (
              <div style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(251,191,36,0.07)', border: '1px solid rgba(251,191,36,0.2)', marginBottom: 10 }}>
                <p style={{ fontSize: 11, color: '#fbbf24', lineHeight: 1.5 }}>
                  🌹 Gül istatistiklerini <strong>herkese açık</strong> yaparak güncelle — gül geliri kazan!
                  <br /><span style={{ color: '#64748b' }}>(WW → Profil → Ayarlar → İstatistik Gizliliği)</span>
                </p>
              </div>
            )}

            {syncResult && (
              <div style={{ padding: '10px 12px', borderRadius: 10, marginBottom: 10,
                background: syncResult.rosesPrivate ? 'rgba(239,68,68,0.07)' : syncResult.coinsEarned > 0 ? 'rgba(34,197,94,0.07)' : 'rgba(255,255,255,0.03)',
                border: `1px solid ${syncResult.rosesPrivate ? 'rgba(239,68,68,0.2)' : syncResult.coinsEarned > 0 ? 'rgba(34,197,94,0.2)' : 'rgba(255,255,255,0.06)'}` }}>
                {syncResult.rosesPrivate
                  ? <p style={{ fontSize: 11, color: '#f87171' }}>Gül istatistikleri gizli — gelir hesaplanamadı.</p>
                  : syncResult.coinsEarned > 0
                    ? <p style={{ fontSize: 11, color: '#4ade80', lineHeight: 1.5 }}>✅ +{syncResult.coinsEarned.toLocaleString()} 🪙 ({syncResult.sentDiff?.toLocaleString()} yeni gül){syncResult.nickChanged && <><br />Nick güncellendi: <strong>{syncResult.newNick}</strong></>}</p>
                    : <p style={{ fontSize: 11, color: '#64748b' }}>Yeni gül geliri yok.{syncResult.nickChanged && <> Nick: <strong style={{ color: '#e2e8f0' }}>{syncResult.newNick}</strong></>}</p>}
              </div>
            )}

            {syncError && (
              <div style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(239,68,68,0.07)', border: '1px solid rgba(239,68,68,0.2)', marginBottom: 10 }}>
                <p style={{ fontSize: 11, color: '#f87171' }}>{syncError}</p>
              </div>
            )}

            <button onClick={syncWWProfile} disabled={syncBusy || cooldownLeft > 0}
              style={{ width: '100%', padding: '10px 0', borderRadius: 12, border: 'none',
                background: (syncBusy || cooldownLeft > 0) ? 'rgba(255,255,255,0.04)' : 'linear-gradient(135deg,#7c3aed,#a855f7)',
                color: (syncBusy || cooldownLeft > 0) ? '#475569' : '#fff',
                fontSize: 13, fontWeight: 700, cursor: (syncBusy || cooldownLeft > 0) ? 'default' : 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              {syncBusy ? <><Spinner /> Güncelleniyor…</>
                : cooldownLeft > 0 ? `⏳ ${cooldownMins}:${String(cooldownSecs).padStart(2, '0')} sonra güncelle`
                : '🔄 WW Profili Güncelle'}
            </button>
          </div>
        )}

        {/* Arkadaş Sistemi */}
        <div style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.06)', borderRadius: 18, padding: '16px', marginBottom: 12 }}>
          <Friends />
        </div>

        {/* Hesap Ayarları */}
        <Section title="Hesap">
          <Row label="Anonim Mod">
            <span style={{ fontSize: 11, color: isAnon ? '#a78bfa' : '#334155' }}>{isAnon ? 'Açık' : 'Kapalı'}</span>
            <Toggle on={isAnon} onToggle={() => toggleField('isAnonymous', isAnon)} />
          </Row>
          <Row label="Aramalardan Gizle">
            <span style={{ fontSize: 11, color: hideFromSearch ? '#a78bfa' : '#334155' }}>{hideFromSearch ? 'Gizli' : 'Görünür'}</span>
            <Toggle on={hideFromSearch} onToggle={() => toggleField('hideFromSearch', hideFromSearch)} />
          </Row>
          <Row label="Gardrobu Gizle">
            <span style={{ fontSize: 11, color: wardrobeHidden ? '#a78bfa' : '#334155' }}>{wardrobeHidden ? 'Gizli' : 'Görünür'}</span>
            <Toggle on={wardrobeHidden} onToggle={() => toggleField('wardrobeHidden', wardrobeHidden)} />
          </Row>
          <Row label="Mesaj Baloncukları">
            <span style={{ fontSize: 11, color: bubblesOn ? '#a78bfa' : '#334155' }}>{bubblesOn ? 'Açık' : 'Kapalı'}</span>
            <Toggle on={bubblesOn} onToggle={() => toggleField('showMessageBubbles', bubblesOn)} />
          </Row>
          <Row label="Wolvesville">
            {wwLinked ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: '#4ade80' }}>🐺 {wwData?.username || wwData?.nick}</span>
                <span style={{ fontSize: 10, padding: '2px 6px', borderRadius: 6, background: 'rgba(34,197,94,0.1)', border: '1px solid rgba(34,197,94,0.2)', color: '#4ade80' }}>Bağlı</span>
              </div>
            ) : !isWWUser ? (
              <button onClick={() => setWwLinkOpen(true)} style={{ padding: '6px 14px', borderRadius: 10, border: '1px solid rgba(124,58,237,0.3)', background: 'rgba(124,58,237,0.08)', color: '#a78bfa', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                Bağla +1000 🪙
              </button>
            ) : null}
          </Row>
        </Section>

        {/* Aksiyonlar */}
        <Section title="Aksiyonlar">

          {isAdmin && (
            <Row label="Admin Paneli">
              <button onClick={() => setView(VIEWS.ADMIN)} style={{ padding: '6px 14px', borderRadius: 10, border: '1px solid rgba(239,68,68,0.3)', background: 'rgba(239,68,68,0.06)', color: '#f87171', fontSize: 12, cursor: 'pointer' }}>Aç →</button>
            </Row>
          )}
        </Section>

        <button onClick={logout} style={{ width: '100%', padding: '13px 0', borderRadius: 14, border: '1px solid rgba(255,255,255,0.07)', background: 'rgba(255,255,255,0.03)', color: '#475569', fontSize: 13, cursor: 'pointer', marginTop: 4 }}>
          Çıkış Yap
        </button>

        <button onClick={() => setDeleteOpen(true)} style={{ width: '100%', padding: '11px 0', borderRadius: 14, border: '1px solid rgba(239,68,68,0.2)', background: 'rgba(239,68,68,0.04)', color: '#f87171', fontSize: 12, cursor: 'pointer', marginTop: 8, opacity: 0.75 }}>
          🗑 Hesabı Sil
        </button>
      </div>
    </div>
  );
}