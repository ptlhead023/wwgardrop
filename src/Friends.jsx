import { useState, useEffect, useRef } from 'react';
import {
  collection, query, where, getDocs, doc, getDoc,
  setDoc, updateDoc, deleteDoc, addDoc,
  onSnapshot, arrayUnion, arrayRemove, serverTimestamp, limit
} from 'firebase/firestore';
import { db } from './firebase';
import { useAuth } from './App';

// ─── Guard helper ────────────────────────────────────────────
// StrictMode double-invoke + Firestore assertion crash'ini önler.
// onSnapshot'ı 0ms timeout sonra başlatır; cleanup anında iptal eder.
function guardedSnapshot(buildQuery, onData, onErr) {
  let unsubscribe = null;
  let cancelled = false;
  const timer = setTimeout(() => {
    if (cancelled) return;
    unsubscribe = onSnapshot(buildQuery(), onData, onErr || (() => {}));
  }, 0);
  return () => {
    cancelled = true;
    clearTimeout(timer);
    if (unsubscribe) unsubscribe();
  };
}

// ─── Arkadaşlık yardımcı fonksiyonları ──────────────────────────────────────

export async function sendFriendRequest(fromUser, fromDoc, toUserId) {
  if ((fromDoc.friends || []).includes(toUserId)) return { error: 'Zaten arkadaşsınız.' };
  const slots = fromDoc.friendSlots || 3;
  if ((fromDoc.friends || []).length >= slots) return { error: `Arkadaş slotun dolu (${slots}/${slots}).` };

  const existQ = query(
    collection(db, 'friendRequests'),
    where('from', '==', fromUser.uid),
    where('to', '==', toUserId),
    where('status', '==', 'pending')
  );
  const existSnap = await getDocs(existQ);
  if (!existSnap.empty) return { error: 'Zaten istek gönderildi.' };

  const toDocSnap = await getDoc(doc(db, 'users', toUserId));
  if (!toDocSnap.exists()) return { error: 'Kullanıcı bulunamadı.' };
  const toData = toDocSnap.data();
  const toSlots = toData.friendSlots || 3;
  if ((toData.friends || []).length >= toSlots) return { error: 'Kullanıcının arkadaş slotu dolu.' };

  const reqRef = await addDoc(collection(db, 'friendRequests'), {
    from: fromUser.uid,
    to: toUserId,
    fromDisplayName: fromDoc.displayName || 'Kullanıcı',
    status: 'pending',
    createdAt: serverTimestamp(),
  });

  await addDoc(collection(db, 'notifications'), {
    userId: toUserId,
    type: 'friend_request',
    fromUid: fromUser.uid,
    fromDisplayName: fromDoc.displayName || 'Kullanıcı',
    requestId: reqRef.id,
    read: false,
    createdAt: serverTimestamp(),
    data: {},
  });

  return { success: true };
}

export async function acceptFriendRequest(requestId, requestData, myUid) {
  const reqRef = doc(db, 'friendRequests', requestId);
  await updateDoc(reqRef, { status: 'accepted' });
  await updateDoc(doc(db, 'users', myUid), { friends: arrayUnion(requestData.from) });
  await updateDoc(doc(db, 'users', requestData.from), { friends: arrayUnion(myUid) });
  await addDoc(collection(db, 'notifications'), {
    userId: requestData.from,
    type: 'friend_request_accepted',
    fromUid: myUid,
    fromDisplayName: null,
    read: false,
    createdAt: serverTimestamp(),
    data: {},
  });
}

export async function declineFriendRequest(requestId) {
  await updateDoc(doc(db, 'friendRequests', requestId), { status: 'declined' });
}

export async function removeFriend(myUid, friendUid) {
  await updateDoc(doc(db, 'users', myUid), { friends: arrayRemove(friendUid) });
  await updateDoc(doc(db, 'users', friendUid), { friends: arrayRemove(myUid) });
}

// ─── Debounce ────────────────────────────────────────────────────────────────

