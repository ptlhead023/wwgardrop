import { userRef } from './userRef';
import { useState } from 'react';
import { doc, setDoc, updateDoc, serverTimestamp, collection, query, where, getDocs, increment, addDoc } from 'firebase/firestore';
import { db } from './firebase';
import { wwFetch, hasWwKey, NO_KEY_MESSAGE } from './wwApi';
import { linkGoogle, unlinkGoogle } from './session';

/** WW API: Nick ile oyuncu ara */
async function fetchWWPlayerByNick(nickname) {
  try {
    const res = await wwFetch(`/players/search?username=${encodeURIComponent(nickname)}`);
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

const btn = { padding: '6px 14px', borderRadius: 10, border: '1px solid rgba(124,58,237,0.3)', background: 'rgba(124,58,237,0.08)', color: '#a78bfa', fontSize: 12, fontWeight: 600, cursor: 'pointer' };

function LinkRow({ icon, title, detail, children }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '11px 0', borderTop: '1px solid rgba(255,255,255,0.05)' }}>
      <span style={{ fontSize: 20 }}>{icon}</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ fontSize: 13, fontWeight: 700, color: '#e2e8f0', margin: 0 }}>{title}</p>
        <p style={{ fontSize: 11, color: '#64748b', margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{detail}</p>
      </div>
      {children}
    </div>
  );
}

const Linked = () => <span style={{ fontSize: 11, padding: '3px 8px', borderRadius: 8, background: 'rgba(34,197,94,0.1)', border: '1px solid rgba(34,197,94,0.2)', color: '#4ade80' }}>Bağlı</span>;

export default function AccountLinks({ userId, data, onChanged }) {
  const [wwOpen, setWwOpen]   = useState(false);
  const [busy, setBusy]       = useState(false);
  const [error, setError]     = useState('');
  const [pin, setPin]         = useState('');
  const [pinOpen, setPinOpen] = useState(false);

  if (!data) return null;
  const isGuest       = data.authType === 'guest';
  const primaryGoogle = data.authType === 'google' && !data.googleUid;
  const hasGoogle     = primaryGoogle || !!data.googleUid;
  const hasWW         = !!data.ww?.verified;

  const run = async (fn) => {
    setBusy(true); setError('');
    try { await fn(); await onChanged(); }
    catch (e) {
      if (e.code !== 'auth/popup-closed-by-user') setError(e.message);
    } finally { setBusy(false); }
  };

  const savePin = () => run(async () => {
    if (pin.length < 4) throw new Error('PIN en az 4 haneli olmalı.');
    await updateDoc(userRef(userId), { 'ww.pin': pin });
    setPin(''); setPinOpen(false);
  });

  return (
    <div style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.06)', borderRadius: 18, padding: '14px 16px 4px', marginBottom: 12 }}>
      {wwOpen && !hasWW && (
        <WWLinkModal userId={userId} isGuest={isGuest} onClose={() => setWwOpen(false)} onLinked={() => { setWwOpen(false); onChanged(); }} />
      )}
      <p style={{ fontSize: 10, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.1em', margin: '0 0 8px' }}>Bağlı Hesaplar</p>
      {isGuest && <p style={{ fontSize: 11, color: '#fbbf24', margin: '0 0 8px', lineHeight: 1.5 }}>Misafir hesabın sadece bu cihazda duruyor. Birini bağlarsan ilerlemen korunur.</p>}

      <LinkRow icon="🔵" title="Google" detail={hasGoogle ? (data.googleEmail || 'Bağlı') : 'Her cihazdan giriş yap'}>
        {!hasGoogle && <button disabled={busy} onClick={() => run(() => linkGoogle(userId))} style={btn}>{busy ? '…' : 'Bağla'}</button>}
        {hasGoogle && <Linked />}
        {/* Sonradan bağlanan Google, başka bir giriş yolu varsa kaldırılabilir */}
        {data.googleUid && data.googleUid !== userId && hasWW && data.ww?.pin && (
          <button disabled={busy} onClick={() => window.confirm('Google bağlantısı kaldırılsın mı?') && run(() => unlinkGoogle(userId))}
            style={{ ...btn, color: '#f87171', borderColor: 'rgba(239,68,68,0.3)', background: 'transparent' }}>Kaldır</button>
        )}
      </LinkRow>

      <LinkRow icon="🐺" title="Wolvesville" detail={hasWW ? (data.ww.username || data.ww.nick) : 'Bağla: +1000 🪙 ve gül geliri'}>
        {!hasWW && <button onClick={() => setWwOpen(true)} style={btn}>Bağla</button>}
        {hasWW && <button onClick={() => { setPinOpen(o => !o); setError(''); }} style={btn}>{data.ww.pin ? 'PIN değiştir' : 'PIN belirle'}</button>}
        {hasWW && <Linked />}
      </LinkRow>

      {pinOpen && (
        <div style={{ display: 'flex', gap: 8, paddingBottom: 12 }}>
          <input type="password" inputMode="numeric" value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 11))} placeholder="Yeni PIN (4-11 rakam)" autoComplete="new-password"
            style={{ flex: 1, minWidth: 0, padding: '8px 12px', borderRadius: 10, border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(0,0,0,0.3)', color: '#e2e8f0', fontSize: 13, outline: 'none' }} />
          <button disabled={busy || pin.length < 4} onClick={savePin} style={btn}>Kaydet</button>
        </div>
      )}
      {error && <p style={{ fontSize: 12, color: '#f87171', padding: '0 0 10px', margin: 0 }}>{error}</p>}
    </div>
  );
}

function WWLinkModal({ userId, isGuest, onClose, onLinked }) {
  const [pin, setPin]       = useState('');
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
    if (pin.length < 4) return setError('PIN en az 4 haneli olmalı.');
    let snap = await getDocs(query(collection(db, 'users'), where('ww.nick', '==', n.toLowerCase())));
    if (snap.empty) snap = await getDocs(query(collection(db, 'guests'), where('ww.nick', '==', n.toLowerCase())));
    if (!snap.empty && snap.docs[0].id !== userId) return setError('Bu nick başka bir hesaba bağlı.');
    setStep('verify');
  };

  const handleVerify = async () => {
    if (!hasWwKey()) return setError(NO_KEY_MESSAGE);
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

      await setDoc(userRef(userId), {
        ww: { nick: nick.trim().toLowerCase(), username: nick.trim(), pin, id: player.id ?? null, verified: true, verifiedAt: serverTimestamp(), lastSentRoses: sentRoses, lastReceivedRoses: receivedRoses, lastRoseUpdate: serverTimestamp(), rosesPrivate: player.rosesPrivate },
        coins: increment(1000 + roseCoins * 2),
        ...(isGuest && { authType: 'ww', convertedFromGuest: true }),
      }, { merge: true });

      await addDoc(collection(db, 'notifications'), {
        userId, type: 'ww_linked', read: false, createdAt: serverTimestamp(),
        data: { message: `WW hesabın bağlandı! +1000 🪙${roseCoins > 0 ? ` + ${(roseCoins * 2).toLocaleString()} 🪙 gül geliri` : ''} kazandın.`, coinsEarned: 1000 + roseCoins * 2 },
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
            <input type="password" inputMode="numeric" value={pin} onChange={e => { setPin(e.target.value.replace(/\D/g, '').slice(0, 11)); setError(''); }} placeholder="WW girişi için PIN belirle (4-11 rakam)" autoComplete="new-password"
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
