import { useEffect, useState } from 'react';
import { collection, query, where, onSnapshot, doc, updateDoc, deleteDoc, setDoc, getDoc } from 'firebase/firestore';
import { db } from './firebase';
import { useAuth } from './App';
import { acceptFriendRequest, declineFriendRequest } from './Friends';

const TYPE_META = {
  friend_request:          { icon: '👥', color: '#60a5fa', label: 'Arkadaşlık İsteği' },
  friend_request_accepted: { icon: '✅', color: '#4ade80', label: 'İstek Kabul Edildi' },
  room_invite:             { icon: '🚪', color: '#a78bfa', label: 'Oda Daveti'         },
  room_closed:             { icon: '🔒', color: '#f87171', label: 'Oda Kapandı'        },
  coin_received:           { icon: '🪙', color: '#fbbf24', label: 'Altın Alındı'       },
  admin_message:           { icon: '📢', color: '#f97316', label: 'Admin Mesajı'       },
  rose_income:             { icon: '🌹', color: '#fb7185', label: 'Gül Geliri'         },
  ww_linked:               { icon: '🐺', color: '#4ade80', label: 'WW Hesabı Bağlandı' },
  bet_result:              { icon: '🎲', color: '#fbbf24', label: 'Bahis Sonucu'       },
};

