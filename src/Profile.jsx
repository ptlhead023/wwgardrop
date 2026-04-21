import { useState, useEffect } from 'react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import { useAuth } from './App';
import AvatarRender from './AvatarRender';
import { loadItems } from './ItemCache';
import { buildSlugMap } from './utils';
import Friends from './Friends';

function Spinner() {
  return (
    <>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
      <div style={{ width:16, height:16, borderRadius:'50%', border:'2px solid rgba(255,255,255,0.15)', borderTopColor:'#a78bfa', animation:'spin 0.7s linear infinite', display:'inline-block' }} />
    </>
  );
}

function Row({ label, children }) {
  return (
    <div style={{ display:'flex', alignItems:'center', padding:'13px 0', borderBottom:'1px solid rgba(255,255,255,0.05)' }}>
      <span style={{ flex:1, fontSize:13, color:'#94a3b8' }}>{label}</span>
      <div style={{ display:'flex', alignItems:'center', gap:8 }}>{children}</div>
    </div>
  );
}

function Section({ title, children }) {
  return (
    <div style={{ background:'rgba(255,255,255,0.02)', border:'1px solid rgba(255,255,255,0.06)', borderRadius:18, padding:'4px 16px 4px', marginBottom:12 }}>
      {title && <p style={{ fontSize:10, fontWeight:700, color:'#334155', textTransform:'uppercase', letterSpacing:'0.1em', padding:'14px 0 4px' }}>{title}</p>}
      {children}
    </div>
  );
}