function useDebounce(value, delay) {
  const [debouncedValue, setDebouncedValue] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedValue(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debouncedValue;
}

function PlayerCard({ player, myUid, myDoc, incomingRequests, outgoingRequests, onAction }) {
  const isFriend = (myDoc?.friends || []).includes(player.id);
  const outgoing = outgoingRequests.find(r => r.to === player.id);
  const incoming = incomingRequests.find(r => r.from === player.id);
  const isMe = player.id === myUid;

  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 12,
      padding: '12px 16px',
      background: 'rgba(255,255,255,0.02)',
      border: '1px solid rgba(255,255,255,0.07)',
      borderRadius: 16,
      transition: 'border-color 0.15s',
    }}>
      <div style={{
        width: 42, height: 42, borderRadius: '50%',
        background: 'linear-gradient(135deg,#7c3aed22,#a855f722)',
        border: '1.5px solid rgba(124,58,237,0.3)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: 20, flexShrink: 0,
      }}>
        🐺
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ fontSize: 13, fontWeight: 700, color: '#e2e8f0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {player.displayName || `user#${player.id.slice(-4)}`}
        </p>
        {player.ww?.verified && (
          <p style={{ fontSize: 10, color: '#4ade80' }}>🐺 {player.ww.username}</p>
        )}
      </div>
      {!isMe && (
        <div style={{ flexShrink: 0 }}>
          {isFriend ? (
            <span style={{ fontSize: 11, color: '#4ade80', fontWeight: 700 }}>✓ Arkadaş</span>
          ) : incoming ? (
            <div style={{ display: 'flex', gap: 6 }}>
              <button onClick={() => onAction('accept', incoming.id, incoming)}
                style={{ padding: '5px 10px', borderRadius: 9, border: 'none', background: '#16a34a', color: '#fff', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
                ✓ Kabul
              </button>
              <button onClick={() => onAction('decline', incoming.id)}
                style={{ padding: '5px 8px', borderRadius: 9, border: '1px solid rgba(239,68,68,0.3)', background: 'rgba(239,68,68,0.08)', color: '#f87171', fontSize: 11, cursor: 'pointer' }}>
                ✕
              </button>
            </div>
          ) : outgoing ? (
            <span style={{ fontSize: 11, color: '#475569', fontWeight: 600 }}>İstek gönderildi</span>
          ) : (
            <button onClick={() => onAction('send', player.id)}
              style={{ padding: '6px 12px', borderRadius: 10, border: '1px solid rgba(124,58,237,0.35)', background: 'rgba(124,58,237,0.1)', color: '#a78bfa', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
              + Arkadaş
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function FriendItem({ friendUid, myUid, onRemove }) {
  const [friendDoc, setFriendDoc] = useState(null);

  useEffect(() => {
    return guardedSnapshot(
      () => doc(db, 'users', friendUid),
      snap => { if (snap.exists()) setFriendDoc({ id: snap.id, ...snap.data() }); },
    );
  }, [friendUid]);

  if (!friendDoc) return null;

  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 12,
      padding: '11px 14px',
      background: 'rgba(255,255,255,0.02)',
      border: '1px solid rgba(255,255,255,0.06)',
      borderRadius: 14,
    }}>
      <div style={{
        width: 38, height: 38, borderRadius: '50%',
        background: 'linear-gradient(135deg,#4ade8018,#22c55e18)',
        border: '1.5px solid rgba(74,222,128,0.2)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: 18, flexShrink: 0,
      }}>🐺</div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ fontSize: 13, fontWeight: 700, color: '#e2e8f0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {friendDoc.displayName || `user#${friendUid.slice(-4)}`}
        </p>
        {friendDoc.ww?.verified && (
          <p style={{ fontSize: 10, color: '#4ade80' }}>🐺 {friendDoc.ww.username}</p>
        )}
      </div>
      <button onClick={() => onRemove(friendUid)}
        style={{ padding: '5px 10px', borderRadius: 9, border: '1px solid rgba(239,68,68,0.2)', background: 'rgba(239,68,68,0.06)', color: '#f87171', fontSize: 10, fontWeight: 700, cursor: 'pointer' }}>
        Çıkar
      </button>
    </div>
  );
}

export default function Friends() {
  const { user, userDoc } = useAuth();
  const [tab, setTab] = useState('friends');
  const [searchVal, setSearchVal] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [toast, setToast] = useState(null);
  const [incomingRequests, setIncomingRequests] = useState([]);
  const [outgoingRequests, setOutgoingRequests] = useState([]);
  const [liveDoc, setLiveDoc] = useState(userDoc);

  const debouncedSearch = useDebounce(searchVal, 400);
  const toastTimer = useRef(null);

  // Live userDoc — guard pattern
  useEffect(() => {
    if (!user) return;
    return guardedSnapshot(
      () => doc(db, 'users', user.uid),
      snap => { if (snap.exists()) setLiveDoc({ id: snap.id, ...snap.data() }); },
    );
  }, [user]);

  // Gelen istekler — guard pattern
  useEffect(() => {
    if (!user) return;
    return guardedSnapshot(
      () => query(
        collection(db, 'friendRequests'),
        where('to', '==', user.uid),
        where('status', '==', 'pending')
      ),
      snap => setIncomingRequests(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
    );
  }, [user]);

  // Giden istekler — guard pattern
  useEffect(() => {
    if (!user) return;
    return guardedSnapshot(
      () => query(
        collection(db, 'friendRequests'),
        where('from', '==', user.uid),
        where('status', '==', 'pending')
      ),
      snap => setOutgoingRequests(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
    );
  }, [user]);

  // Arama
  useEffect(() => {
    if (!debouncedSearch.trim() || debouncedSearch.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    let cancelled = false;
    setSearching(true);
    (async () => {
      try {
        const term = debouncedSearch.trim();
        const q = query(
          collection(db, 'users'),
          where('displayName', '>=', term),
          where('displayName', '<=', term + '\uf8ff'),
          limit(15)
        );
        const snap = await getDocs(q);
        if (!cancelled) setSearchResults(
          snap.docs
            .map(d => ({ id: d.id, ...d.data() }))
            .filter(p => !p.hideFromSearch)   // Aramalardan gizlenen kullanıcıları filtrele
        );
      } catch {
        if (!cancelled) setSearchResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    })();
    return () => { cancelled = true; };
  }, [debouncedSearch]);

  const showToast = (msg, isErr = false) => {
    setToast({ msg, isErr });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3000);
  };

  const handleAction = async (action, targetId, requestData) => {
    if (!user || !liveDoc) return;
    if (action === 'send') {
      const res = await sendFriendRequest(user, liveDoc, targetId);
      if (res.error) showToast(res.error, true);
      else showToast('Arkadaşlık isteği gönderildi! 👥');
    } else if (action === 'accept') {
      await acceptFriendRequest(targetId, requestData, user.uid);
      showToast('Arkadaşlık isteği kabul edildi! ✅');
    } else if (action === 'decline') {
      await declineFriendRequest(targetId);
      showToast('İstek reddedildi.');
    }
  };

  const handleRemoveFriend = async (friendUid) => {
    if (!user) return;
    await removeFriend(user.uid, friendUid);
    showToast('Arkadaşlıktan çıkarıldı.');
  };

  const friends = liveDoc?.friends || [];
  const friendSlots = liveDoc?.friendSlots || 3;
  const pendingCount = incomingRequests.length;

  const TAB_BTN = (key, label, badge) => (
    <button onClick={() => setTab(key)}
      style={{
        flex: 1, padding: '9px 0', borderRadius: 12,
        border: 'none', fontSize: 12, fontWeight: 700, cursor: 'pointer',
        background: tab === key ? 'rgba(124,58,237,0.2)' : 'transparent',
        color: tab === key ? '#a78bfa' : '#475569',
        position: 'relative', transition: 'all 0.15s',
      }}>
      {label}
      {badge > 0 && (
        <span style={{
          position: 'absolute', top: 4, right: 8,
          minWidth: 16, height: 16, borderRadius: 8,
          background: '#ef4444', color: '#fff',
          fontSize: 9, fontWeight: 800,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          padding: '0 3px',
        }}>{badge > 9 ? '9+' : badge}</span>
      )}
    </button>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>

      {toast && (
        <div style={{
          position: 'fixed', bottom: 80, left: '50%', transform: 'translateX(-50%)',
          zIndex: 9999, background: toast.isErr ? '#7f1d1d' : '#14532d',
          border: `1px solid ${toast.isErr ? 'rgba(239,68,68,0.4)' : 'rgba(74,222,128,0.3)'}`,
          color: toast.isErr ? '#fca5a5' : '#86efac',
          padding: '10px 20px', borderRadius: 14,
          fontSize: 13, fontWeight: 600, maxWidth: 280,
          textAlign: 'center', pointerEvents: 'none',
          animation: 'toastIn 0.2s ease',
        }}>
          <style>{`@keyframes toastIn{from{opacity:0;transform:translateX(-50%) translateY(8px)}to{opacity:1;transform:translateX(-50%) translateY(0)}}`}</style>
          {toast.msg}
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <p style={{ fontSize: 16, fontWeight: 800, color: '#e2e8f0' }}>Arkadaşlar</p>
        <span style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}>
          {friends.length} / {friendSlots}
        </span>
      </div>

      <div style={{ display: 'flex', gap: 4, background: 'rgba(255,255,255,0.03)', borderRadius: 14, padding: 4, border: '1px solid rgba(255,255,255,0.06)' }}>
        {TAB_BTN('friends', 'Arkadaşlar', 0)}
        {TAB_BTN('requests', 'İstekler', pendingCount)}
        {TAB_BTN('search', 'Oyuncu Ara', 0)}
      </div>

      {tab === 'friends' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {friends.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '32px 0' }}>
              <p style={{ fontSize: 32, marginBottom: 10 }}>👥</p>
              <p style={{ fontSize: 13, color: '#475569' }}>Henüz arkadaşın yok.</p>
              <button onClick={() => setTab('search')}
                style={{ marginTop: 12, padding: '8px 20px', borderRadius: 12, border: '1px solid rgba(124,58,237,0.3)', background: 'rgba(124,58,237,0.1)', color: '#a78bfa', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                Oyuncu Ara →
              </button>
            </div>
          ) : friends.map(fid => (
            <FriendItem key={fid} friendUid={fid} myUid={user.uid} onRemove={handleRemoveFriend} />
          ))}
        </div>
      )}

      {tab === 'requests' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {incomingRequests.length === 0 && outgoingRequests.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '32px 0' }}>
              <p style={{ fontSize: 32, marginBottom: 10 }}>📭</p>
              <p style={{ fontSize: 13, color: '#475569' }}>Bekleyen istek yok.</p>
            </div>
          ) : (
            <>
              {incomingRequests.length > 0 && (
                <>
                  <p style={{ fontSize: 10, fontWeight: 700, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.1em' }}>Gelen İstekler</p>
                  {incomingRequests.map(req => (
                    <div key={req.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', background: 'rgba(124,58,237,0.06)', border: '1px solid rgba(124,58,237,0.18)', borderRadius: 14 }}>
                      <div style={{ width: 38, height: 38, borderRadius: '50%', background: 'rgba(124,58,237,0.12)', border: '1px solid rgba(124,58,237,0.25)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18 }}>🐺</div>
                      <div style={{ flex: 1 }}>
                        <p style={{ fontSize: 13, fontWeight: 700, color: '#e2e8f0' }}>{req.fromDisplayName || `user#${req.from.slice(-4)}`}</p>
                        <p style={{ fontSize: 10, color: '#475569' }}>Arkadaşlık isteği gönderdi</p>
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button onClick={() => handleAction('accept', req.id, req)}
                          style={{ padding: '6px 12px', borderRadius: 9, border: 'none', background: '#16a34a', color: '#fff', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>✓ Kabul</button>
                        <button onClick={() => handleAction('decline', req.id)}
                          style={{ padding: '6px 8px', borderRadius: 9, border: '1px solid rgba(239,68,68,0.3)', background: 'rgba(239,68,68,0.08)', color: '#f87171', fontSize: 11, cursor: 'pointer' }}>✕</button>
                      </div>
                    </div>
                  ))}
                </>
              )}
              {outgoingRequests.length > 0 && (
                <>
                  <p style={{ fontSize: 10, fontWeight: 700, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.1em', marginTop: 8 }}>Gönderilen İstekler</p>
                  {outgoingRequests.map(req => (
                    <div key={req.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.07)', borderRadius: 14 }}>
                      <div style={{ width: 38, height: 38, borderRadius: '50%', background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18 }}>🐺</div>
                      <div style={{ flex: 1 }}>
                        <p style={{ fontSize: 13, fontWeight: 700, color: '#e2e8f0' }}>{req.toDisplayName || 'Kullanıcı'}</p>
                        <p style={{ fontSize: 10, color: '#475569' }}>Yanıt bekleniyor…</p>
                      </div>
                      <span style={{ fontSize: 10, color: '#334155' }}>⏳</span>
                    </div>
                  ))}
                </>
              )}
            </>
          )}
        </div>
      )}

      {tab === 'search' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ position: 'relative' }}>
            <span style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', fontSize: 15, opacity: 0.4 }}>🔍</span>
            <input
              autoFocus
              value={searchVal}
              onChange={e => setSearchVal(e.target.value)}
              placeholder="Kullanıcı adı ile ara…"
              style={{
                width: '100%', padding: '11px 14px 11px 36px', boxSizing: 'border-box',
                borderRadius: 13, border: '1px solid rgba(255,255,255,0.1)',
                background: 'rgba(255,255,255,0.04)', color: '#e2e8f0',
                fontSize: 13, outline: 'none',
              }}
            />
            {searching && (
              <div style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', width: 14, height: 14, borderRadius: '50%', border: '2px solid rgba(124,58,237,0.2)', borderTopColor: '#7c3aed', animation: 'spin 0.7s linear infinite' }} />
            )}
          </div>
          <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>

          {searchVal.trim().length >= 2 && !searching && searchResults.length === 0 && (
            <p style={{ textAlign: 'center', fontSize: 13, color: '#475569', padding: '20px 0' }}>Kullanıcı bulunamadı.</p>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {searchResults.map(player => (
              <PlayerCard
                key={player.id}
                player={player}
                myUid={user.uid}
                myDoc={liveDoc}
                incomingRequests={incomingRequests}
                outgoingRequests={outgoingRequests}
                onAction={handleAction}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}