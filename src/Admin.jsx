import { useState, useEffect } from 'react';
import {
  collection, query, orderBy, limit, getDocs,
  doc, updateDoc, getDoc, where, startAfter,
} from 'firebase/firestore';
import { db } from './firebase';
import { useAuth } from './App';

// ── Yardımcı ──────────────────────────────────────────────────
function timeAgo(ts) {
  if (!ts) return '—';
  const d = ts.toMillis ? ts.toMillis() : ts;
  const diff = Date.now() - d;
  if (diff < 60000)    return 'Az önce';
  if (diff < 3600000)  return `${Math.floor(diff/60000)} dk`;
  if (diff < 86400000) return `${Math.floor(diff/3600000)} sa`;
  return `${Math.floor(diff/86400000)} gün`;
}

function Spinner() {
  return (
    <>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
      <div style={{ width:16, height:16, borderRadius:'50%', border:'2px solid rgba(255,255,255,0.15)', borderTopColor:'#a78bfa', animation:'spin 0.7s linear infinite', display:'inline-block' }} />
    </>
  );
}

function Badge({ children, color = '#64748b' }) {
  return (
    <span style={{
      padding: '2px 8px', borderRadius: 20, fontSize: 10, fontWeight: 700,
      background: `${color}22`, border: `1px solid ${color}55`, color,
    }}>{children}</span>
  );
}