export default function Profile() {
  const { user, userDoc, logout, refreshUserDoc, setView, VIEWS, itemsVersion, equippedItems: ctxEquipped } = useAuth();

  const [liveDoc,  setLiveDoc]  = useState(userDoc);
  const [slugMap,  setSlugMap]  = useState({});
  const [nameEdit, setNameEdit] = useState(false);
  const [nameVal,  setNameVal]  = useState('');
  const [nameBusy, setNameBusy] = useState(false);
  const [nameErr,  setNameErr]  = useState('');

  useEffect(() => {
    if (!user) return;
    let unsubscribe = null; let cancelled = false;
    const timer = setTimeout(() => {
      if (cancelled) return;
      unsubscribe = onSnapshot(doc(db, 'users', user.uid), (snap) => {
        if (snap.exists()) setLiveDoc({ id: user.uid, ...snap.data() });
      }, () => {});
    }, 0);
    return () => { cancelled = true; clearTimeout(timer); if (unsubscribe) unsubscribe(); };
  }, [user]);

  useEffect(() => {
    loadItems(() => {}, itemsVersion)
      .then(({ avatarItems }) => setSlugMap(buildSlugMap(avatarItems)))
      .catch(() => {});
  }, [itemsVersion]);

  if (!user) {
    return (
      <div style={{ minHeight:'100dvh', background:'#030712', display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:16, padding:24 }}>
        <span style={{ fontSize:48 }}>👤</span>
        <p style={{ fontSize:14, color:'#64748b' }}>Profil görüntülemek için giriş yapın.</p>
        <button onClick={() => setView(VIEWS.LOGIN)} style={{ padding:'11px 28px', borderRadius:12, border:'none', background:'linear-gradient(135deg,#7c3aed,#a855f7)', color:'#fff', fontSize:13, fontWeight:700, cursor:'pointer' }}>Giriş Yap</button>
      </div>
    );
  }

  const d              = liveDoc || userDoc;
  const coins          = d?.coins ?? 0;
  const isAdmin        = d?.isAdmin === true;
  const wwLinked       = d?.ww?.verified === true;
  const isAnon         = d?.isAnonymous === true;
  const wardrobes      = d?.wardrobes || [];
  const wardrobeHidden = d?.wardrobeHidden === true;
  const bubblesOn      = d?.showMessageBubbles !== false;
  const activeWardrobe = wardrobes[0] || null;

  // Tabut (gravestoneId) avatar görünümünde gizlenir.
  // equippedItems'tan gravestoneId çıkarılmış versiyon sadece avatar render için kullanılır.
  const rawEquipped      = ctxEquipped || d?.equippedItems || {};
  const equippedForAvatar = { ...rawEquipped, gravestoneId: null }; // Avatar'da tabut gösterilmez
  const displayEquipped   = activeWardrobe
    ? { ...activeWardrobe.equippedItems, gravestoneId: null }
    : equippedForAvatar;

  const saveName = async () => {
    const t = nameVal.trim();
    if (t.length < 2)  return setNameErr('En az 2 karakter.');
    if (t.length > 24) return setNameErr('En fazla 24 karakter.');
    setNameBusy(true); setNameErr('');
    try {
      await setDoc(doc(db, 'users', user.uid), { displayName:t }, { merge:true });
      await refreshUserDoc();
      setNameEdit(false);
    } catch { setNameErr('Kaydedilemedi.'); }
    finally { setNameBusy(false); }
  };

  const toggleAnon = async () => {
    await setDoc(doc(db, 'users', user.uid), { isAnonymous:!isAnon }, { merge:true });
  };

  const toggleWardrobeHidden = async () => {
    await setDoc(doc(db, 'users', user.uid), { wardrobeHidden:!wardrobeHidden }, { merge:true });
  };

  const toggleBubbles = async () => {
    const cur = d?.showMessageBubbles !== false;
    await setDoc(doc(db, 'users', user.uid), { showMessageBubbles: !cur }, { merge: true });
  };

  return (
    <div style={{ minHeight:'100dvh', background:'#030712', overflowY:'auto' }}>
      <div style={{ maxWidth:480, margin:'0 auto', padding:'20px 16px 32px', display:'flex', flexDirection:'column', gap:0 }}>
        <p style={{ fontSize:20, fontWeight:800, color:'#e2e8f0', marginBottom:16 }}>Profil</p>

        {/* Avatar card — tabut burada gösterilmez */}
        <div style={{ borderRadius:24, overflow:'hidden', background:'linear-gradient(160deg,#0d0d1a,#12101e)', border:'1px solid rgba(124,58,237,0.18)', marginBottom:16 }}>
          <div style={{ display:'flex', alignItems:'flex-end', justifyContent:'center', minHeight:180, position:'relative', padding:'12px 0 0' }}>
            <div style={{ position:'absolute', inset:0, background:'radial-gradient(ellipse at 50% 110%,rgba(124,58,237,0.15),transparent 65%)' }} />
            {/* gravestoneId null olarak geçiriliyor — tabut avatar görünümünde gösterilmez */}
            <AvatarRender equippedItems={displayEquipped} slugMap={slugMap} size={140} />
            {activeWardrobe && (
              <div style={{ position:'absolute', top:10, right:10, fontSize:9, fontWeight:800, padding:'3px 8px', borderRadius:20, background:'rgba(124,58,237,0.3)', border:'1px solid rgba(124,58,237,0.5)', color:'#a78bfa' }}>
                {activeWardrobe.name || 'Aktif Gardrop'}
              </div>
            )}
          </div>
          <div style={{ padding:'14px 20px 18px', borderTop:'1px solid rgba(255,255,255,0.06)', display:'flex', flexDirection:'column', alignItems:'center', gap:8 }}>
            {nameEdit ? (
              <div style={{ display:'flex', gap:8, width:'100%', maxWidth:280 }}>
                <input autoFocus value={nameVal}
                  onChange={e => { setNameVal(e.target.value); setNameErr(''); }}
                  onKeyDown={e => { if (e.key==='Enter') saveName(); if (e.key==='Escape') setNameEdit(false); }}
                  maxLength={24}
                  style={{ flex:1, background:'rgba(0,0,0,0.4)', border:`1px solid ${nameErr?'rgba(239,68,68,0.5)':'rgba(124,58,237,0.4)'}`, borderRadius:10, padding:'8px 12px', fontSize:14, color:'#e2e8f0', outline:'none' }} />
                <button onClick={saveName} disabled={nameBusy}
                  style={{ padding:'8px 14px', borderRadius:10, border:'none', background:'#7c3aed', color:'#fff', fontSize:12, fontWeight:700, cursor:'pointer' }}>
                  {nameBusy ? <Spinner /> : '✓'}
                </button>
                <button onClick={() => setNameEdit(false)}
                  style={{ padding:'8px 10px', borderRadius:10, border:'1px solid rgba(255,255,255,0.08)', background:'transparent', color:'#475569', fontSize:12, cursor:'pointer' }}>✕</button>
              </div>
            ) : (
              <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                <span style={{ fontSize:17, fontWeight:800, color:'#e2e8f0' }}>
                  {isAnon ? `user#${user.uid.slice(-4)}` : (d?.displayName || user.displayName || 'Kullanıcı')}
                </span>
                {!isAnon && (
                  <button onClick={() => { setNameVal(d?.displayName || ''); setNameEdit(true); }}
                    style={{ background:'none', border:'none', fontSize:14, cursor:'pointer', opacity:0.5 }}>✏️</button>
                )}
              </div>
            )}
            {nameErr && <p style={{ fontSize:11, color:'#f87171' }}>{nameErr}</p>}
            {isAdmin && <span style={{ padding:'3px 10px', borderRadius:20, fontSize:10, fontWeight:700, background:'rgba(239,68,68,0.12)', border:'1px solid rgba(239,68,68,0.3)', color:'#f87171' }}>ADMIN</span>}
          </div>
        </div>

        {/* Coin + Friends */}
        <div style={{ display:'flex', gap:10, marginBottom:12 }}>
          {[
            { label:'Altın',      val:`🪙 ${coins.toLocaleString()}`, color:'#fbbf24' },
            { label:'Arkadaşlar', val:`${(d?.friends||[]).length} / ${d?.friendSlots||3}`, color:'#60a5fa' },
          ].map(s => (
            <div key={s.label} style={{ flex:1, padding:'14px 16px', borderRadius:16, background:'rgba(255,255,255,0.03)', border:'1px solid rgba(255,255,255,0.06)', textAlign:'center' }}>
              <p style={{ fontSize:18, fontWeight:800, color:s.color, marginBottom:4 }}>{s.val}</p>
              <p style={{ fontSize:10, color:'#334155', textTransform:'uppercase', letterSpacing:'0.08em', fontWeight:700 }}>{s.label}</p>
            </div>
          ))}
        </div>

        {/* ── Arkadaş Sistemi ── */}
        <div style={{ background:'rgba(255,255,255,0.02)', border:'1px solid rgba(255,255,255,0.06)', borderRadius:18, padding:'16px', marginBottom:12 }}>
          <Friends />
        </div>

        {/* Hesap */}
        <Section title="Hesap">
          <Row label="Anonim Mod">
            <span style={{ fontSize:11, color:isAnon?'#a78bfa':'#334155' }}>{isAnon ? 'Açık' : 'Kapalı'}</span>
            <div onClick={toggleAnon} style={{ width:40, height:22, borderRadius:11, background:isAnon?'#7c3aed':'rgba(255,255,255,0.1)', position:'relative', cursor:'pointer', transition:'background 0.2s', flexShrink:0 }}>
              <div style={{ position:'absolute', top:3, borderRadius:'50%', width:16, height:16, background:'#fff', transition:'left 0.2s', left:isAnon?21:3 }} />
            </div>
          </Row>
          <Row label="Gardrobu Gizle">
            <span style={{ fontSize:11, color:wardrobeHidden?'#a78bfa':'#334155' }}>{wardrobeHidden ? 'Gizli' : 'Görünür'}</span>
            <div onClick={toggleWardrobeHidden} style={{ width:40, height:22, borderRadius:11, background:wardrobeHidden?'#7c3aed':'rgba(255,255,255,0.1)', position:'relative', cursor:'pointer', transition:'background 0.2s', flexShrink:0 }}>
              <div style={{ position:'absolute', top:3, borderRadius:'50%', width:16, height:16, background:'#fff', transition:'left 0.2s', left:wardrobeHidden?21:3 }} />
            </div>
          </Row>
          <Row label="Mesaj Baloncukları">
            <span style={{ fontSize:11, color:bubblesOn?'#a78bfa':'#334155' }}>{bubblesOn ? 'Açık' : 'Kapalı'}</span>
            <div onClick={toggleBubbles} style={{ width:40, height:22, borderRadius:11, background:bubblesOn?'#7c3aed':'rgba(255,255,255,0.1)', position:'relative', cursor:'pointer', transition:'background 0.2s', flexShrink:0 }}>
              <div style={{ position:'absolute', top:3, borderRadius:'50%', width:16, height:16, background:'#fff', transition:'left 0.2s', left:bubblesOn?21:3 }} />
            </div>
          </Row>
          <Row label="Wolvesville">
            {wwLinked ? (
              <span style={{ fontSize:12, fontWeight:700, color:'#4ade80' }}>🐺 {d.ww.username}</span>
            ) : (
              <button onClick={() => {}} style={{ padding:'6px 14px', borderRadius:10, border:'1px solid rgba(124,58,237,0.3)', background:'rgba(124,58,237,0.08)', color:'#a78bfa', fontSize:12, fontWeight:600, cursor:'pointer' }}>
                Bağla +100 🪙
              </button>
            )}
          </Row>
        </Section>

        {/* Aksiyonlar */}
        <Section title="Aksiyonlar">
          <Row label="Gardrob">
            <button onClick={() => setView(VIEWS.WARDROBE)}
              style={{ padding:'6px 14px', borderRadius:10, border:'1px solid rgba(255,255,255,0.08)', background:'rgba(255,255,255,0.04)', color:'#e2e8f0', fontSize:12, cursor:'pointer' }}>
              Aç →
            </button>
          </Row>
          {isAdmin && (
            <Row label="Admin Paneli">
              <button onClick={() => setView(VIEWS.ADMIN)}
                style={{ padding:'6px 14px', borderRadius:10, border:'1px solid rgba(239,68,68,0.3)', background:'rgba(239,68,68,0.06)', color:'#f87171', fontSize:12, cursor:'pointer' }}>
                Aç →
              </button>
            </Row>
          )}
        </Section>

        <button onClick={logout}
          style={{ width:'100%', padding:'13px 0', borderRadius:14, border:'1px solid rgba(255,255,255,0.07)', background:'rgba(255,255,255,0.03)', color:'#475569', fontSize:13, cursor:'pointer', marginTop:4 }}>
          Çıkış Yap
        </button>
      </div>
    </div>
  );
}