function timeAgo(ts) {
  if (!ts) return '';
  const diff = Date.now() - (ts.toMillis ? ts.toMillis() : typeof ts === 'number' ? ts : 0);
  if (diff < 60000)    return 'Az önce';
  if (diff < 3600000)  return `${Math.floor(diff / 60000)} dk önce`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} sa önce`;
  return `${Math.floor(diff / 86400000)} gün önce`;
}

function getTs(item) {
  if (item._isInvite) {
    const t = item.invitedAt;
    return t?.toMillis ? t.toMillis() : (typeof t === 'number' ? t : 0);
  }
  const t = item.createdAt;
  return t?.toMillis ? t.toMillis() : (typeof t === 'number' ? t : 0);
}

export function NotificationBell() {
  const { user, setView, VIEWS } = useAuth();
  const [open,        setOpen]        = useState(false);
  const [notifs,      setNotifs]      = useState([]);
  const [invites,     setInvites]     = useState([]);
  const [actionBusy,  setActionBusy]  = useState({});
  const [inviteError, setInviteError] = useState({});

  useEffect(() => {
    if (!user) return;
    let unsub = null; let cancelled = false;
    const t = setTimeout(() => {
      if (cancelled) return;
      const q = query(collection(db, 'notifications'), where('userId', '==', user.uid));
      unsub = onSnapshot(q, (snap) => {
        setNotifs(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      }, (err) => console.error('Notifications listener error:', err));
    }, 0);
    return () => { cancelled = true; clearTimeout(t); if (unsub) unsub(); };
  }, [user]);

  const [gameInvites, setGameInvites] = useState([]);

  useEffect(() => {
    if (!user) return;
    const listen = (name, setter) => onSnapshot(
      query(collection(db, name), where('invitedUid', '==', user.uid), where('accepted', '==', false)),
      (snap) => setter(snap.docs.map(d => ({ id: d.id, ...d.data(), _isInvite: true, _col: name }))),
      (err) => console.error(`${name} listener error:`, err),
    );
    let unsubs = []; let cancelled = false;
    const t = setTimeout(() => {
      if (cancelled) return;
      unsubs = [listen('roomInvites', setInvites), listen('gameRoomInvites', setGameInvites)];
    }, 0);
    return () => { cancelled = true; clearTimeout(t); unsubs.forEach(u => u()); };
  }, [user]);

  const allItems = [...invites, ...gameInvites, ...notifs].sort((a, b) => getTs(b) - getTs(a));
  const unread   = invites.length + gameInvites.length + notifs.filter(n => !n.read).length;

  const markRead    = async (id) => { try { await updateDoc(doc(db, 'notifications', id), { read: true }); } catch {} };
  const markAllRead = async ()   => { await Promise.all(notifs.filter(x => !x.read).map(n => markRead(n.id))); };
  const dismiss     = async (id) => { try { await deleteDoc(doc(db, 'notifications', id)); } catch {} };

  const handleFriendAction = async (notif, action) => {
    if (!user || actionBusy[notif.id]) return;
    setActionBusy(prev => ({ ...prev, [notif.id]: true }));
    try {
      if (action === 'accept' && notif.requestId) {
        const reqDoc = await getDoc(doc(db, 'friendRequests', notif.requestId));
        if (reqDoc.exists()) await acceptFriendRequest(notif.requestId, reqDoc.data(), user.uid);
      } else if (action === 'decline' && notif.requestId) {
        await declineFriendRequest(notif.requestId);
      }
      await dismiss(notif.id);
    } catch (err) { console.error('Friend action error:', err); }
    setActionBusy(prev => ({ ...prev, [notif.id]: false }));
  };

  const handleInviteAccept = async (inv) => {
    if (actionBusy[inv.id]) return;
    setActionBusy(prev => ({ ...prev, [inv.id]: true }));
    try {
      const isGame = inv._col === 'gameRoomInvites';
      const snap = await getDoc(doc(db, isGame ? 'game_rooms' : 'rooms', inv.roomId));
      if (!snap.exists() || !snap.data().isActive) {
        await setDoc(doc(db, inv._col, inv.id), { accepted: true }, { merge: true });
        setInviteError(prev => ({ ...prev, [inv.id]: 'Oda kopuk veya kapanmış 🔒' }));
        setActionBusy(prev => ({ ...prev, [inv.id]: false }));
        return;
      }
      const rd = snap.data();
      if (rd.participantId && rd.participantId !== user.uid) {
        await setDoc(doc(db, inv._col, inv.id), { accepted: true }, { merge: true });
        setInviteError(prev => ({ ...prev, [inv.id]: 'Oda dolu, katılamazsın 🔒' }));
        setActionBusy(prev => ({ ...prev, [inv.id]: false }));
        return;
      }
      sessionStorage.setItem(isGame ? 'ww_game_join' : 'ww_join_room', inv.roomId);
      await setDoc(doc(db, inv._col, inv.id), { accepted: true }, { merge: true });
      setOpen(false);
      setView(isGame ? VIEWS.GAME_ROOM : VIEWS.ROOM);
    } catch (err) { console.error('Invite accept error:', err); }
    setActionBusy(prev => ({ ...prev, [inv.id]: false }));
  };

  const handleInviteDecline = async (inv) => {
    if (actionBusy[inv.id]) return;
    setActionBusy(prev => ({ ...prev, [inv.id]: true }));
    try { await deleteDoc(doc(db, inv._col, inv.id)); } catch {}
    setActionBusy(prev => ({ ...prev, [inv.id]: false }));
  };

  const openPanel = () => {
    setOpen(true);
    notifs.filter(n => !n.read).forEach(n => markRead(n.id));
  };

  if (!user) return null;

  return (
    <>
      <button
        onClick={openPanel}
        style={{
          position: 'relative', width: 38, height: 38, borderRadius: '50%',
          background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)',
          cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: 17, flexShrink: 0,
        }}
      >
        🔔
        {unread > 0 && (
          <div style={{
            position: 'absolute', top: -3, right: -3,
            minWidth: 17, height: 17, borderRadius: 9,
            background: '#ef4444', border: '2px solid #030712',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 9, fontWeight: 800, color: '#fff', padding: '0 3px',
            pointerEvents: 'none',
          }}>
            {unread > 9 ? '9+' : unread}
          </div>
        )}
      </button>

      {open && (
        <div
          onClick={() => setOpen(false)}
          style={{
            position: 'fixed', inset: 0, zIndex: 9100,
            background: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(6px)',
            display: 'flex', alignItems: 'flex-start', justifyContent: 'flex-end',
            padding: '60px 12px 0',
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              width: '100%', maxWidth: 360,
              background: '#111118', borderRadius: 20,
              border: '1px solid rgba(255,255,255,0.1)',
              maxHeight: '72vh', display: 'flex', flexDirection: 'column',
              boxShadow: '0 20px 60px rgba(0,0,0,0.6)',
              animation: 'notifFadeIn 0.18s ease',
              overflow: 'hidden',
            }}
          >
            <style>{`@keyframes notifFadeIn{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:translateY(0)}}`}</style>

            <div style={{ display: 'flex', alignItems: 'center', padding: '16px 18px 12px', borderBottom: '1px solid rgba(255,255,255,0.07)', flexShrink: 0 }}>
              <span style={{ flex: 1, fontSize: 15, fontWeight: 800, color: '#e2e8f0' }}>
                Bildirimler {allItems.length > 0 && <span style={{ fontSize: 12, color: '#475569', fontWeight: 500 }}>({allItems.length})</span>}
              </span>
              {notifs.some(n => !n.read) && (
                <button onClick={markAllRead} style={{ fontSize: 11, color: '#7c3aed', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 600, marginRight: 10 }}>
                  Tümünü oku
                </button>
              )}
              <button onClick={() => setOpen(false)} style={{ width: 28, height: 28, borderRadius: '50%', background: 'rgba(255,255,255,0.07)', border: 'none', color: '#64748b', cursor: 'pointer', fontSize: 14 }}>✕</button>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '6px 0' }}>
              {allItems.length === 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, padding: '48px 20px' }}>
                  <span style={{ fontSize: 36 }}>🔕</span>
                  <p style={{ fontSize: 13, color: '#475569' }}>Bildirim yok</p>
                </div>
              ) : allItems.map(item => {
                if (item._isInvite) {
                  const busy = actionBusy[item.id];
                  return (
                    <div key={item.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '12px 18px', background: 'rgba(124,58,237,0.08)', borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                      <div style={{ width: 38, height: 38, borderRadius: '50%', flexShrink: 0, background: 'rgba(167,139,250,0.15)', border: '1px solid rgba(167,139,250,0.3)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 17 }}>
                        🚪
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ fontSize: 11, fontWeight: 700, color: '#a78bfa' }}>Oda Daveti</span>
                        <p style={{ fontSize: 12, color: '#e2e8f0', margin: '2px 0 8px' }}>
                          <strong>{item.inviterName || 'Kullanıcı'}</strong> seni{item.roomName ? <> <span style={{ color: '#a78bfa' }}>"{item.roomName}"</span> odasına</> : ' odaya'} davet etti
                        </p>
                        {inviteError[item.id] ? (
                          <p style={{ fontSize: 11, color: '#f87171', fontWeight: 600, marginTop: 4 }}>{inviteError[item.id]}</p>
                        ) : (
                          <div style={{ display: 'flex', gap: 7 }}>
                            <button
                              disabled={busy}
                              onClick={() => handleInviteAccept(item)}
                              style={{ padding: '6px 14px', borderRadius: 9, border: 'none', background: '#7c3aed', color: '#fff', fontSize: 11, fontWeight: 700, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.5 : 1 }}
                            >
                              {busy ? '…' : 'Katıl'}
                            </button>
                            <button
                              disabled={busy}
                              onClick={() => handleInviteDecline(item)}
                              style={{ padding: '6px 12px', borderRadius: 9, border: '1px solid rgba(255,255,255,0.1)', background: 'none', color: '#64748b', fontSize: 11, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.5 : 1 }}
                            >
                              Reddet
                            </button>
                          </div>
                        )}
                        <p style={{ fontSize: 10, color: '#334155', marginTop: 6 }}>{timeAgo(item.invitedAt)}</p>
                      </div>
                    </div>
                  );
                }

                const meta = TYPE_META[item.type] || { icon: '📌', color: '#94a3b8', label: item.type || 'Bildirim' };
                const isFriendReq  = item.type === 'friend_request';
                const isRoseIncome = item.type === 'rose_income';
                const isWWLinked   = item.type === 'ww_linked';
                const isBetResult  = item.type === 'bet_result';
                const busy = actionBusy[item.id];

                return (
                  <div
                    key={item.id}
                    style={{
                      display: 'flex', alignItems: 'flex-start', gap: 12, padding: '12px 18px',
                      background: item.read ? 'transparent' : 'rgba(124,58,237,0.06)',
                      borderBottom: '1px solid rgba(255,255,255,0.05)',
                    }}
                  >
                    <div style={{ width: 38, height: 38, borderRadius: '50%', flexShrink: 0, background: `${meta.color}18`, border: `1px solid ${meta.color}35`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 17 }}>
                      {meta.icon}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 }}>
                        <span style={{ fontSize: 11, fontWeight: 700, color: meta.color }}>{meta.label}</span>
                        {!item.read && <div style={{ width: 6, height: 6, borderRadius: '50%', background: '#7c3aed', flexShrink: 0 }} />}
                      </div>

                      {/* Gül geliri bildirimi */}
                      {isRoseIncome && item.data && (
                        <div style={{ marginBottom: 4 }}>
                          <p style={{ fontSize: 14, color: '#fb7185', fontWeight: 800 }}>
                            🌹 → 🪙 +{Number(item.data.coinsEarned || 0).toLocaleString()}
                          </p>
                          <p style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.5 }}>
                            {item.data.message || `${Number(item.data.sentRoses || 0).toLocaleString()} gülün altına dönüştürüldü`}
                          </p>
                          {item.data.sentRoses != null && (
                            <p style={{ fontSize: 10, color: '#475569', marginTop: 2 }}>
                              Toplam gönderilen: {Number(item.data.sentRoses).toLocaleString()} 🌹
                            </p>
                          )}
                        </div>
                      )}

                      {/* WW bağlantı bildirimi */}
                      {isWWLinked && item.data && (
                        <div style={{ marginBottom: 4 }}>
                          <p style={{ fontSize: 13, color: '#4ade80', fontWeight: 700 }}>
                            +🪙 {Number(item.data.coinsEarned || 0).toLocaleString()}
                          </p>
                          <p style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.5 }}>
                            {item.data.message}
                          </p>
                        </div>
                      )}

                      {/* Bahis sonucu bildirimi */}
                      {isBetResult && item.data && (
                        <div style={{ marginBottom: 4 }}>
                          {item.data.won === true && (
                            <p style={{ fontSize: 14, color: '#4ade80', fontWeight: 800, marginBottom: 3 }}>
                              🎉 +🪙 {Number(item.data.bet || 0).toLocaleString()}
                            </p>
                          )}
                          {item.data.won === false && (
                            <p style={{ fontSize: 14, color: '#f87171', fontWeight: 800, marginBottom: 3 }}>
                              💸 -🪙 {Number(item.data.bet || 0).toLocaleString()}
                            </p>
                          )}
                          {item.data.won === null && (
                            <p style={{ fontSize: 14, color: '#94a3b8', fontWeight: 800, marginBottom: 3 }}>
                              🤝 🪙 {Number(item.data.bet || 0).toLocaleString()} iade
                            </p>
                          )}
                          <p style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.5 }}>{item.data.message}</p>
                          {item.data.gameName && (
                            <p style={{ fontSize: 10, color: '#475569', marginTop: 2 }}>
                              {item.data.gameName}{item.data.roomName ? ` · ${item.data.roomName}` : ''}
                            </p>
                          )}
                        </div>
                      )}

                      {/* Diğer bildirim tipleri */}
                      {!isRoseIncome && !isWWLinked && !isBetResult && (
                        <>
                          {item.fromDisplayName && (
                            <p style={{ fontSize: 12, color: '#e2e8f0', marginBottom: 3 }}>
                              <strong>{item.fromDisplayName}</strong>
                            </p>
                          )}
                          {item.data?.message && (
                            <p style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.5 }}>{item.data.message}</p>
                          )}
                          {item.data?.amount != null && (
                            <p style={{ fontSize: 13, color: '#fbbf24', fontWeight: 700 }}>+🪙 {Number(item.data.amount).toLocaleString()}</p>
                          )}
                        </>
                      )}

                      {isFriendReq && (
                        <div style={{ display: 'flex', gap: 7, marginTop: 8 }}>
                          <button
                            disabled={busy}
                            onClick={() => handleFriendAction(item, 'accept')}
                            style={{ padding: '6px 14px', borderRadius: 9, border: 'none', background: '#16a34a', color: '#fff', fontSize: 11, fontWeight: 700, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.5 : 1 }}
                          >
                            {busy ? '…' : '✓ Kabul'}
                          </button>
                          <button
                            disabled={busy}
                            onClick={() => handleFriendAction(item, 'decline')}
                            style={{ padding: '6px 12px', borderRadius: 9, border: '1px solid rgba(239,68,68,0.3)', background: 'rgba(239,68,68,0.08)', color: '#f87171', fontSize: 11, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.5 : 1 }}
                          >
                            ✕ Reddet
                          </button>
                        </div>
                      )}

                      <p style={{ fontSize: 10, color: '#475569', marginTop: 5 }}>{timeAgo(item.createdAt)}</p>
                    </div>
                    {!isFriendReq && (
                      <button
                        onClick={() => dismiss(item.id)}
                        style={{ color: '#334155', background: 'none', border: 'none', cursor: 'pointer', fontSize: 14, padding: '2px 4px', flexShrink: 0, lineHeight: 1 }}
                      >
                        ✕
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
}