// ── Kullanıcılar Sekmesi ──────────────────────────────────────
function UsersTab() {
  const [users,      setUsers]      = useState([]);
  const [loading,    setLoading]    = useState(false);
  const [search,     setSearch]     = useState('');
  const [lastDoc,    setLastDoc]    = useState(null);
  const [hasMore,    setHasMore]    = useState(true);
  const [selected,   setSelected]   = useState(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [banReason,  setBanReason]  = useState('');
  const [coinAmt,    setCoinAmt]    = useState('');
  const [coinMsg,    setCoinMsg]    = useState('');
  const [toast,      setToast]      = useState(null);

  const showToast = (msg, ok = true) => {
    setToast({ msg, ok });
    setTimeout(() => setToast(null), 3000);
  };

  const fetchUsers = async (reset = false) => {
    setLoading(true);
    try {
      let q;
      if (search.trim()) {
        // Basit arama: displayName prefix
        const s = search.trim();
        q = query(
          collection(db, 'users'),
          orderBy('displayName'),
          where('displayName', '>=', s),
          where('displayName', '<=', s + '\uf8ff'),
          limit(20)
        );
      } else {
        q = reset || !lastDoc
          ? query(collection(db, 'users'), orderBy('createdAt', 'desc'), limit(20))
          : query(collection(db, 'users'), orderBy('createdAt', 'desc'), startAfter(lastDoc), limit(20));
      }
      const snap = await getDocs(q);
      const rows = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      if (reset || search.trim()) {
        setUsers(rows);
      } else {
        setUsers(p => [...p, ...rows]);
      }
      setLastDoc(snap.docs[snap.docs.length - 1] || null);
      setHasMore(snap.docs.length === 20);
    } catch (e) {
      showToast('Yüklenemedi: ' + e.message, false);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchUsers(true); }, []);

  const handleSearch = (e) => {
    e.preventDefault();
    setLastDoc(null);
    fetchUsers(true);
  };

  const refreshSelected = async () => {
    if (!selected) return;
    const snap = await getDoc(doc(db, 'users', selected.id));
    if (snap.exists()) {
      const updated = { id: snap.id, ...snap.data() };
      setSelected(updated);
      setUsers(p => p.map(u => u.id === updated.id ? updated : u));
    }
  };

  const banUser = async () => {
    if (!selected) return;
    setActionBusy(true);
    try {
      await updateDoc(doc(db, 'users', selected.id), { isBanned: true, banReason: banReason || 'Kural ihlali' });
      showToast('Kullanıcı banlandı');
      setBanReason('');
      await refreshSelected();
    } catch (e) { showToast(e.message, false); }
    finally { setActionBusy(false); }
  };

  const unbanUser = async () => {
    if (!selected) return;
    setActionBusy(true);
    try {
      await updateDoc(doc(db, 'users', selected.id), { isBanned: false, banReason: null });
      showToast('Ban kaldırıldı');
      await refreshSelected();
    } catch (e) { showToast(e.message, false); }
    finally { setActionBusy(false); }
  };

  const sendCoins = async () => {
    const amt = parseInt(coinAmt);
    if (!amt || amt <= 0) return;
    setActionBusy(true);
    try {
      const snap = await getDoc(doc(db, 'users', selected.id));
      const cur  = snap.data()?.coins ?? 0;
      await updateDoc(doc(db, 'users', selected.id), { coins: cur + amt });
      // Bildirim (best-effort)
      try {
        const { addDoc, serverTimestamp } = await import('firebase/firestore');
        await addDoc(collection(db, 'notifications'), {
          userId:          selected.id,
          type:            'coin_received',
          fromUserId:      'admin',
          fromDisplayName: 'Admin',
          data:            { amount: amt, message: coinMsg || 'Admin hediyesi' },
          read:            false,
          createdAt:       serverTimestamp(),
        });
      } catch {}
      showToast(`+${amt} 🪙 gönderildi`);
      setCoinAmt('');
      setCoinMsg('');
      await refreshSelected();
    } catch (e) { showToast(e.message, false); }
    finally { setActionBusy(false); }
  };

  return (
    <div style={{ display: 'flex', gap: 0, height: '100%', minHeight: 0 }}>

      {/* Sol: liste */}
      <div style={{ width: 260, flexShrink: 0, borderRight: '1px solid rgba(255,255,255,0.07)', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        <form onSubmit={handleSearch} style={{ padding: '12px 12px 8px', flexShrink: 0 }}>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Ad veya UID ara…"
              style={{
                flex: 1, padding: '8px 10px', borderRadius: 10, fontSize: 12,
                border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(255,255,255,0.04)',
                color: '#e2e8f0', outline: 'none',
              }}
            />
            <button type="submit" style={{ padding: '8px 12px', borderRadius: 10, border: 'none', background: '#7c3aed', color: '#fff', fontSize: 12, cursor: 'pointer' }}>
              🔍
            </button>
          </div>
        </form>

        <div style={{ flex: 1, overflowY: 'auto' }}>
          {users.map(u => (
            <button
              key={u.id}
              onClick={() => setSelected(u)}
              style={{
                width: '100%', textAlign: 'left', padding: '10px 14px',
                border: 'none', borderBottom: '1px solid rgba(255,255,255,0.04)',
                background: selected?.id === u.id ? 'rgba(124,58,237,0.12)' : 'transparent',
                cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 9,
                transition: 'background 0.1s',
              }}
            >
              <div style={{ width: 32, height: 32, borderRadius: '50%', background: 'rgba(124,58,237,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, flexShrink: 0 }}>
                {u.isBanned ? '🚫' : u.isAdmin ? '🔴' : '👤'}
              </div>
              <div style={{ minWidth: 0 }}>
                <p style={{ fontSize: 12, fontWeight: 700, color: u.isBanned ? '#f87171' : '#e2e8f0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {u.displayName || `user#${u.id.slice(-4)}`}
                </p>
                <p style={{ fontSize: 10, color: '#334155', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.googleEmail || u.id}</p>
              </div>
            </button>
          ))}

          {hasMore && !search && (
            <button onClick={() => fetchUsers(false)} disabled={loading}
              style={{ width: '100%', padding: '10px', fontSize: 11, color: '#7c3aed', background: 'none', border: 'none', cursor: 'pointer' }}>
              {loading ? 'Yükleniyor…' : 'Daha fazla'}
            </button>
          )}
        </div>
      </div>

      {/* Sağ: detay */}
      <div style={{ flex: 1, overflowY: 'auto', padding: 20 }}>
        {toast && (
          <div style={{
            position: 'fixed', top: 70, right: 20, zIndex: 9999,
            padding: '10px 18px', borderRadius: 12, fontSize: 13, fontWeight: 700,
            background: toast.ok ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)',
            border: `1px solid ${toast.ok ? 'rgba(34,197,94,0.4)' : 'rgba(239,68,68,0.4)'}`,
            color: toast.ok ? '#4ade80' : '#f87171',
            boxShadow: '0 4px 20px rgba(0,0,0,0.4)',
          }}>{toast.msg}</div>
        )}

        {!selected ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: 12, color: '#334155' }}>
            <span style={{ fontSize: 36 }}>👈</span>
            <p style={{ fontSize: 13 }}>Bir kullanıcı seç</p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 480 }}>
            {/* Başlık */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{ width: 48, height: 48, borderRadius: '50%', background: 'rgba(124,58,237,0.15)', border: '2px solid rgba(124,58,237,0.3)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20 }}>
                {selected.isBanned ? '🚫' : selected.isAdmin ? '🔴' : '👤'}
              </div>
              <div>
                <p style={{ fontSize: 16, fontWeight: 800, color: '#e2e8f0' }}>{selected.displayName || `user#${selected.id.slice(-4)}`}</p>
                <p style={{ fontSize: 11, color: '#475569' }}>{selected.googleEmail}</p>
              </div>
              <div style={{ marginLeft: 'auto', display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                {selected.isAdmin   && <Badge color="#f87171">ADMIN</Badge>}
                {selected.isBanned  && <Badge color="#ef4444">BANLI</Badge>}
                {selected.ww?.verified && <Badge color="#4ade80">🐺 WW</Badge>}
              </div>
            </div>

            {/* Bilgiler */}
            <div style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.06)', borderRadius: 14, padding: '4px 14px' }}>
              {[
                ['UID',         selected.id],
                ['Kayıt',       timeAgo(selected.createdAt) + ' önce'],
                ['Son giriş',   timeAgo(selected.lastLoginAt) + ' önce'],
                ['Altın',       `🪙 ${(selected.coins||0).toLocaleString()}`],
                ['Arkadaş',     `${(selected.friends||[]).length} / ${selected.friendSlots||3}`],
                ['Auth',        selected.authType || 'google'],
                ['IP',          selected.ipv4 || '—'],
                ['WW',          selected.ww?.username || '—'],
              ].map(([k, v]) => (
                <div key={k} style={{ display: 'flex', padding: '10px 0', borderBottom: '1px solid rgba(255,255,255,0.04)' }}>
                  <span style={{ flex: 1, fontSize: 12, color: '#64748b' }}>{k}</span>
                  <span style={{ fontSize: 12, color: '#e2e8f0', fontFamily: k==='UID'||k==='IP' ? 'monospace' : 'inherit', wordBreak: 'break-all', textAlign: 'right', maxWidth: 220 }}>{v}</span>
                </div>
              ))}
            </div>

            {/* Ban aksiyonu */}
            <div style={{ background: 'rgba(239,68,68,0.05)', border: '1px solid rgba(239,68,68,0.15)', borderRadius: 14, padding: 14 }}>
              <p style={{ fontSize: 11, fontWeight: 700, color: '#f87171', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 10 }}>Ban Yönetimi</p>
              {selected.isBanned ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <p style={{ flex: 1, fontSize: 12, color: '#94a3b8' }}>
                    Neden: <strong>{selected.banReason || 'Belirtilmedi'}</strong>
                  </p>
                  <button onClick={unbanUser} disabled={actionBusy}
                    style={{ padding: '8px 18px', borderRadius: 10, border: 'none', background: 'rgba(34,197,94,0.15)', color: '#4ade80', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                    {actionBusy ? <Spinner /> : 'Banı Kaldır'}
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    value={banReason}
                    onChange={e => setBanReason(e.target.value)}
                    placeholder="Ban nedeni (opsiyonel)"
                    style={{ flex: 1, padding: '8px 10px', borderRadius: 10, border: '1px solid rgba(239,68,68,0.25)', background: 'rgba(0,0,0,0.3)', color: '#e2e8f0', fontSize: 12, outline: 'none' }}
                  />
                  <button onClick={banUser} disabled={actionBusy}
                    style={{ padding: '8px 16px', borderRadius: 10, border: 'none', background: 'rgba(239,68,68,0.2)', color: '#f87171', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                    {actionBusy ? <Spinner /> : '🚫 Banla'}
                  </button>
                </div>
              )}
            </div>

            {/* Coin gönder */}
            <div style={{ background: 'rgba(234,179,8,0.05)', border: '1px solid rgba(234,179,8,0.15)', borderRadius: 14, padding: 14 }}>
              <p style={{ fontSize: 11, fontWeight: 700, color: '#fbbf24', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 10 }}>Altın Gönder</p>
              <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                <input
                  value={coinAmt}
                  onChange={e => setCoinAmt(e.target.value.replace(/\D/g,''))}
                  placeholder="Miktar"
                  style={{ width: 90, padding: '8px 10px', borderRadius: 10, border: '1px solid rgba(234,179,8,0.25)', background: 'rgba(0,0,0,0.3)', color: '#fbbf24', fontSize: 13, outline: 'none', fontWeight: 700 }}
                />
                <input
                  value={coinMsg}
                  onChange={e => setCoinMsg(e.target.value)}
                  placeholder="Mesaj (opsiyonel)"
                  style={{ flex: 1, padding: '8px 10px', borderRadius: 10, border: '1px solid rgba(255,255,255,0.08)', background: 'rgba(0,0,0,0.3)', color: '#e2e8f0', fontSize: 12, outline: 'none' }}
                />
              </div>
              <button onClick={sendCoins} disabled={actionBusy || !coinAmt}
                style={{ width: '100%', padding: '9px 0', borderRadius: 10, border: 'none', background: 'rgba(234,179,8,0.15)', color: '#fbbf24', fontSize: 13, fontWeight: 700, cursor: 'pointer', opacity: coinAmt ? 1 : 0.5 }}>
                {actionBusy ? <Spinner /> : `🪙 ${coinAmt||0} Altın Gönder`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Site Ayarları Sekmesi ─────────────────────────────────────
function SettingsTab() {
  const [cfg,   setCfg]   = useState(null);
  const [busy,  setBusy]  = useState(false);
  const [toast, setToast] = useState(null);

  const showToast = (msg, ok = true) => {
    setToast({ msg, ok });
    setTimeout(() => setToast(null), 3000);
  };

  useEffect(() => {
    getDoc(doc(db, 'admin', 'config')).then(snap => {
      if (snap.exists()) setCfg(snap.data());
      else setCfg({
        maintenanceMode:    false,
        maintenanceMessage: '',
        registrationEnabled: true,
        googleAuthEnabled:  true,
        wwAuthEnabled:      true,
      });
    });
  }, []);

  const save = async (patch) => {
    setBusy(true);
    try {
      const { setDoc, serverTimestamp } = await import('firebase/firestore');
      const next = { ...cfg, ...patch };
      await setDoc(doc(db, 'admin', 'config'), next, { merge: true });
      setCfg(next);
      showToast('Kaydedildi');
    } catch (e) { showToast(e.message, false); }
    finally { setBusy(false); }
  };

  if (!cfg) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', gap: 10, color: '#475569' }}>
      <Spinner /> <span style={{ fontSize: 13 }}>Yükleniyor…</span>
    </div>
  );

  const Toggle = ({ label, desc, value, onChange, danger }) => (
    <div style={{ display: 'flex', alignItems: 'center', padding: '14px 0', borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
      <div style={{ flex: 1 }}>
        <p style={{ fontSize: 13, fontWeight: 700, color: danger && value ? '#f87171' : '#e2e8f0' }}>{label}</p>
        {desc && <p style={{ fontSize: 11, color: '#475569', marginTop: 2 }}>{desc}</p>}
      </div>
      <div
        onClick={() => onChange(!value)}
        style={{
          width: 44, height: 24, borderRadius: 12, flexShrink: 0,
          background: value ? (danger ? '#ef4444' : '#7c3aed') : 'rgba(255,255,255,0.1)',
          position: 'relative', cursor: busy ? 'default' : 'pointer', transition: 'background 0.2s',
        }}
      >
        <div style={{ position: 'absolute', top: 4, borderRadius: '50%', width: 16, height: 16, background: '#fff', transition: 'left 0.2s', left: value ? 24 : 4 }} />
      </div>
    </div>
  );

  return (
    <div style={{ maxWidth: 520, padding: 20 }}>
      {toast && (
        <div style={{
          position: 'fixed', top: 70, right: 20, zIndex: 9999,
          padding: '10px 18px', borderRadius: 12, fontSize: 13, fontWeight: 700,
          background: toast.ok ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)',
          border: `1px solid ${toast.ok ? 'rgba(34,197,94,0.4)' : 'rgba(239,68,68,0.4)'}`,
          color: toast.ok ? '#4ade80' : '#f87171',
        }}>{toast.msg}</div>
      )}

      {/* Maintenance */}
      <div style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.07)', borderRadius: 16, padding: '4px 16px 14px', marginBottom: 16 }}>
        <p style={{ fontSize: 10, fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.1em', padding: '14px 0 4px' }}>Bakım Modu</p>
        <Toggle
          label="Bakım Modu"
          desc="Açıkken tüm kullanıcılar bakım ekranı görür (adminler hariç)"
          value={cfg.maintenanceMode}
          onChange={v => save({ maintenanceMode: v })}
          danger
        />
        <div style={{ marginTop: 12 }}>
          <p style={{ fontSize: 11, color: '#64748b', marginBottom: 6 }}>Bakım mesajı</p>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              value={cfg.maintenanceMessage || ''}
              onChange={e => setCfg(p => ({ ...p, maintenanceMessage: e.target.value }))}
              placeholder="Sistem bakımda. Lütfen daha sonra deneyin."
              style={{
                flex: 1, padding: '9px 12px', borderRadius: 10, fontSize: 12,
                border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(0,0,0,0.3)',
                color: '#e2e8f0', outline: 'none',
              }}
            />
            <button onClick={() => save({ maintenanceMessage: cfg.maintenanceMessage })} disabled={busy}
              style={{ padding: '9px 16px', borderRadius: 10, border: 'none', background: '#7c3aed', color: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
              Kaydet
            </button>
          </div>
        </div>
      </div>

      {/* Kayıt & Giriş */}
      <div style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.07)', borderRadius: 16, padding: '4px 16px', marginBottom: 16 }}>
        <p style={{ fontSize: 10, fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.1em', padding: '14px 0 4px' }}>Kayıt & Giriş</p>
        <Toggle
          label="Yeni Kayıtlar"
          desc="Kapalıyken yeni hesap oluşturulamaz"
          value={cfg.registrationEnabled !== false}
          onChange={v => save({ registrationEnabled: v })}
        />
        <Toggle
          label="Google ile Giriş"
          desc="Google OAuth yöntemi aktif/inaktif"
          value={cfg.googleAuthEnabled !== false}
          onChange={v => save({ googleAuthEnabled: v })}
        />
        <Toggle
          label="Wolvesville ile Giriş"
          desc="WW nick + PIN yöntemi aktif/inaktif"
          value={cfg.wwAuthEnabled !== false}
          onChange={v => save({ wwAuthEnabled: v })}
        />
      </div>

      {/* Durum özeti */}
      <div style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.07)', borderRadius: 16, padding: '14px 16px' }}>
        <p style={{ fontSize: 11, color: '#475569', marginBottom: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em' }}>Durum Özeti</p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {[
            { label: 'Bakım',    active: cfg.maintenanceMode,          color: '#f87171' },
            { label: 'Kayıt',    active: cfg.registrationEnabled !== false, color: '#4ade80' },
            { label: 'Google',   active: cfg.googleAuthEnabled !== false,   color: '#60a5fa' },
            { label: 'WW Giriş', active: cfg.wwAuthEnabled !== false,       color: '#a78bfa' },
          ].map(s => (
            <div key={s.label} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 20, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.07)' }}>
              <div style={{ width: 7, height: 7, borderRadius: '50%', background: s.label === 'Bakım' ? (s.active ? '#f87171' : '#4ade80') : (s.active ? '#4ade80' : '#f87171') }} />
              <span style={{ fontSize: 11, color: '#94a3b8' }}>{s.label}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Ana Admin Bileşeni ────────────────────────────────────────
export default function Admin() {
  const { userDoc, setView, VIEWS } = useAuth();
  const [tab, setTab] = useState('users');

  if (!userDoc?.isAdmin) {
    return (
      <div style={{ minHeight: '100dvh', background: '#030712', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14 }}>
        <span style={{ fontSize: 48 }}>🚫</span>
        <p style={{ fontSize: 14, color: '#f87171' }}>Bu sayfaya erişim yetkiniz yok.</p>
        <button onClick={() => setView(VIEWS.HOME)} style={{ padding: '8px 22px', borderRadius: 12, border: 'none', background: '#7c3aed', color: '#fff', fontSize: 13, cursor: 'pointer' }}>
          Ana Sayfaya Dön
        </button>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100dvh', background: '#030712', display: 'flex', flexDirection: 'column' }}>
      {/* Header */}
      <div style={{ padding: '16px 18px 0', flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <span style={{ fontSize: 20 }}>🔴</span>
          <p style={{ fontSize: 18, fontWeight: 800, color: '#e2e8f0' }}>Admin Paneli</p>
        </div>
        {/* Sekmeler */}
        <div style={{ display: 'flex', borderBottom: '1px solid rgba(255,255,255,0.07)' }}>
          {[
            { id: 'users',    label: '👥 Kullanıcılar' },
            { id: 'settings', label: '⚙️ Site Ayarları' },
          ].map(t => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              style={{
                padding: '10px 18px', fontSize: 13, fontWeight: 700,
                border: 'none', background: 'none', cursor: 'pointer',
                color: tab === t.id ? '#a78bfa' : '#334155',
                borderBottom: tab === t.id ? '2px solid #7c3aed' : '2px solid transparent',
                transition: 'color 0.12s',
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* İçerik */}
      <div style={{ flex: 1, minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
        {tab === 'users'    && <div style={{ flex: 1, display: 'flex', minHeight: 0, overflow: 'hidden' }}><UsersTab /></div>}
        {tab === 'settings' && <div style={{ flex: 1, overflowY: 'auto' }}><SettingsTab /></div>}
      </div>
    </div>
  );
}