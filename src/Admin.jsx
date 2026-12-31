import useMedia from './useMedia';
import { publishCatalog, publishSets, publishColors } from './catalog';
import { useState, useEffect, useCallback } from 'react';
import {
  collection, query, orderBy, limit, getDocs,
  doc, updateDoc, getDoc, where, startAfter,
  setDoc, addDoc, serverTimestamp, deleteDoc,
  increment, writeBatch, onSnapshot, deleteField,
} from 'firebase/firestore';
import { db } from './firebase';
import { useAuth } from './App';
import { wwFetch, cleanApiKey, cleanBaseUrl, DEFAULT_WW_API_BASE } from './wwApi';

function timeAgo(ts) {
  if (!ts) return '—';
  const d    = ts.toMillis ? ts.toMillis() : ts;
  const diff = Date.now() - d;
  if (diff < 60000)    return 'Az önce';
  if (diff < 3600000)  return `${Math.floor(diff / 60000)} dk önce`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} sa önce`;
  return `${Math.floor(diff / 86400000)} gün önce`;
}

function formatDate(ts) {
  if (!ts) return '—';
  const d = ts.toMillis ? new Date(ts.toMillis()) : new Date(ts);
  return d.toLocaleString('tr-TR', { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' });
}

function Spinner({ size = 16 }) {
  return (
    <>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
      <div style={{ width: size, height: size, borderRadius: '50%', border: '2px solid rgba(255,255,255,0.15)', borderTopColor: '#a78bfa', animation: 'spin 0.7s linear infinite', display: 'inline-block', flexShrink: 0 }} />
    </>
  );
}

function Badge({ children, color = '#64748b' }) {
  return (
    <span style={{ padding: '2px 8px', borderRadius: 20, fontSize: 10, fontWeight: 700, background: `${color}22`, border: `1px solid ${color}55`, color, whiteSpace: 'nowrap' }}>
      {children}
    </span>
  );
}

function Toast({ msg, ok }) {
  return (
    <div style={{
      position: 'fixed', top: 70, right: 20, zIndex: 9999,
      padding: '10px 18px', borderRadius: 12, fontSize: 13, fontWeight: 700,
      background: ok ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)',
      border: `1px solid ${ok ? 'rgba(34,197,94,0.4)' : 'rgba(239,68,68,0.4)'}`,
      color: ok ? '#4ade80' : '#f87171',
      boxShadow: '0 4px 20px rgba(0,0,0,0.5)',
    }}>{msg}</div>
  );
}

function SectionBox({ title, color = '#a78bfa', children }) {
  return (
    <div style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.07)', borderRadius: 14, overflow: 'hidden' }}>
      <div style={{ padding: '10px 14px', borderBottom: '1px solid rgba(255,255,255,0.05)', background: `${color}0d` }}>
        <p style={{ fontSize: 10, fontWeight: 700, color, textTransform: 'uppercase', letterSpacing: '0.1em' }}>{title}</p>
      </div>
      <div style={{ padding: 14 }}>{children}</div>
    </div>
  );
}

function InfoRow({ label, value, mono = false }) {
  return (
    <div style={{ display: 'flex', padding: '8px 0', borderBottom: '1px solid rgba(255,255,255,0.04)' }}>
      <span style={{ flex: '0 0 120px', fontSize: 11, color: '#475569' }}>{label}</span>
      <span style={{ fontSize: 11, color: '#e2e8f0', fontFamily: mono ? 'monospace' : 'inherit', wordBreak: 'break-all', textAlign: 'right', flex: 1 }}>{value ?? '—'}</span>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// İstatistik Sekmesi
// ─────────────────────────────────────────────────────────────
function StatsTab() {
  const [stats,   setStats]   = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const snap  = await withPrivate(await getDocs(collection(db, 'users')));
        const users = snap.docs.map(d => d.data());
        const now   = Date.now();
        const day   = 86400000;
        setStats({
          total:      users.length,
          newToday:   users.filter(u => u.createdAt && (now - (u.createdAt.toMillis?.() ?? 0)) < day).length,
          active24h:  users.filter(u => u.lastLoginAt && (now - (u.lastLoginAt.toMillis?.() ?? 0)) < day).length,
          active7d:   users.filter(u => u.lastLoginAt && (now - (u.lastLoginAt.toMillis?.() ?? 0)) < 7 * day).length,
          banned:     users.filter(u => u.isBanned).length,
          admins:     users.filter(u => u.isAdmin).length,
          wwLinked:   users.filter(u => u.ww?.verified).length,
          google:     users.filter(u => u.authType === 'google').length,
          wwAuth:     users.filter(u => u.authType === 'ww').length,
          guests:     users.filter(u => u.authType === 'guest').length,
          totalCoins: users.reduce((s, u) => s + (u.coins || 0), 0),
        });
      } catch {}
      setLoading(false);
    })();
  }, []);

  if (loading) return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:200, gap:10, color:'#475569' }}>
      <Spinner /> <span style={{fontSize:13}}>Yükleniyor…</span>
    </div>
  );
  if (!stats) return null;

  const cards = [
    { label:'Toplam Kullanıcı', value: stats.total,                             color:'#a78bfa', icon:'👥' },
    { label:'Bugün Yeni',       value: stats.newToday,                          color:'#4ade80', icon:'🆕' },
    { label:'Son 24s Aktif',    value: stats.active24h,                         color:'#60a5fa', icon:'🟢' },
    { label:'Son 7 Gün Aktif',  value: stats.active7d,                          color:'#818cf8', icon:'📊' },
    { label:'Banlı',            value: stats.banned,                            color:'#f87171', icon:'🚫' },
    { label:'WW Bağlı',         value: stats.wwLinked,                          color:'#34d399', icon:'🐺' },
    { label:'Google Auth',      value: stats.google,                            color:'#60a5fa', icon:'🔵' },
    { label:'WW Auth',          value: stats.wwAuth,                            color:'#a78bfa', icon:'🐺' },
    { label:'Misafir',          value: stats.guests,                            color:'#facc15', icon:'👋' },
    { label:'Admin',            value: stats.admins,                            color:'#f97316', icon:'🔴' },
    { label:'Toplam Altın',     value:`🪙 ${stats.totalCoins.toLocaleString()}`, color:'#fbbf24', icon:'🪙' },
  ];

  return (
    <div style={{ padding: 20 }}>
      <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill,minmax(155px,1fr))', gap:10 }}>
        {cards.map(c => (
          <div key={c.label} style={{ background:'rgba(255,255,255,0.02)', border:'1px solid rgba(255,255,255,0.07)', borderRadius:14, padding:'16px 14px' }}>
            <div style={{ fontSize:22, marginBottom:8 }}>{c.icon}</div>
            <p style={{ fontSize:22, fontWeight:800, color:c.color, marginBottom:4 }}>{c.value}</p>
            <p style={{ fontSize:10, color:'#475569', fontWeight:700, textTransform:'uppercase', letterSpacing:'0.08em' }}>{c.label}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Kullanıcı Detay
// ─────────────────────────────────────────────────────────────
function UserDetail({ selected, onRefresh, onToast }) {
  const [actionBusy, setActionBusy] = useState(false);
  const [banReason,  setBanReason]  = useState('');
  const [coinAmt,    setCoinAmt]    = useState('');
  const [coinMsg,    setCoinMsg]    = useState('');
  const [nameVal,    setNameVal]    = useState('');
  const [nameEdit,   setNameEdit]   = useState(false);
  const [confirmBan, setConfirmBan] = useState(false);
  const [ipInfo,     setIpInfo]     = useState(null);

  useEffect(() => {
    setNameVal(selected.displayName || '');
    setIpInfo(null); setNameEdit(false); setConfirmBan(false);
  }, [selected.id]);

  const run = (fn) => async (...args) => {
    setActionBusy(true);
    try { await fn(...args); }
    catch (e) { onToast(e.message, false); }
    finally { setActionBusy(false); }
  };

  const banUser    = run(async () => {
    await updateDoc(doc(db,'users',selected.id), { isBanned:true, banReason:banReason||'Kural ihlali', bannedAt:serverTimestamp() });
    onToast('Kullanıcı banlandı'); setBanReason(''); setConfirmBan(false); onRefresh();
  });
  const unbanUser  = run(async () => {
    await updateDoc(doc(db,'users',selected.id), { isBanned:false, banReason:null });
    onToast('Ban kaldırıldı'); onRefresh();
  });
  const sendCoins  = run(async () => {
    const amt = parseInt(coinAmt); if (!amt||amt<=0) return;
    const snap = await getDoc(doc(db,'users',selected.id));
    await updateDoc(doc(db,'users',selected.id), { coins:(snap.data()?.coins||0)+amt });
    try { await addDoc(collection(db,'notifications'), { userId:selected.id, type:'coin_received', fromUserId:'admin', fromDisplayName:'Admin', data:{ amount:amt, message:coinMsg||'Admin hediyesi' }, read:false, createdAt:serverTimestamp() }); } catch {}
    onToast(`+${amt} 🪙 gönderildi`); setCoinAmt(''); setCoinMsg(''); onRefresh();
  });
  const takeCoins  = run(async () => {
    const amt = parseInt(coinAmt); if (!amt||amt<=0) return;
    const snap = await getDoc(doc(db,'users',selected.id));
    await updateDoc(doc(db,'users',selected.id), { coins:Math.max(0,(snap.data()?.coins||0)-amt) });
    onToast(`-${amt} 🪙 alındı`); setCoinAmt(''); onRefresh();
  });
  const saveName   = run(async () => {
    if (!nameVal.trim()) return;
    await updateDoc(doc(db,'users',selected.id), { displayName:nameVal.trim() });
    onToast('İsim güncellendi'); setNameEdit(false); onRefresh();
  });
  const toggleAdmin = run(async () => {
    const next = !selected.isAdmin;
    await updateDoc(doc(db,'users',selected.id), { isAdmin:next });
    onToast(next ? '✅ Admin yapıldı' : 'Admin yetkisi kaldırıldı'); onRefresh();
  });
  const unlinkWW   = run(async () => {
    await updateDoc(doc(db,'users',selected.id), { ww:null });
    onToast('WW bağlantısı kaldırıldı'); onRefresh();
  });

  // Bölge yönetimi
  const REGIONS = Array.from({ length: 10 }, (_, i) => i + 1);
  const userRegions = selected.regions ?? [1];
  const toggleRegion = run(async (r) => {
    let next;
    if (userRegions.includes(r)) {
      // En az 1 bölge kalmalı
      if (userRegions.length <= 1) { onToast('En az 1 bölge olmalı', false); return; }
      next = userRegions.filter(x => x !== r);
    } else {
      next = [...userRegions, r].sort((a, b) => a - b);
    }
    await updateDoc(doc(db,'users',selected.id), { regions: next });
    onToast(`Bölge güncellendi: ${next.map(x => 'B'+x).join(', ')}`); onRefresh();
  });

  const lookupIP = async () => {
    if (!selected.ipv4) return;
    try {
      const r = await fetch(`https://ipapi.co/${selected.ipv4}/json/`);
      setIpInfo(await r.json());
    } catch { onToast('IP bilgisi alınamadı', false); }
  };

  return (
    <div style={{ display:'flex', flexDirection:'column', gap:12, maxWidth:500 }}>
      <div style={{ display:'flex', alignItems:'center', gap:12, paddingBottom:10, borderBottom:'1px solid rgba(255,255,255,0.07)' }}>
        <div style={{ width:44, height:44, borderRadius:'50%', background:selected.isBanned?'rgba(239,68,68,0.15)':'rgba(124,58,237,0.15)', border:'2px solid rgba(124,58,237,0.3)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:18, flexShrink:0 }}>
          {selected.isBanned ? '🚫' : selected.isAdmin ? '🔴' : '👤'}
        </div>
        <div style={{ flex:1, minWidth:0 }}>
          {nameEdit ? (
            <div style={{ display:'flex', gap:6 }}>
              <input autoFocus value={nameVal} onChange={e=>setNameVal(e.target.value)} onKeyDown={e=>e.key==='Enter'&&saveName()}
                style={{ flex:1, padding:'5px 8px', borderRadius:8, border:'1px solid rgba(124,58,237,0.4)', background:'rgba(0,0,0,0.4)', color:'#e2e8f0', fontSize:13, outline:'none' }} />
              <button onClick={saveName} disabled={actionBusy} style={{ padding:'5px 10px', borderRadius:8, border:'none', background:'#7c3aed', color:'#fff', fontSize:11, cursor:'pointer', fontWeight:700 }}>✓</button>
              <button onClick={()=>setNameEdit(false)} style={{ padding:'5px 8px', borderRadius:8, border:'1px solid rgba(255,255,255,0.1)', background:'transparent', color:'#475569', fontSize:11, cursor:'pointer' }}>✕</button>
            </div>
          ) : (
            <div style={{ display:'flex', alignItems:'center', gap:6 }}>
              <p style={{ fontSize:15, fontWeight:800, color:selected.isBanned?'#f87171':'#e2e8f0', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                {selected.displayName || `user#${selected.id.slice(-4)}`}
              </p>
              <button onClick={()=>setNameEdit(true)} style={{ background:'none', border:'none', fontSize:12, cursor:'pointer', opacity:0.5, flexShrink:0 }}>✏️</button>
            </div>
          )}
          <p style={{ fontSize:10, color:'#475569', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{selected.googleEmail||selected.id}</p>
        </div>
        <div style={{ display:'flex', gap:4, flexWrap:'wrap', justifyContent:'flex-end' }}>
          {selected.isAdmin   && <Badge color="#f97316">ADMIN</Badge>}
          {selected.isBanned  && <Badge color="#ef4444">BANLI</Badge>}
          {selected.ww?.verified && <Badge color="#4ade80">🐺 WW</Badge>}
        </div>
      </div>

      <SectionBox title="Kullanıcı Bilgileri">
        <InfoRow label="UID"           value={selected.id}                                               mono />
        <InfoRow label="Auth Türü"     value={selected.authType||'google'} />
        <InfoRow label="Email"         value={selected.googleEmail} />
        <InfoRow label="Google"        value={(selected.googleUid || selected.authType === 'google') ? 'Bağlı' : '—'} />
        {selected.convertedFromGuest && <InfoRow label="Not" value="Misafirden dönüştü" />}
        <InfoRow label="Altın"         value={`🪙 ${(selected.coins||0).toLocaleString()}`} />
        <InfoRow label="Arkadaş"       value={`${(selected.friends||[]).length} / ${selected.friendSlots||3}`} />
        <InfoRow label="Gardrob"       value={`${(selected.wardrobes||[]).length} / ${selected.wardrobeSlots||2}`} />
        <InfoRow label="Kayıt Tarihi"  value={formatDate(selected.createdAt)} />
        <InfoRow label="Son Giriş"     value={formatDate(selected.lastLoginAt)} />
        <InfoRow label="WW Nick"       value={selected.ww?.username} />
        <InfoRow label="WW Doğrulama"  value={selected.ww?.verified ? `✅ ${formatDate(selected.ww?.verifiedAt)}` : '—'} />
      </SectionBox>

      <SectionBox title="IP & Ağ Bilgisi" color="#60a5fa">
        <InfoRow label="IPv4" value={selected.ipv4} mono />
        <InfoRow label="IPv6" value={selected.ipv6} mono />
        {ipInfo ? (
          <>
            <InfoRow label="Ülke"         value={`${ipInfo.country_name} ${ipInfo.country}`} />
            <InfoRow label="Şehir / Bölge" value={`${ipInfo.city || '—'} / ${ipInfo.region || '—'}`} />
            <InfoRow label="ISP / Org"    value={ipInfo.org} />
            <InfoRow label="Zaman Dilimi" value={ipInfo.timezone} />
          </>
        ) : (
          <button onClick={lookupIP} disabled={!selected.ipv4}
            style={{ marginTop:8, padding:'7px 14px', borderRadius:8, border:'1px solid rgba(96,165,250,0.3)', background:'rgba(96,165,250,0.06)', color:'#60a5fa', fontSize:11, fontWeight:700, cursor:selected.ipv4?'pointer':'default', opacity:selected.ipv4?1:0.4 }}>
            🔍 IP Konum Sorgula
          </button>
        )}
      </SectionBox>

      <SectionBox title="Altın Yönetimi" color="#fbbf24">
        <div style={{ display:'flex', gap:8, marginBottom:8 }}>
          <input value={coinAmt} onChange={e=>setCoinAmt(e.target.value.replace(/\D/g,''))} placeholder="Miktar"
            style={{ width:90, padding:'8px 10px', borderRadius:9, border:'1px solid rgba(234,179,8,0.25)', background:'rgba(0,0,0,0.3)', color:'#fbbf24', fontSize:13, outline:'none', fontWeight:700 }} />
          <input value={coinMsg} onChange={e=>setCoinMsg(e.target.value)} placeholder="Bildirim mesajı"
            style={{ flex:1, padding:'8px 10px', borderRadius:9, border:'1px solid rgba(255,255,255,0.08)', background:'rgba(0,0,0,0.3)', color:'#e2e8f0', fontSize:12, outline:'none' }} />
        </div>
        <div style={{ display:'flex', gap:8 }}>
          <button onClick={sendCoins} disabled={actionBusy||!coinAmt} style={{ flex:1, padding:'8px 0', borderRadius:9, border:'none', background:'rgba(234,179,8,0.15)', color:'#fbbf24', fontSize:12, fontWeight:700, cursor:coinAmt?'pointer':'default', opacity:coinAmt?1:0.5 }}>
            {actionBusy?<Spinner size={13}/>:'+🪙 Gönder'}
          </button>
          <button onClick={takeCoins} disabled={actionBusy||!coinAmt} style={{ flex:1, padding:'8px 0', borderRadius:9, border:'none', background:'rgba(239,68,68,0.08)', color:'#f87171', fontSize:12, fontWeight:700, cursor:coinAmt?'pointer':'default', opacity:coinAmt?1:0.5 }}>
            {actionBusy?<Spinner size={13}/>:'-🪙 Al'}
          </button>
        </div>
      </SectionBox>

      <SectionBox title="Ban Yönetimi" color="#f87171">
        {selected.isBanned ? (
          <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
            <p style={{ fontSize:12, color:'#94a3b8' }}>Neden: <strong style={{color:'#f87171'}}>{selected.banReason||'Belirtilmedi'}</strong></p>
            <button onClick={unbanUser} disabled={actionBusy} style={{ padding:'8px 0', borderRadius:9, border:'none', background:'rgba(34,197,94,0.12)', color:'#4ade80', fontSize:12, fontWeight:700, cursor:'pointer' }}>
              {actionBusy?<Spinner size={13}/>:'✅ Banı Kaldır'}
            </button>
          </div>
        ) : confirmBan ? (
          <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
            <input value={banReason} onChange={e=>setBanReason(e.target.value)} placeholder="Ban nedeni"
              style={{ padding:'8px 10px', borderRadius:9, border:'1px solid rgba(239,68,68,0.3)', background:'rgba(0,0,0,0.3)', color:'#e2e8f0', fontSize:12, outline:'none' }} />
            <div style={{ display:'flex', gap:8 }}>
              <button onClick={()=>setConfirmBan(false)} style={{ flex:1, padding:'8px 0', borderRadius:9, border:'1px solid rgba(255,255,255,0.1)', background:'transparent', color:'#475569', fontSize:12, cursor:'pointer' }}>İptal</button>
              <button onClick={banUser} disabled={actionBusy} style={{ flex:1, padding:'8px 0', borderRadius:9, border:'none', background:'rgba(239,68,68,0.2)', color:'#f87171', fontSize:12, fontWeight:700, cursor:'pointer' }}>
                {actionBusy?<Spinner size={13}/>:'🚫 Onayla'}
              </button>
            </div>
          </div>
        ) : (
          <button onClick={()=>setConfirmBan(true)} style={{ width:'100%', padding:'8px 0', borderRadius:9, border:'none', background:'rgba(239,68,68,0.08)', color:'#f87171', fontSize:12, fontWeight:700, cursor:'pointer' }}>
            🚫 Banla
          </button>
        )}
      </SectionBox>

      <SectionBox title="🗺️ Bölge Yönetimi" color="#06b6d4">
        <p style={{ fontSize:11, color:'#475569', marginBottom:10 }}>Kullanıcının göreceği odalar bu bölgelere göre filtrelenir. Birden fazla seçilebilir.</p>
        <div style={{ display:'flex', gap:8 }}>
          {REGIONS.map(r => {
            const active = userRegions.includes(r);
            return (
              <button key={r} onClick={() => toggleRegion(r)} disabled={actionBusy}
                style={{ flex:1, padding:'10px 0', borderRadius:10, border:`1.5px solid ${active?'rgba(6,182,212,0.5)':'rgba(255,255,255,0.08)'}`, background:active?'rgba(6,182,212,0.15)':'rgba(255,255,255,0.03)', color:active?'#22d3ee':'#475569', fontSize:13, fontWeight:800, cursor:'pointer', transition:'all 0.15s' }}>
                B{r}
              </button>
            );
          })}
        </div>
        <p style={{ fontSize:10, color:'#334155', marginTop:8 }}>Aktif: <span style={{color:'#22d3ee', fontWeight:700}}>{userRegions.map(x=>'Bölge '+x).join(', ')}</span></p>
      </SectionBox>

      <SectionBox title="Yetkiler & Bağlantılar" color="#a78bfa">
        <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
          <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between' }}>
            <span style={{ fontSize:12, color:'#94a3b8' }}>Admin Yetkisi</span>
            <button onClick={toggleAdmin} disabled={actionBusy}
              style={{ padding:'5px 14px', borderRadius:9, border:`1px solid ${selected.isAdmin?'rgba(239,68,68,0.3)':'rgba(249,115,22,0.3)'}`, background:selected.isAdmin?'rgba(239,68,68,0.08)':'rgba(249,115,22,0.08)', color:selected.isAdmin?'#f87171':'#f97316', fontSize:11, fontWeight:700, cursor:'pointer' }}>
              {actionBusy?<Spinner size={12}/>:selected.isAdmin?'Yetkiyi Al':'Admin Yap'}
            </button>
          </div>
          {selected.ww?.verified && (
            <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between' }}>
              <span style={{ fontSize:12, color:'#94a3b8' }}>WW: <strong style={{color:'#4ade80'}}>{selected.ww.username}</strong></span>
              <button onClick={unlinkWW} disabled={actionBusy}
                style={{ padding:'5px 14px', borderRadius:9, border:'1px solid rgba(248,113,113,0.3)', background:'rgba(239,68,68,0.06)', color:'#f87171', fontSize:11, fontWeight:700, cursor:'pointer' }}>
                {actionBusy?<Spinner size={12}/>:'Bağlantıyı Kes'}
              </button>
            </div>
          )}
        </div>
      </SectionBox>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Kullanıcılar Sekmesi
// ─────────────────────────────────────────────────────────────
function UsersTab() {
  const [users,    setUsers]    = useState([]);
  const [loading,  setLoading]  = useState(false);
  const [search,   setSearch]   = useState('');
  const [lastDoc,  setLastDoc]  = useState(null);
  const [hasMore,  setHasMore]  = useState(true);
  const [selected, setSelected] = useState(null);
  const [toast,    setToast]    = useState(null);
  const [filter,   setFilter]   = useState('all');

  const showToast = (msg, ok=true) => { setToast({msg,ok}); setTimeout(()=>setToast(null),3000); };

  const fetchUsers = useCallback(async (reset=false, sv=search) => {
    setLoading(true);
    try {
      const s = sv.trim();
      const paged = !s && filter==='all';
      let cursor = reset ? null : lastDoc;
      let rows = [], last = null, size = 0;
      // Misafirler ayrıldığı için sayfa dolana kadar okumaya devam et
      do {
        let q;
        if (s) {
          q = query(collection(db,'users'), orderBy('displayName'), where('displayName','>=',s), where('displayName','<=',s+'\uf8ff'), limit(25));
        } else if (filter==='banned') {
          q = query(collection(db,'users'), where('isBanned','==',true), limit(100));
        } else if (filter==='admin') {
          q = query(collection(db,'users'), where('isAdmin','==',true), limit(25));
        } else {
          q = cursor
            ? query(collection(db,'users'), orderBy('createdAt','desc'), startAfter(cursor), limit(25))
            : query(collection(db,'users'), orderBy('createdAt','desc'), limit(25));
        }
        const snap = await getDocs(q);
        size = snap.docs.length;
        last = snap.docs[size-1] || last;
        cursor = last;
        rows = rows.concat(snap.docs.map(d => ({id:d.id,...d.data()})).filter(u => u.authType !== 'guest'));
      } while (paged && size===25 && rows.length<25);

      if (reset||!paged) setUsers(rows); else setUsers(p=>[...p,...rows]);
      setLastDoc(last);
      setHasMore(paged && size===25);
    } catch(e) { showToast('Yüklenemedi: '+e.message, false); }
    finally { setLoading(false); }
  }, [search, filter, lastDoc]);

  useEffect(() => { fetchUsers(true); }, [filter]);

  const refreshSelected = async () => {
    if (!selected) return;
    const snap = await getDoc(doc(db,'users',selected.id));
    if (snap.exists()) {
      const u = {id:snap.id,...snap.data()};
      setSelected(u);
      setUsers(p=>p.map(x=>x.id===u.id?u:x));
    }
  };

  const narrowUsers = useMedia('(max-width: 767px)');
  return (
    <div style={{ display:'flex', flex:1, width:'100%', height:'calc(100dvh - 90px)',flexDirection: narrowUsers ? 'column' : 'row', minHeight:0 }}>
      {toast && <Toast {...toast} />}
      <div style={{ width: narrowUsers ? '100%' : 265,height: narrowUsers ? '40%' : '100%', flexShrink:0, borderRight: narrowUsers ? 'none' : '1px solid rgba(255,255,255,0.07)',borderBottom: narrowUsers ? '1px solid rgba(255,255,255,0.07)' : 'none', display:'flex', flexDirection:'column', minHeight:0}}>
        <div style={{ padding:'10px 10px 6px', flexShrink:0 }}>
          <form onSubmit={e=>{e.preventDefault();setLastDoc(null);fetchUsers(true,search);}} style={{ display:'flex', gap:6, marginBottom:8 }}>
            <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="İsim ara…"
              style={{ flex:1, padding:'7px 10px', borderRadius:9, fontSize:12, border:'1px solid rgba(255,255,255,0.1)', background:'rgba(255,255,255,0.04)', color:'#e2e8f0', outline:'none' }} />
            <button type="submit" style={{ padding:'7px 12px', borderRadius:9, border:'none', background:'#7c3aed', color:'#fff', fontSize:12, cursor:'pointer' }}>🔍</button>
          </form>
          <div style={{ display:'flex', gap:4 }}>
            {[{id:'all',label:'Tümü'},{id:'banned',label:'🚫 Banlı'},{id:'admin',label:'🔴 Admin'}].map(f=>(
              <button key={f.id} onClick={()=>{setFilter(f.id);setSearch('');setLastDoc(null);}}
                style={{ flex:1, padding:'5px 2px', borderRadius:7, border:'none', fontSize:10, fontWeight:700, cursor:'pointer',
                  background:filter===f.id?'rgba(124,58,237,0.2)':'rgba(255,255,255,0.04)',
                  color:filter===f.id?'#a78bfa':'#475569' }}>
                {f.label}
              </button>
            ))}
          </div>
        </div>
        <div style={{ flex:1, overflowY:'auto' }}>
          {loading && users.length===0 && (
            <div style={{ display:'flex', alignItems:'center', justifyContent:'center', padding:20, gap:8, color:'#475569' }}>
              <Spinner /><span style={{fontSize:12}}>Yükleniyor…</span>
            </div>
          )}
          {users.map(u=>(
            <button key={u.id} onClick={()=>setSelected(u)}
              style={{ width:'100%', textAlign:'left', padding:'9px 12px', border:'none', borderBottom:'1px solid rgba(255,255,255,0.04)',
                background:selected?.id===u.id?'rgba(124,58,237,0.12)':'transparent', cursor:'pointer', display:'flex', alignItems:'center', gap:8 }}>
              <div style={{ width:30, height:30, borderRadius:'50%', background:u.isBanned?'rgba(239,68,68,0.15)':'rgba(124,58,237,0.15)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:12, flexShrink:0 }}>
                {u.isBanned?'🚫':u.isAdmin?'🔴':'👤'}
              </div>
              <div style={{ minWidth:0, flex:1 }}>
                <p style={{ fontSize:11, fontWeight:700, color:u.isBanned?'#f87171':'#e2e8f0', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                  {u.displayName||`user#${u.id.slice(-4)}`}
                </p>
                <div style={{ display:'flex', gap:4, alignItems:'center', marginTop:1 }}>
                  {u.ww?.verified && <span style={{fontSize:9,color:'#4ade80'}}>🐺</span>}
                  <p style={{ fontSize:10, color:'#334155', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', flex:1 }}>
                    {timeAgo(u.lastLoginAt)}
                  </p>
                </div>
              </div>
            </button>
          ))}
          {hasMore && (
            <button onClick={()=>fetchUsers(false)} disabled={loading}
              style={{ width:'100%', padding:10, fontSize:11, color:'#7c3aed', background:'none', border:'none', cursor:'pointer', fontWeight:700 }}>
              {loading?'…':'Daha fazla ↓'}
            </button>
          )}
        </div>
      </div>
      <div style={{ flex:1, overflowY:'auto', padding:16 }}>
        {!selected ? (
          <div style={{ display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', height:'100%', gap:12, color:'#334155' }}>
            <span style={{fontSize:36}}>👈</span><p style={{fontSize:13}}>Bir kullanıcı seç</p>
          </div>
        ) : (
          <UserDetail selected={selected} onRefresh={refreshSelected} onToast={showToast} />
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Odalar Sekmesi
// ─────────────────────────────────────────────────────────────
function tsToMs(ts) {
  if (!ts) return 0;
  return ts.toMillis ? ts.toMillis() : (typeof ts === 'number' ? ts : 0);
}

function roomToPlain(id, data) {
  const plain = { id, ...data };
  for (const k of Object.keys(plain)) {
    const v = plain[k];
    if (v && typeof v === 'object' && typeof v.toMillis === 'function') {
      plain[k] = new Date(v.toMillis()).toISOString();
    }
  }
  return plain;
}

function downloadJson(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function archiveAndDeleteRoom(roomId, roomData, messages) {
  const archiveData = {
    ...roomToPlain(roomId, roomData),
    messages: messages.map(m => {
      const plain = { ...m };
      for (const k of Object.keys(plain)) {
        const v = plain[k];
        if (v && typeof v === 'object' && typeof v.toMillis === 'function') {
          plain[k] = new Date(v.toMillis()).toISOString();
        }
      }
      return plain;
    }),
    archivedAt: new Date().toISOString(),
    archivedBy: 'admin',
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'old_rooms', roomId), archiveData);
  batch.delete(doc(db, 'rooms', roomId));
  await batch.commit();

  // Alt koleksiyon mesajlarını sil
  const msgSnap = await getDocs(collection(db, 'rooms', roomId, 'messages')).catch(() => ({ docs: [] }));
  if (msgSnap.docs && msgSnap.docs.length > 0) {
    let b2 = writeBatch(db);
    let count = 0;
    for (const d of msgSnap.docs) {
      b2.delete(d.ref);
      count++;
      if (count % 400 === 0) { await b2.commit(); b2 = writeBatch(db); count = 0; }
    }
    if (count > 0) await b2.commit();
  }

  return archiveData;
}

// Odayı tamamen sil (arşive de almadan — admin "Sil" dediğinde)
async function hardDeleteRoom(roomId) {
  // rooms koleksiyonundan sil
  await deleteDoc(doc(db, 'rooms', roomId)).catch(() => {});
  // old_rooms'dan da sil (geçmiş kaydı varsa)
  await deleteDoc(doc(db, 'old_rooms', roomId)).catch(() => {});
  // Alt koleksiyonları sil
  const [msgSnap, eqSnap, presSnap] = await Promise.all([
    getDocs(collection(db, 'rooms', roomId, 'messages')).catch(() => ({ docs: [] })),
    getDocs(collection(db, 'rooms', roomId, 'equipped')).catch(() => ({ docs: [] })),
    getDocs(collection(db, 'rooms', roomId, 'presence')).catch(() => ({ docs: [] })),
  ]);
  const allDocs = [...msgSnap.docs, ...eqSnap.docs, ...presSnap.docs];
  if (allDocs.length > 0) {
    let b = writeBatch(db);
    let count = 0;
    for (const d of allDocs) {
      b.delete(d.ref);
      count++;
      if (count % 400 === 0) { await b.commit(); b = writeBatch(db); count = 0; }
    }
    if (count > 0) await b.commit();
  }
}

function RoomsTab() {
  const [activeRooms,   setActiveRooms]   = useState([]);
  const [archivedRooms, setArchivedRooms] = useState([]);
  const [activeTab,     setActiveTab]     = useState('active');
  const [loading,       setLoading]       = useState(true);
  const [archLoading,   setArchLoading]   = useState(false);
  const [toast,         setToast]         = useState(null);
  const [deleting,      setDeleting]      = useState({});
  const [confirmDel,    setConfirmDel]    = useState(null);
  const [expandedId,    setExpandedId]    = useState(null);
  const [roomMessages,  setRoomMessages]  = useState({});
  const [selected,      setSelected]      = useState(new Set()); // toplu seçim
  const [bulkBusy,      setBulkBusy]      = useState(false);

  const showToast = (msg, ok=true) => { setToast({msg,ok}); setTimeout(()=>setToast(null),3500); };

  useEffect(() => {
    let unsub = null;
    let cancelled = false;
    const t = setTimeout(() => {
      if (cancelled) return;
      const q = query(collection(db, 'rooms'), orderBy('createdAt', 'desc'));
      unsub = onSnapshot(q, snap => {
        setActiveRooms(snap.docs.map(d => ({ id: d.id, ...d.data() })));
        setLoading(false);
      }, err => {
        console.error('rooms listener:', err);
        setLoading(false);
      });
    }, 0);
    return () => { cancelled = true; clearTimeout(t); if (unsub) unsub(); };
  }, []);

  const loadArchived = async () => {
    setArchLoading(true);
    try {
      const snap = await getDocs(query(collection(db, 'old_rooms'), orderBy('archivedAt', 'desc'), limit(50)));
      setArchivedRooms(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch (e) {
      showToast('Arşiv yüklenemedi: ' + e.message, false);
    }
    setArchLoading(false);
  };

  useEffect(() => {
    if (activeTab === 'archived') loadArchived();
  }, [activeTab]);

  const loadMessages = async (roomId) => {
    if (roomMessages[roomId]) return;
    try {
      const snap = await getDocs(query(collection(db, 'rooms', roomId, 'messages'), orderBy('createdAt', 'asc')));
      setRoomMessages(prev => ({ ...prev, [roomId]: snap.docs.map(d => ({ id: d.id, ...d.data() })) }));
    } catch {
      setRoomMessages(prev => ({ ...prev, [roomId]: [] }));
    }
  };

  const handleExpand = async (id) => {
    if (expandedId === id) { setExpandedId(null); return; }
    setExpandedId(id);
    await loadMessages(id);
  };

  const handleDownload = async (room) => {
    const msgs = roomMessages[room.id] || [];
    const data = { ...roomToPlain(room.id, room), messages: msgs };
    downloadJson(data, `oda_${room.id}_${Date.now()}.json`);
  };

  const handleDownloadArchived = (room) => {
    downloadJson(room, `arsiv_oda_${room.id}_${Date.now()}.json`);
  };

  const handleDelete = async (room) => {
    if (deleting[room.id]) return;
    setDeleting(prev => ({ ...prev, [room.id]: true }));
    try {
      // rooms'tan sil + old_rooms'a arşivle
      const msgs = roomMessages[room.id] || [];
      await archiveAndDeleteRoom(room.id, room, msgs);
      showToast(`Oda arşivlendi ve silindi ✓`);
      setConfirmDel(null); setExpandedId(null);
      setSelected(prev => { const n = new Set(prev); n.delete(room.id); return n; });
    } catch (e) {
      showToast('Silinemedi: ' + e.message, false);
    }
    setDeleting(prev => ({ ...prev, [room.id]: false }));
  };

  const handleDeleteArchived = async (room) => {
    if (deleting[room.id]) return;
    setDeleting(prev => ({ ...prev, [room.id]: true }));
    try {
      // old_rooms'tan kalıcı sil
      await deleteDoc(doc(db, 'old_rooms', room.id));
      setArchivedRooms(prev => prev.filter(r => r.id !== room.id));
      showToast('Arşiv kaydı kalıcı silindi ✓');
      setConfirmDel(null);
      setSelected(prev => { const n = new Set(prev); n.delete(room.id); return n; });
    } catch (e) {
      showToast('Silinemedi: ' + e.message, false);
    }
    setDeleting(prev => ({ ...prev, [room.id]: false }));
  };

  // Toplu silme
  const handleBulkDelete = async () => {
    if (!selected.size || bulkBusy) return;
    setBulkBusy(true);
    let ok = 0; let fail = 0;
    const ids = [...selected];
    for (const id of ids) {
      try {
        // rooms ve old_rooms'tan tamamen sil (hard delete)
        await hardDeleteRoom(id);
        ok++;
      } catch { fail++; }
    }
    setSelected(new Set());
    setBulkBusy(false);
    showToast(`${ok} oda silindi${fail ? `, ${fail} hata` : ''} ✓`, fail === 0);
  };

  const toggleSelect = (id) => {
    setSelected(prev => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  };

  const toggleSelectAll = () => {
    const visible = (activeTab === 'archived' ? archivedRooms : activeRooms.filter(r => activeTab === 'active' ? r.isActive : true)).map(r => r.id);
    if (visible.every(id => selected.has(id))) {
      setSelected(prev => { const n = new Set(prev); visible.forEach(id => n.delete(id)); return n; });
    } else {
      setSelected(prev => { const n = new Set(prev); visible.forEach(id => n.add(id)); return n; });
    }
  };

  const RoomCard = ({ room, archived = false }) => {
    const expanded = expandedId === room.id;
    const msgs = roomMessages[room.id] || [];
    const isActive = room.isActive;
    const del = deleting[room.id];
    const confirmingThis = confirmDel === room.id;
    const isSelected = selected.has(room.id);

    return (
      <div style={{ background: isSelected ? 'rgba(239,68,68,0.04)' : 'rgba(255,255,255,0.02)', border: `1px solid ${isSelected ? 'rgba(239,68,68,0.3)' : archived ? 'rgba(100,116,139,0.25)' : isActive ? 'rgba(74,222,128,0.2)' : 'rgba(255,255,255,0.07)'}`, borderRadius: 14, overflow: 'hidden', marginBottom: 8 }}>
        <div style={{ padding: '12px 14px', display: 'flex', alignItems: 'center', gap: 10 }}>
          {/* Seçim kutusu */}
          <div onClick={() => toggleSelect(room.id)}
            style={{ width:18, height:18, borderRadius:5, border:`2px solid ${isSelected?'#f87171':'rgba(255,255,255,0.15)'}`, background:isSelected?'rgba(239,68,68,0.2)':'transparent', cursor:'pointer', flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center', fontSize:10, color:'#f87171' }}>
            {isSelected ? '✓' : ''}
          </div>
          <div style={{ width: 36, height: 36, borderRadius: 10, background: archived ? 'rgba(100,116,139,0.12)' : isActive ? 'rgba(74,222,128,0.1)' : 'rgba(100,116,139,0.08)', border: `1px solid ${archived ? 'rgba(100,116,139,0.25)' : isActive ? 'rgba(74,222,128,0.25)' : 'rgba(100,116,139,0.15)'}`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16, flexShrink: 0 }}>
            {archived ? '📦' : isActive ? '🟢' : '⚫'}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 }}>
              <p style={{ fontSize: 12, fontWeight: 700, color: '#e2e8f0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {room.ownerName || `Oda #${room.id.slice(0, 6)}`}
              </p>
              {room.isPrivate && <span style={{ fontSize: 9, padding: '1px 6px', borderRadius: 20, background: 'rgba(100,116,139,0.15)', color: '#64748b' }}>🔒</span>}
              {archived && <span style={{ fontSize: 9, padding: '1px 6px', borderRadius: 20, background: 'rgba(100,116,139,0.12)', color: '#64748b' }}>ARŞİV</span>}
            </div>
            <p style={{ fontSize: 10, color: '#475569', fontFamily: 'monospace' }}>
              {room.id} · {archived ? (room.archivedAt ? new Date(room.archivedAt).toLocaleString('tr-TR') : '—') : formatDate(room.createdAt)}
            </p>
            {room.participantName && (
              <p style={{ fontSize: 10, color: '#64748b', marginTop: 1 }}>
                👥 {room.ownerName} ↔ {room.participantName}
              </p>
            )}
          </div>
          <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
            <button onClick={() => handleExpand(room.id)} style={{ padding: '5px 10px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(255,255,255,0.04)', color: '#64748b', fontSize: 11, cursor: 'pointer' }}>
              {expanded ? '▲' : '▼'} Detay
            </button>
            <button
              onClick={() => archived ? handleDownloadArchived(room) : handleDownload(room)}
              style={{ padding: '5px 10px', borderRadius: 8, border: '1px solid rgba(96,165,250,0.3)', background: 'rgba(96,165,250,0.06)', color: '#60a5fa', fontSize: 11, cursor: 'pointer' }}>
              ⬇ İndir
            </button>
            {confirmingThis ? (
              <>
                <button onClick={() => archived ? handleDeleteArchived(room) : handleDelete(room)} disabled={del}
                  style={{ padding: '5px 10px', borderRadius: 8, border: 'none', background: 'rgba(239,68,68,0.2)', color: '#f87171', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
                  {del ? <Spinner size={11} /> : '✓ Evet'}
                </button>
                <button onClick={() => setConfirmDel(null)} style={{ padding: '5px 8px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.08)', background: 'none', color: '#475569', fontSize: 11, cursor: 'pointer' }}>İptal</button>
              </>
            ) : (
              <button onClick={() => setConfirmDel(room.id)} style={{ padding: '5px 10px', borderRadius: 8, border: '1px solid rgba(239,68,68,0.25)', background: 'rgba(239,68,68,0.06)', color: '#f87171', fontSize: 11, cursor: 'pointer' }}>
                🗑 Sil
              </button>
            )}
          </div>
        </div>

        {expanded && (
          <div style={{ borderTop: '1px solid rgba(255,255,255,0.06)', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
              {[
                ['Oda ID',       room.id],
                ['Sahip UID',    room.ownerId],
                ['Katılımcı UID',room.participantId || '—'],
                ['Tür',          room.type || 'design'],
                ['Aktif',        room.isActive ? 'Evet' : 'Hayır'],
                ['Şifreli',      room.isPrivate ? 'Evet' : 'Hayır'],
                ['Oluşturulma',  archived ? (room.createdAt || '—') : formatDate(room.createdAt)],
                ['Son Aktivite', archived ? (room.lastActivity || '—') : formatDate(room.lastActivity)],
              ].map(([k, v]) => (
                <div key={k} style={{ background: 'rgba(0,0,0,0.2)', borderRadius: 8, padding: '6px 10px' }}>
                  <p style={{ fontSize: 9, color: '#334155', fontWeight: 700, textTransform: 'uppercase', marginBottom: 2 }}>{k}</p>
                  <p style={{ fontSize: 11, color: '#94a3b8', fontFamily: 'monospace', wordBreak: 'break-all' }}>{String(v)}</p>
                </div>
              ))}
            </div>

            {!archived && (
              <div>
                <p style={{ fontSize: 10, fontWeight: 700, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 6 }}>
                  Mesajlar ({msgs.length})
                </p>
                {msgs.length === 0 ? (
                  <p style={{ fontSize: 11, color: '#334155', textAlign: 'center', padding: '10px 0' }}>Mesaj yok</p>
                ) : (
                  <div style={{ maxHeight: 200, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {msgs.map((m, i) => (
                      <div key={m.id || i} style={{ background: 'rgba(0,0,0,0.3)', borderRadius: 8, padding: '5px 10px' }}>
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 1 }}>
                          <span style={{ fontSize: 10, fontWeight: 700, color: '#a78bfa' }}>{m.senderName || 'Kullanıcı'}</span>
                          <span style={{ fontSize: 9, color: '#334155' }}>{formatDate(m.createdAt)}</span>
                        </div>
                        <p style={{ fontSize: 11, color: '#94a3b8', wordBreak: 'break-word' }}>{m.text || m.content || JSON.stringify(m.data || '')}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {archived && room.messages && room.messages.length > 0 && (
              <div>
                <p style={{ fontSize: 10, fontWeight: 700, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 6 }}>
                  Arşivlenmiş Mesajlar ({room.messages.length})
                </p>
                <div style={{ maxHeight: 200, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {room.messages.map((m, i) => (
                    <div key={i} style={{ background: 'rgba(0,0,0,0.3)', borderRadius: 8, padding: '5px 10px' }}>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 1 }}>
                        <span style={{ fontSize: 10, fontWeight: 700, color: '#64748b' }}>{m.senderName || 'Kullanıcı'}</span>
                        <span style={{ fontSize: 9, color: '#334155' }}>{m.createdAt || '—'}</span>
                      </div>
                      <p style={{ fontSize: 11, color: '#64748b', wordBreak: 'break-word' }}>{m.text || m.content || ''}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const downloadAll = () => {
    const data = activeRooms.map(r => roomToPlain(r.id, r));
    downloadJson(data, `tum_odalar_${Date.now()}.json`);
  };

  const downloadAllArchived = () => {
    downloadJson(archivedRooms, `tum_arsiv_${Date.now()}.json`);
  };

  // Görünür oda listesi
  const visibleRooms = activeTab === 'archived' ? archivedRooms : activeRooms.filter(r => activeTab === 'active' ? r.isActive : true);
  const allVisibleSelected = visibleRooms.length > 0 && visibleRooms.every(r => selected.has(r.id));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      {toast && <Toast {...toast} />}
      <div style={{ padding: '10px 16px', borderBottom: '1px solid rgba(255,255,255,0.06)', display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 4 }}>
          {[
            { id: 'active',   label: `🟢 Aktif (${activeRooms.filter(r => r.isActive).length})` },
            { id: 'all',      label: `📋 Tümü (${activeRooms.length})` },
            { id: 'archived', label: '📦 Arşiv' },
          ].map(t => (
            <button key={t.id} onClick={() => { setActiveTab(t.id); setSelected(new Set()); }}
              style={{ padding: '6px 12px', borderRadius: 8, border: 'none', fontSize: 11, fontWeight: 700, cursor: 'pointer', background: activeTab === t.id ? 'rgba(124,58,237,0.2)' : 'rgba(255,255,255,0.04)', color: activeTab === t.id ? '#a78bfa' : '#475569' }}>
              {t.label}
            </button>
          ))}
        </div>
        {/* Tümünü seç */}
        <button onClick={toggleSelectAll}
          style={{ padding: '6px 10px', borderRadius: 8, border: `1px solid ${allVisibleSelected ? 'rgba(239,68,68,0.35)' : 'rgba(255,255,255,0.1)'}`, background: allVisibleSelected ? 'rgba(239,68,68,0.1)' : 'rgba(255,255,255,0.03)', color: allVisibleSelected ? '#f87171' : '#475569', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
          {allVisibleSelected ? '☑ Tümü Seçili' : '☐ Tümünü Seç'}
        </button>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 6, alignItems: 'center' }}>
          {/* Toplu silme */}
          {selected.size > 0 && (
            <button onClick={handleBulkDelete} disabled={bulkBusy}
              style={{ padding: '6px 14px', borderRadius: 8, border: '1px solid rgba(239,68,68,0.35)', background: 'rgba(239,68,68,0.12)', color: '#f87171', fontSize: 11, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
              {bulkBusy ? <Spinner size={11} /> : `🗑 ${selected.size} Odayı Sil`}
            </button>
          )}
          {activeTab !== 'archived' && (
            <button onClick={downloadAll} style={{ padding: '6px 12px', borderRadius: 8, border: '1px solid rgba(96,165,250,0.3)', background: 'rgba(96,165,250,0.06)', color: '#60a5fa', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
              ⬇ Tümünü İndir
            </button>
          )}
          {activeTab === 'archived' && archivedRooms.length > 0 && (
            <button onClick={downloadAllArchived} style={{ padding: '6px 12px', borderRadius: 8, border: '1px solid rgba(96,165,250,0.3)', background: 'rgba(96,165,250,0.06)', color: '#60a5fa', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
              ⬇ Arşivi İndir
            </button>
          )}
        </div>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: '12px 16px' }}>
        {activeTab !== 'archived' && (
          <>
            {loading && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 40, gap: 10, color: '#475569' }}>
                <Spinner /><span style={{ fontSize: 13 }}>Yükleniyor…</span>
              </div>
            )}
            {!loading && activeRooms.length === 0 && (
              <div style={{ textAlign: 'center', padding: 40 }}>
                <p style={{ fontSize: 32, marginBottom: 10 }}>🚪</p>
                <p style={{ fontSize: 13, color: '#475569' }}>Hiç oda yok</p>
              </div>
            )}
            {visibleRooms.map(room => (
                <RoomCard key={room.id} room={room} archived={false} />
              ))}
          </>
        )}

        {activeTab === 'archived' && (
          <>
            {archLoading && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 40, gap: 10, color: '#475569' }}>
                <Spinner /><span style={{ fontSize: 13 }}>Arşiv yükleniyor…</span>
              </div>
            )}
            {!archLoading && archivedRooms.length === 0 && (
              <div style={{ textAlign: 'center', padding: 40 }}>
                <p style={{ fontSize: 32, marginBottom: 10 }}>📦</p>
                <p style={{ fontSize: 13, color: '#475569' }}>Arşivde kayıt yok</p>
              </div>
            )}
            {archivedRooms.map(room => (
              <RoomCard key={room.id} room={room} archived={true} />
            ))}
          </>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Toplu Bildirim Sekmesi
// ─────────────────────────────────────────────────────────────
function BroadcastTab() {
  const [type,   setType]   = useState('admin_message');
  const [msg,    setMsg]    = useState('');
  const [coins,  setCoins]  = useState('');
  const [target, setTarget] = useState('all');
  const [uid,    setUid]    = useState('');
  const [busy,   setBusy]   = useState(false);
  const [toast,  setToast]  = useState(null);

  const showToast = (m,ok=true) => { setToast({msg:m,ok}); setTimeout(()=>setToast(null),3000); };

  const send = async () => {
    if (!msg.trim()) return showToast('Mesaj boş olamaz', false);
    setBusy(true);
    try {
      if (target === 'uid') {
        if (!uid.trim()) { showToast('UID gir', false); setBusy(false); return; }
        await addDoc(collection(db,'notifications'), {
          userId:uid.trim(), type, fromUserId:'admin', fromDisplayName:'Admin',
          data:{ message:msg, amount:coins?parseInt(coins):undefined }, read:false, createdAt:serverTimestamp(),
        });
        if (coins && parseInt(coins)>0) {
          const snap = await getDoc(doc(db,'users',uid.trim()));
          if (snap.exists()) await updateDoc(doc(db,'users',uid.trim()), { coins:(snap.data().coins||0)+parseInt(coins) });
        }
        showToast('Bildirim gönderildi ✓');
      } else {
        const usersSnap = await getDocs(collection(db,'users'));
        let count=0, batch=writeBatch(db);
        for (const d of usersSnap.docs) {
          batch.set(doc(collection(db,'notifications')), {
            userId:d.id, type, fromUserId:'admin', fromDisplayName:'Admin',
            data:{ message:msg, amount:coins?parseInt(coins):undefined }, read:false, createdAt:serverTimestamp(),
          });
          if (coins && parseInt(coins)>0) batch.update(doc(db,'users',d.id), { coins:increment(parseInt(coins)) });
          count++;
          if (count%450===0) { await batch.commit(); batch=writeBatch(db); }
        }
        await batch.commit();
        showToast(`${count} kullanıcıya gönderildi ✓`);
      }
      setMsg(''); setCoins('');
    } catch(e) { showToast(e.message, false); }
    finally { setBusy(false); }
  };

  return (
    <div style={{ maxWidth:520, padding:20, display:'flex', flexDirection:'column', gap:14 }}>
      {toast && <Toast {...toast} />}

      <SectionBox title="Bildirim Türü">
        <div style={{ display:'flex', gap:8 }}>
          {[{id:'admin_message',label:'📢 Duyuru'},{id:'coin_received',label:'🪙 Altın'}].map(t=>(
            <button key={t.id} onClick={()=>setType(t.id)}
              style={{ flex:1, padding:'9px 0', borderRadius:9, border:`1px solid ${type===t.id?'rgba(124,58,237,0.4)':'rgba(255,255,255,0.08)'}`, background:type===t.id?'rgba(124,58,237,0.12)':'transparent', color:type===t.id?'#a78bfa':'#475569', fontSize:12, fontWeight:700, cursor:'pointer' }}>
              {t.label}
            </button>
          ))}
        </div>
      </SectionBox>

      <SectionBox title="Hedef">
        <div style={{ display:'flex', gap:8, marginBottom:target==='uid'?10:0 }}>
          {[{id:'all',label:'👥 Herkese'},{id:'uid',label:'👤 Tek Kullanıcı'}].map(t=>(
            <button key={t.id} onClick={()=>setTarget(t.id)}
              style={{ flex:1, padding:'9px 0', borderRadius:9, border:`1px solid ${target===t.id?'rgba(124,58,237,0.4)':'rgba(255,255,255,0.08)'}`, background:target===t.id?'rgba(124,58,237,0.12)':'transparent', color:target===t.id?'#a78bfa':'#475569', fontSize:12, fontWeight:700, cursor:'pointer' }}>
              {t.label}
            </button>
          ))}
        </div>
        {target==='uid' && (
          <input value={uid} onChange={e=>setUid(e.target.value)} placeholder="Kullanıcı UID"
            style={{ width:'100%', padding:'9px 12px', borderRadius:9, border:'1px solid rgba(255,255,255,0.1)', background:'rgba(0,0,0,0.3)', color:'#e2e8f0', fontSize:12, outline:'none', boxSizing:'border-box', fontFamily:'monospace' }} />
        )}
      </SectionBox>

      <SectionBox title="Mesaj">
        <textarea value={msg} onChange={e=>setMsg(e.target.value)} rows={4} placeholder="Bildirim metni…"
          style={{ width:'100%', padding:'10px 12px', borderRadius:9, border:'1px solid rgba(255,255,255,0.1)', background:'rgba(0,0,0,0.3)', color:'#e2e8f0', fontSize:13, outline:'none', boxSizing:'border-box', resize:'vertical', fontFamily:'inherit' }} />
        {type==='coin_received' && (
          <input value={coins} onChange={e=>setCoins(e.target.value.replace(/\D/g,''))} placeholder="Altın miktarı (opsiyonel)"
            style={{ width:'100%', marginTop:8, padding:'9px 12px', borderRadius:9, border:'1px solid rgba(234,179,8,0.25)', background:'rgba(0,0,0,0.3)', color:'#fbbf24', fontSize:13, outline:'none', boxSizing:'border-box', fontWeight:700 }} />
        )}
      </SectionBox>

      <button onClick={send} disabled={busy||!msg.trim()}
        style={{ padding:'13px 0', borderRadius:12, border:'none', background:msg.trim()&&!busy?'linear-gradient(135deg,#7c3aed,#a855f7)':'rgba(255,255,255,0.06)', color:msg.trim()&&!busy?'#fff':'#334155', fontSize:14, fontWeight:700, cursor:msg.trim()&&!busy?'pointer':'default', display:'flex', alignItems:'center', justifyContent:'center', gap:8 }}>
        {busy?<><Spinner />Gönderiliyor…</>:target==='all'?'📢 Herkese Gönder':'📩 Gönder'}
      </button>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Ayarlar Sekmesi
// ─────────────────────────────────────────────────────────────
function SettingsTab() {
  const [cfg,  setCfg]  = useState(null);
  const [busy, setBusy] = useState(false);
  const [toast,setToast]= useState(null);

  const showToast = (msg,ok=true) => { setToast({msg,ok}); setTimeout(()=>setToast(null),3000); };

  useEffect(() => {
    getDoc(doc(db,'admin','config')).then(snap => {
      setCfg(snap.exists() ? snap.data() : { maintenanceMode:false, maintenanceMessage:'', registrationEnabled:true, googleAuthEnabled:true, wwAuthEnabled:true });
    });
  }, []);

  const save = async (patch) => {
    setBusy(true);
    try {
      const next = {...cfg,...patch};
      await setDoc(doc(db,'admin','config'), patch, {merge:true});
      setCfg(next); showToast('Kaydedildi ✓');
    } catch(e) { showToast(e.message,false); }
    finally { setBusy(false); }
  };

  if (!cfg) return <div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:200, gap:10, color:'#475569' }}><Spinner /><span style={{fontSize:13}}>Yükleniyor…</span></div>;

  const Toggle = ({label, desc, value, onChange, danger}) => (
    <div style={{ display:'flex', alignItems:'center', padding:'13px 0', borderBottom:'1px solid rgba(255,255,255,0.05)' }}>
      <div style={{ flex:1 }}>
        <p style={{ fontSize:13, fontWeight:700, color:danger&&value?'#f87171':'#e2e8f0' }}>{label}</p>
        {desc && <p style={{ fontSize:11, color:'#475569', marginTop:2 }}>{desc}</p>}
      </div>
      <div onClick={()=>!busy&&onChange(!value)}
        style={{ width:44, height:24, borderRadius:12, flexShrink:0, background:value?(danger?'#ef4444':'#7c3aed'):'rgba(255,255,255,0.1)', position:'relative', cursor:busy?'default':'pointer', transition:'background 0.2s' }}>
        <div style={{ position:'absolute', top:4, borderRadius:'50%', width:16, height:16, background:'#fff', transition:'left 0.2s', left:value?24:4 }} />
      </div>
    </div>
  );

  return (
    <div style={{ maxWidth:520, padding:20, display:'flex', flexDirection:'column', gap:14 }}>
      {toast && <Toast {...toast} />}

      <SectionBox title="Bakım Modu" color="#f87171">
        <Toggle label="Bakım Modu" desc="Açıkken adminler hariç herkes bakım ekranı görür" value={cfg.maintenanceMode} onChange={v=>save({maintenanceMode:v})} danger />
        <div style={{ marginTop:10, display:'flex', gap:8 }}>
          <input value={cfg.maintenanceMessage||''} onChange={e=>setCfg(p=>({...p,maintenanceMessage:e.target.value}))} placeholder="Bakım mesajı…"
            style={{ flex:1, padding:'9px 12px', borderRadius:9, fontSize:12, border:'1px solid rgba(255,255,255,0.1)', background:'rgba(0,0,0,0.3)', color:'#e2e8f0', outline:'none' }} />
          <button onClick={()=>save({maintenanceMessage:cfg.maintenanceMessage})} disabled={busy}
            style={{ padding:'9px 16px', borderRadius:9, border:'none', background:'#7c3aed', color:'#fff', fontSize:12, fontWeight:700, cursor:'pointer' }}>Kaydet</button>
        </div>
      </SectionBox>

      <SectionBox title="Kayıt & Giriş" color="#60a5fa">
        <Toggle label="Yeni Kayıtlar" desc="Kapalıyken yeni hesap oluşturulamaz" value={cfg.registrationEnabled!==false} onChange={v=>save({registrationEnabled:v})} />
        <Toggle label="Google ile Giriş" value={cfg.googleAuthEnabled!==false} onChange={v=>save({googleAuthEnabled:v})} />
        <Toggle label="Wolvesville ile Giriş" value={cfg.wwAuthEnabled!==false} onChange={v=>save({wwAuthEnabled:v})} />
        <Toggle label="Misafir Girişi" desc="Sadece isimle giriş; misafirler Bölge 2'ye atanır" value={cfg.guestAuthEnabled!==false} onChange={v=>save({guestAuthEnabled:v})} />
        <button style={{ marginTop: 8, padding: '8px 12px', borderRadius: 8, border: '1px solid #ef4444', background: 'transparent', color: '#f87171', cursor: 'pointer' }} onClick={async () => {
          try {
            const { docs } = await withPrivate(await getDocs(query(collection(db, 'users'), where('authType', '==', 'guest'))));
            if (!docs.length || !window.confirm(`${docs.length} misafir hesabı silinsin mi?`)) return;
            for (let i = 0; i < docs.length; i += 400) {
              const batch = writeBatch(db);
              docs.slice(i, i + 400).forEach(d => batch.delete(d.ref));
              await batch.commit();
            }
            window.alert(`${docs.length} misafir silindi`);
          } catch (e) { window.alert(e.message); }
        }}>Tüm misafir hesapları sil</button>
      </SectionBox>

      <SectionBox title="Cache Yönetimi" color="#a78bfa">
        <p style={{ fontSize:12, color:'#64748b', marginBottom:6 }}>
          Mevcut versiyon: <code style={{color:'#a78bfa', fontSize:11}}>{cfg.itemsVersion||'Yok'}</code>
        </p>
        <p style={{ fontSize:11, color:'#475569', marginBottom:10, lineHeight:1.6 }}>Item ve set dosyalarını buradan yükle. API anahtarı gerekmez.</p>
        <label style={{ display: 'block', margin: '8px 0', color: '#a78bfa', fontSize: 13 }}>
          Item JSON yükle{' '}
          <input type="file" accept=".json,application/json" onChange={async (e) => {
            const input = e.target;
            const file = input.files[0];
            if (!file) return;
            try {
              const r = await publishCatalog(file);
              window.alert(`${r.count} item yayınlandı (${Math.round(r.size / 1024)} KB)\nSürüm: ${r.version}`);
            } catch (err) { window.alert(err.message); }
            input.value = '';
          }} />
        </label>
        <label style={{ display: 'block', margin: '8px 0', color: '#a78bfa', fontSize: 13 }}>
          Renk JSON yükle (tools/renk_cikar.py){' '}
          <input type="file" accept=".json,application/json" onChange={async (e) => {
            const input = e.target;
            const file = input.files[0];
            if (!file) return;
            try { window.alert(`${await publishColors(file)} item rengi yayınlandı`); }
            catch (err) { window.alert(err.message); }
            input.value = '';
          }} />
        </label>
        <label style={{ display: 'block', margin: '8px 0', color: '#a78bfa', fontSize: 13 }}>
          Set JSON yükle{' '}
          <input type="file" accept=".json,.txt,application/json" onChange={async (e) => {
            const input = e.target;
            const file = input.files[0];
            if (!file) return;
            try { window.alert(`${await publishSets(file)} set yayınlandı`); }
            catch (err) { window.alert(err.message); }
            input.value = '';
          }} />
        </label>
        <button onClick={async () => { try { window.alert(`${await movePrivate()} kayıt taşındı`); } catch (e) { window.alert(e.message); } }}
          style={{ padding:'9px 18px', borderRadius:9, border:'none', background:'rgba(124,58,237,0.15)', color:'#a78bfa', fontSize:12, fontWeight:700, cursor:'pointer', marginRight:8 }}>
          🔒 Gizli bilgileri taşı
        </button>
        <button onClick={()=>save({itemsVersion:`v${Date.now()}`})} disabled={busy}
          style={{ padding:'9px 18px', borderRadius:9, border:'none', background:'rgba(124,58,237,0.15)', color:'#a78bfa', fontSize:12, fontWeight:700, cursor:'pointer' }}>
          {busy?<Spinner size={13}/>:'🔄 Cache Versiyonunu Güncelle'}
        </button>
      </SectionBox>

      <SectionBox title="Sistem Durumu" color="#4ade80">
        <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
          {[
            {label:'Bakım',    active:cfg.maintenanceMode,           danger:true },
            {label:'Kayıt',    active:cfg.registrationEnabled!==false,danger:false},
            {label:'Google',   active:cfg.googleAuthEnabled!==false,  danger:false},
            {label:'WW Giriş', active:cfg.wwAuthEnabled!==false,      danger:false},
            {label:'Misafir',  active:cfg.guestAuthEnabled!==false,   danger:false},
          ].map(s=>(
            <div key={s.label} style={{ display:'flex', alignItems:'center', gap:6, padding:'6px 12px', borderRadius:20, background:'rgba(255,255,255,0.04)', border:'1px solid rgba(255,255,255,0.07)' }}>
              <div style={{ width:7, height:7, borderRadius:'50%', background:s.danger?(s.active?'#f87171':'#4ade80'):(s.active?'#4ade80':'#f87171') }} />
              <span style={{ fontSize:11, color:'#94a3b8' }}>{s.label}</span>
            </div>
          ))}
        </div>
      </SectionBox>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Misafirler Sekmesi
// ─────────────────────────────────────────────────────────────
const deviceLine = (d) => d ? [d.type, d.model, d.os, d.browser].filter(Boolean).join(' · ') : '—';

function GuestsTab() {
  const [guests,   setGuests]   = useState([]);
  const [loading,  setLoading]  = useState(true);
  const [search,   setSearch]   = useState('');
  const [selected, setSelected] = useState(null);
  const [toast,    setToast]    = useState(null);

  const showToast = (msg, ok=true) => { setToast({msg,ok}); setTimeout(()=>setToast(null),3000); };

  useEffect(() => onSnapshot(
    query(collection(db,'users'), where('authType','==','guest')),
    async raw => {
      const snap = await withPrivate(raw);
      const rows = snap.docs.map(d => ({ id:d.id, ...d.data() }));
      rows.sort((a,b) => tsToMs(b.lastLoginAt) - tsToMs(a.lastLoginAt));
      setGuests(rows); setLoading(false);
    },
    e => { showToast('Yüklenemedi: '+e.message, false); setLoading(false); },
  ), []);

  // Canlı listeden oku: yapılan değişiklikler hemen görünsün
  const current = guests.find(g => g.id === selected) || null;
  const s = search.trim().toLocaleLowerCase('tr');
  const shown = !s ? guests : guests.filter(g =>
    [g.displayName, ...(g.guestNames||[]), g.ipv4, g.ipv6, deviceLine(g.device)]
      .some(v => v && v.toLocaleLowerCase('tr').includes(s)));
  const narrow = useMedia('(max-width: 767px)');

  return (
    <div style={{ display:'flex', height:'100%', width:'100%', minHeight:0, flexDirection: narrow ? 'column' : 'row' }}>
      {toast && <Toast {...toast} />}
      <div style={{ width: narrow ? '100%' : 300, height: narrow ? '40%' : '100%', flexShrink:0, display:'flex', flexDirection:'column', minHeight:0, borderRight:'1px solid rgba(255,255,255,0.07)', borderBottom:'1px solid rgba(255,255,255,0.07)' }}>
        <div style={{ padding:10 }}>
          <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="İsim, IP veya cihaz ara…"
            style={{ width:'100%', boxSizing:'border-box', padding:'7px 10px', borderRadius:9, fontSize:12, border:'1px solid rgba(255,255,255,0.1)', background:'rgba(255,255,255,0.04)', color:'#e2e8f0', outline:'none' }} />
          <p style={{ fontSize:10, color:'#64748b', margin:'6px 2px 0' }}>{guests.length} misafir</p>
        </div>
        <div style={{ flex:1, overflowY:'auto' }}>
          {loading && <div style={{ display:'flex', justifyContent:'center', padding:20 }}><Spinner /></div>}
          {!loading && shown.length===0 && <p style={{ fontSize:12, color:'#475569', textAlign:'center', padding:20 }}>Misafir yok.</p>}
          {shown.map(g => (
            <button key={g.id} onClick={()=>setSelected(g.id)}
              style={{ width:'100%', textAlign:'left', padding:'9px 12px', border:'none', borderBottom:'1px solid rgba(255,255,255,0.04)', background:selected===g.id?'rgba(124,58,237,0.12)':'transparent', cursor:'pointer' }}>
              <p style={{ fontSize:12, fontWeight:700, margin:0, color:g.isBanned?'#f87171':'#e2e8f0' }}>{g.isBanned?'🚫':'👋'} {g.displayName}</p>
              <p style={{ fontSize:10, color:'#64748b', margin:'2px 0 0' }}>{deviceLine(g.device)}</p>
              <p style={{ fontSize:10, color:'#475569', margin:'2px 0 0', fontFamily:'monospace', wordBreak:'break-all' }}>{g.ipv4||g.ipv6||'IP yok'} · {timeAgo(g.lastLoginAt)}</p>
            </button>
          ))}
        </div>
      </div>
      <div style={{ flex:1, overflowY:'auto', padding:16, minHeight:0 }}>
        {!current ? (
          <p style={{ fontSize:13, color:'#334155', textAlign:'center', marginTop:40 }}>Bir misafir seç</p>
        ) : (
          <div style={{ display:'flex', flexDirection:'column', gap:12, maxWidth:500 }}>
            <SectionBox title="Misafir Bilgileri" color="#facc15">
              <InfoRow label="Şu anki isim"     value={current.displayName} />
              <InfoRow label="Girdiği isimler"  value={(current.guestNames||[]).join(', ')} />
              <InfoRow label="Giriş sayısı"     value={current.guestLoginCount} />
              <InfoRow label="Cihaz"            value={deviceLine(current.device)} />
              <InfoRow label="Ekran"            value={current.device?.screen} />
              <InfoRow label="Dil"              value={current.device?.language} />
              <InfoRow label="Saat dilimi"      value={current.device?.timezone} />
              <InfoRow label="IP geçmişi"       value={(current.ipHistory||[]).join(', ')} mono />
              <InfoRow label="User-Agent"       value={current.device?.userAgent} mono />
            </SectionBox>
            <UserDetail selected={current} onRefresh={()=>{}} onToast={showToast} />
          </div>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// WW API Sekmesi
// ─────────────────────────────────────────────────────────────
function WwApiTab() {
  const [apiKey,  setApiKey]  = useState('');
  const [base,    setBase]    = useState('');
  const [saved,   setSaved]   = useState(null);
  const [show,    setShow]    = useState(false);
  const [busy,    setBusy]    = useState('');
  const [result,  setResult]  = useState(null);

  useEffect(() => {
    getDoc(doc(db,'admin','config')).then(snap => {
      const c = snap.data() || {};
      setSaved(c); setApiKey(c.wwApiKey||''); setBase(c.wwApiBaseUrl||'');
    }).catch(e => { setSaved({}); setResult({ ok:false, msg:'Ayar okunamadı: '+e.message }); });
  }, []);

  const values = () => ({ key: cleanApiKey(apiKey), base: cleanBaseUrl(base) || DEFAULT_WW_API_BASE });
  const validBase = !cleanBaseUrl(base) || /^https:\/\/[^\s/]+/.test(cleanBaseUrl(base));

  const test = async () => {
    setBusy('test'); setResult(null);
    try {
      const r = await wwFetch('/items/bodyPaints', {}, values());
      if (!r.ok) throw new Error(r.status===401||r.status===403 ? `Anahtar reddedildi (${r.status})` : `API hatası (${r.status})`);
      const data = await r.json();
      if (!Array.isArray(data)) throw new Error('Beklenmeyen yanıt');
      setResult({ ok:true, msg:`Çalışıyor ✓ (${data.length} body paint alındı)` });
    } catch (e) { setResult({ ok:false, msg:e.message }); }
    setBusy('');
  };

  const write = async (wwApiKey, wwApiBaseUrl, msg) => {
    setBusy('save'); setResult(null);
    try {
      const patch = { wwApiKey, wwApiBaseUrl, wwApiUpdatedAt: serverTimestamp() };
      await setDoc(doc(db,'admin','config'), patch, { merge:true });
      setSaved(p => ({ ...p, wwApiKey, wwApiBaseUrl, wwApiUpdatedAt: Date.now() }));
      setApiKey(wwApiKey); setBase(wwApiBaseUrl);
      setResult({ ok:true, msg });
    } catch (e) { setResult({ ok:false, msg:e.message }); }
    setBusy('');
  };

  if (!saved) return <div style={{ display:'flex', justifyContent:'center', padding:40 }}><Spinner /></div>;

  const field = { width:'100%', boxSizing:'border-box', padding:'10px 12px', borderRadius:9, fontSize:12, fontFamily:'monospace', border:'1px solid rgba(255,255,255,0.1)', background:'rgba(0,0,0,0.3)', color:'#e2e8f0', outline:'none' };
  const button = { flex:1, padding:'9px 0', borderRadius:9, border:'none', fontSize:12, fontWeight:700, cursor:'pointer' };

  return (
    <div style={{ maxWidth:520, padding:20, display:'flex', flexDirection:'column', gap:14 }}>
      <SectionBox title="Wolvesville API" color="#34d399">
        <p style={{ fontSize:12, color:'#64748b', margin:'0 0 12px' }}>
          Kullanılan: <strong style={{ color:'#e2e8f0' }}>{saved.wwApiKey ? 'Kayıtlı anahtar' : 'Anahtar yok'}</strong>
          {saved.wwApiUpdatedAt && <> · güncellendi {formatDate(saved.wwApiUpdatedAt)}</>}
        </p>
        <p style={{ fontSize:11, color:'#94a3b8', margin:'0 0 5px' }}>API anahtarı (boşsa WW özellikleri kapalı)</p>
        <div style={{ display:'flex', gap:6, marginBottom:12 }}>
          <input type={show?'text':'password'} value={apiKey} onChange={e=>{setApiKey(e.target.value);setResult(null);}} placeholder="Yeni bot anahtarı" autoComplete="off" spellCheck={false} style={field} />
          <button onClick={()=>setShow(s=>!s)} style={{ ...button, flex:'0 0 44px', background:'rgba(255,255,255,0.06)' }}>{show?'🙈':'👁'}</button>
        </div>
        <p style={{ fontSize:11, color:'#94a3b8', margin:'0 0 5px' }}>API adresi (boş = {DEFAULT_WW_API_BASE})</p>
        <input value={base} onChange={e=>{setBase(e.target.value);setResult(null);}} placeholder={DEFAULT_WW_API_BASE} spellCheck={false} style={field} />
        {!validBase && <p style={{ fontSize:11, color:'#f87171', margin:'6px 0 0' }}>Adres https:// ile başlamalı.</p>}
        <div style={{ display:'flex', gap:8, marginTop:12 }}>
          <button onClick={test} disabled={!!busy||!validBase} style={{ ...button, background:'rgba(96,165,250,0.12)', color:'#60a5fa' }}>{busy==='test'?<Spinner size={13}/>:'🧪 Test Et'}</button>
          <button onClick={()=>write(cleanApiKey(apiKey), cleanBaseUrl(base), 'Kaydedildi ✓ Açık olan tüm cihazlar yeni ayarı kullanıyor.')} disabled={!!busy||!validBase} style={{ ...button, background:'#7c3aed', color:'#fff' }}>{busy==='save'?<Spinner size={13}/>:'Kaydet'}</button>
        </div>
        <button onClick={()=>window.confirm('Kayıtlı API anahtarı silinsin mi?') && write('', '', 'Anahtar silindi ✓')} disabled={!!busy}
          style={{ marginTop:8, background:'none', border:'none', color:'#64748b', fontSize:11, cursor:'pointer', padding:0 }}>🗑 Anahtarı sil</button>
        {result && <p style={{ fontSize:12, margin:'10px 0 0', color:result.ok?'#4ade80':'#f87171' }}>{result.msg}</p>}
      </SectionBox>
      <p style={{ fontSize:11, color:'#475569', lineHeight:1.6 }}>
        API çağrıları kullanıcının tarayıcısından yapıldığı için anahtar gizli değildir; sızarsa buradan yenisiyle değiştir.
      </p>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Ana Admin Bileşeni
// ─────────────────────────────────────────────────────────────
const TABS = [
  {id:'stats',     label:'📊 İstatistik'},
  {id:'users',     label:'👥 Kullanıcılar'},
  {id:'guests',    label:'👋 Misafirler'},
  {id:'rooms',     label:'🚪 Odalar'},
  {id:'broadcast', label:'📢 Bildirim'},
  {id:'wwapi',     label:'🔌 WW API'},
  {id:'settings',  label:'⚙️ Ayarlar'},
];

const PRIVATE = ['ipv4', 'ipv6', 'ipHistory', 'device'];

async function withPrivate(snap) {
  const priv = {};
  try { (await getDocs(collection(db, 'userPrivate'))).forEach((d) => { priv[d.id] = d.data(); }); } catch { /* yetki yoksa boş */ }
  const docs = snap.docs.map((d) => ({ id: d.id, ref: d.ref, data: () => ({ ...d.data(), ...priv[d.id] }) }));
  return { docs, size: docs.length, empty: !docs.length, forEach: (fn) => docs.forEach(fn) };
}

// Eski kayıtlardaki IP/cihaz bilgisini userPrivate'a taşır
async function movePrivate() {
  const old = (await getDocs(collection(db, 'users'))).docs.filter((d) => PRIVATE.some((k) => k in d.data()));
  for (let i = 0; i < old.length; i += 200) {
    const batch = writeBatch(db);
    old.slice(i, i + 200).forEach((d) => {
      const data = d.data();
      batch.set(doc(db, 'userPrivate', d.id), Object.fromEntries(PRIVATE.filter((k) => k in data).map((k) => [k, data[k]])), { merge: true });
      batch.update(d.ref, Object.fromEntries(PRIVATE.map((k) => [k, deleteField()])));
    });
    await batch.commit();
  }
  return old.length;
}

export default function Admin() {
  const { userDoc, setView, VIEWS } = useAuth();
  const [tab, setTab] = useState('stats');

  if (!userDoc?.isAdmin) {
    return (
      <div style={{ minHeight:'100dvh', background:'#030712', display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:14 }}>
        <span style={{fontSize:48}}>🚫</span>
        <p style={{ fontSize:14, color:'#f87171' }}>Bu sayfaya erişim yetkiniz yok.</p>
        <button onClick={()=>setView(VIEWS.HOME)} style={{ padding:'8px 22px', borderRadius:12, border:'none', background:'#7c3aed', color:'#fff', fontSize:13, cursor:'pointer', fontWeight:700 }}>Ana Sayfaya Dön</button>
      </div>
    );
  }

  return (
    <div style={{ minHeight:'100dvh', background:'#030712', display:'flex', flexDirection:'column' }}>
      <div style={{ borderBottom:'1px solid rgba(255,255,255,0.07)', flexShrink:0 }}>
        <div style={{ display:'flex', alignItems:'center', gap:10, padding:'14px 18px 0' }}>
          <span style={{fontSize:18}}>🔴</span>
          <p style={{ fontSize:17, fontWeight:800, color:'#e2e8f0' }}>Admin Paneli</p>
          <button onClick={()=>setView(VIEWS.HOME)}
            style={{ marginLeft:'auto', padding:'5px 12px', borderRadius:8, border:'1px solid rgba(255,255,255,0.08)', background:'transparent', color:'#475569', fontSize:11, cursor:'pointer', fontWeight:700 }}>
            ← Çıkış
          </button>
        </div>
        <div style={{ display:'flex', overflowX:'auto', padding:'0 10px' }}>
          {TABS.map(t=>(
            <button key={t.id} onClick={()=>setTab(t.id)}
              style={{ padding:'10px 14px', fontSize:12, fontWeight:700, border:'none', background:'none', cursor:'pointer', whiteSpace:'nowrap',
                color:tab===t.id?'#a78bfa':'#334155', borderBottom:tab===t.id?'2px solid #7c3aed':'2px solid transparent', transition:'color 0.12s' }}>
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <div style={{ flex:1, minHeight:0, overflow:'hidden', display:'flex', flexDirection:'column' }}>
        {tab==='stats'     && <div style={{flex:1,overflowY:'auto'}}><StatsTab /></div>}
        {tab==='users'     && <div style={{flex:1,display:'flex',minHeight:0,overflow:'hidden'}}><UsersTab /></div>}
        {tab==='rooms'     && <div style={{flex:1,display:'flex',flexDirection:'column',minHeight:0,overflow:'hidden'}}><RoomsTab /></div>}
        {tab==='guests'    && <div style={{flex:1,display:'flex',minHeight:0,height:'calc(100dvh - 90px)',overflow:'hidden'}}><GuestsTab /></div>}
        {tab==='wwapi'     && <div style={{flex:1,overflowY:'auto'}}><WwApiTab /></div>}
        {tab==='broadcast' && <div style={{flex:1,overflowY:'auto'}}><BroadcastTab /></div>}
        {tab==='settings'  && <div style={{flex:1,overflowY:'auto'}}><SettingsTab /></div>}
      </div>
    </div>
  );
}