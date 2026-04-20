/**
 * Room.jsx — Çift avatar düzenleme odası
 *
 * Firestore şeması:
 *   rooms/{roomId}
 *     ownerId, ownerName, participantId?, participantName?
 *     isActive, isPrivate, passwordHash?
 *     invites: { [uid]: { invitedAt, inviterUid } }
 *     createdAt, lastActivity
 *
 *   rooms/{roomId}/messages/{msgId}
 *     uid, displayName, text, createdAt
 *
 *   rooms/{roomId}/presence/{uid}
 *     online, lastSeen
 *
 *   rooms/{roomId}/equipped/{uid}
 *     ...equippedItems   (anlık equipped paylaşımı — user profiline YAZILMAZ)
 *
 *   rooms/{roomId}/ratings/{uid}
 *     ratings: [{raterUid, score, equippedSnapshot, createdAt}]
 */

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  collection, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc,
  onSnapshot, query, orderBy, serverTimestamp, where, getDocs, limit,
  runTransaction,
} from 'firebase/firestore';
import { db } from './firebase';
import { useAuth } from './App';
import AvatarRender from './AvatarRender';
import { WardrobeEditor, useFavorites } from './Wardrobe';
import { loadItems } from './ItemCache';
import {
  buildSlugMap, buildBodyPaintSlugMap, buildBodyPaintIdMap,
  groupItemsByType, getThumbnailUrl,
  DEFAULT_EQUIPPED, SKIN_COLORS, SKIN_COLOR_HEX, SLOTS, RARITY_COLOR,
} from './utils';

// ── guard helper ───────────────────────────────────────────────
function guardedSnapshot(buildQuery, onData, onErr) {
  let unsub = null; let cancelled = false;
  const t = setTimeout(() => {
    if (cancelled) return;
    unsub = onSnapshot(buildQuery(), onData, onErr || (() => {}));
  }, 0);
  return () => { cancelled = true; clearTimeout(t); if (unsub) unsub(); };
}

// ── Sabitler ───────────────────────────────────────────────────
const ROOM_COST = 10;
const ROOM_COST_PRIVATE = 25;
const AFK_MS = 3 * 60 * 1000;
const HEARTBEAT_MS = 20000;

function timeAgo(ts) {
  if (!ts) return '';
  const diff = Date.now() - (ts.toMillis ? ts.toMillis() : ts);
  if (diff < 60000) return 'Az önce';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} dk`;
  return `${Math.floor(diff / 3600000)} sa`;
}

function hashPassword(pw) {
  let h = 0;
  for (let i = 0; i < pw.length; i++) {
    h = (Math.imul(31, h) + pw.charCodeAt(i)) | 0;
  }
  return h.toString(16);
}

// ── Toast ──────────────────────────────────────────────────────
function Toast({ msg, ok }) {
  return (
    <div style={{
      position: 'fixed', top: 70, left: '50%', transform: 'translateX(-50%)',
      zIndex: 9999, padding: '10px 20px', borderRadius: 14,
      background: ok ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)',
      border: `1px solid ${ok ? 'rgba(34,197,94,0.4)' : 'rgba(239,68,68,0.4)'}`,
      color: ok ? '#4ade80' : '#f87171',
      fontSize: 13, fontWeight: 600, pointerEvents: 'none',
      whiteSpace: 'nowrap', boxShadow: '0 4px 20px rgba(0,0,0,0.4)',
    }}>{msg}</div>
  );
}

// ── Oda Oluşturma Modalı ──────────────────────────────────────
function CreateRoomModal({ onClose, onCreated, coins, userDoc, user }) {
  const [isPrivate, setIsPrivate] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const cost = isPrivate ? ROOM_COST_PRIVATE : ROOM_COST;
  const canAfford = (coins ?? 0) >= cost;

  const create = async () => {
    if (!canAfford) { setErr(`Yetersiz altın (${cost} 🪙 gerekli)`); return; }
    if (isPrivate && password.trim().length < 4) { setErr('Şifre en az 4 karakter olmalı'); return; }
    setBusy(true);
    try {
      const roomRef = await addDoc(collection(db, 'rooms'), {
        ownerId:       user.uid,
        ownerName:     userDoc?.displayName || `user#${user.uid.slice(-4)}`,
        participantId:   null,
        participantName: null,
        isActive:   true,
        isPrivate,
        passwordHash: isPrivate ? hashPassword(password.trim()) : null,
        type:       'design',
        createdAt:  serverTimestamp(),
        lastActivity: serverTimestamp(),
      });
      await updateDoc(doc(db, 'users', user.uid), { coins: (coins ?? 0) - cost });
      onCreated(roomRef.id);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 9000, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(6px)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
      <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 420, background: '#13131f', borderRadius: '20px 20px 0 0', border: '1px solid rgba(255,255,255,0.1)', padding: '28px 24px 40px', display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.15)', margin: '0 auto -8px' }} />
        <p style={{ fontSize: 18, fontWeight: 800, color: '#e2e8f0', textAlign: 'center' }}>🎨 Oda Kur</p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {[
            { val: false, label: 'Açık Oda', desc: `${ROOM_COST} 🪙`, icon: '🌐' },
            { val: true,  label: 'Şifreli Oda', desc: `${ROOM_COST_PRIVATE} 🪙`, icon: '🔒' },
          ].map(opt => (
            <button key={String(opt.val)} onClick={() => setIsPrivate(opt.val)}
              style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '13px 16px', borderRadius: 14, border: `2px solid ${isPrivate === opt.val ? '#7c3aed' : 'rgba(255,255,255,0.08)'}`, background: isPrivate === opt.val ? 'rgba(124,58,237,0.15)' : 'rgba(255,255,255,0.03)', cursor: 'pointer', textAlign: 'left' }}>
              <span style={{ fontSize: 22 }}>{opt.icon}</span>
              <div style={{ flex: 1 }}>
                <p style={{ fontSize: 13, fontWeight: 700, color: '#e2e8f0' }}>{opt.label}</p>
              </div>
              <span style={{ fontSize: 13, fontWeight: 700, color: '#fbbf24' }}>{opt.desc}</span>
            </button>
          ))}
        </div>

        {isPrivate && (
          <input
            value={password}
            onChange={e => { setPassword(e.target.value); setErr(''); }}
            placeholder="Şifre (min 4 karakter)"
            type="password"
            style={{ padding: '12px 14px', borderRadius: 12, border: `1.5px solid ${err ? 'rgba(239,68,68,0.5)' : 'rgba(255,255,255,0.12)'}`, background: 'rgba(255,255,255,0.04)', color: '#e2e8f0', fontSize: 14, outline: 'none' }}
          />
        )}

        {err && <p style={{ fontSize: 12, color: '#f87171', textAlign: 'center' }}>{err}</p>}

        <div style={{ background: 'rgba(234,179,8,0.08)', border: '1px solid rgba(234,179,8,0.2)', borderRadius: 12, padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 13, color: '#94a3b8' }}>Mevcut: <strong style={{ color: '#fbbf24' }}>🪙 {coins ?? 0}</strong></span>
          <span style={{ fontSize: 13, color: canAfford ? '#4ade80' : '#f87171', fontWeight: 700 }}>
            {canAfford ? `Bakiye: 🪙 ${(coins ?? 0) - cost}` : 'Yetersiz altın'}
          </span>
        </div>

        <button onClick={create} disabled={busy || !canAfford}
          style={{ padding: '14px 0', borderRadius: 14, border: 'none', background: canAfford ? 'linear-gradient(135deg,#7c3aed,#a855f7)' : 'rgba(255,255,255,0.06)', color: canAfford ? '#fff' : '#334155', fontSize: 14, fontWeight: 700, cursor: canAfford ? 'pointer' : 'default', boxShadow: canAfford ? '0 4px 18px rgba(124,58,237,0.4)' : 'none' }}>
          {busy ? 'Oluşturuluyor…' : `Odayı Kur — ${cost} 🪙`}
        </button>
      </div>
    </div>
  );
}

// ── Şifre Girme Modalı ─────────────────────────────────────────
function PasswordModal({ onClose, onSubmit }) {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 9100, background: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(6px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 340, background: '#13131f', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 20, padding: '28px 24px', display: 'flex', flexDirection: 'column', gap: 14 }}>
        <p style={{ fontSize: 16, fontWeight: 800, color: '#e2e8f0', textAlign: 'center' }}>🔒 Şifre Gir</p>
        <input value={pw} onChange={e => { setPw(e.target.value); setErr(''); }}
          type="password" placeholder="Oda şifresi"
          onKeyDown={e => e.key === 'Enter' && onSubmit(pw, setErr)}
          style={{ padding: '12px 14px', borderRadius: 12, border: `1.5px solid ${err ? 'rgba(239,68,68,0.5)' : 'rgba(255,255,255,0.12)'}`, background: 'rgba(255,255,255,0.04)', color: '#e2e8f0', fontSize: 14, outline: 'none' }}
        />
        {err && <p style={{ fontSize: 12, color: '#f87171', textAlign: 'center' }}>{err}</p>}
        <button onClick={() => onSubmit(pw, setErr)}
          style={{ padding: '12px 0', borderRadius: 12, border: 'none', background: 'linear-gradient(135deg,#7c3aed,#a855f7)', color: '#fff', fontSize: 14, fontWeight: 700, cursor: 'pointer' }}>
          Gir →
        </button>
      </div>
    </div>
  );
}

// ── RoomBanner export ──────────────────────────────────────────
export function RoomBanner({ roomId, onEnter, onLeave }) {
  return (
    <div style={{ margin: '10px 16px 0', padding: '14px 16px', borderRadius: 18, background: 'rgba(124,58,237,0.1)', border: '1px solid rgba(124,58,237,0.3)', display: 'flex', alignItems: 'center', gap: 12 }}>
      <span style={{ fontSize: 22 }}>🎨</span>
      <div style={{ flex: 1 }}>
        <p style={{ fontSize: 13, fontWeight: 700, color: '#e2e8f0', marginBottom: 2 }}>Aktif odadasın</p>
        <p style={{ fontSize: 11, color: '#a78bfa' }}>#{roomId?.slice(0, 6)}</p>
      </div>
      <button onClick={onEnter} style={{ padding: '7px 14px', borderRadius: 10, border: 'none', background: 'rgba(124,58,237,0.3)', color: '#a78bfa', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
        Geri Dön →
      </button>
      <button onClick={onLeave} style={{ padding: '7px 12px', borderRadius: 10, border: '1px solid rgba(239,68,68,0.3)', background: 'rgba(239,68,68,0.08)', color: '#f87171', fontSize: 12, cursor: 'pointer' }}>
        Çık
      </button>
    </div>
  );
}

// ── Puanlama Slider ────────────────────────────────────────────
function RatingSlider({ targetUid, targetName, roomId, myUid, targetEquipped, slugMap }) {
  const [score, setScore] = useState(5);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      const ratingRef = doc(db, 'rooms', roomId, 'ratings', targetUid);
      const snap = await getDoc(ratingRef);
      const existing = snap.exists() ? (snap.data().ratings || []) : [];
      const filtered = existing.filter(r => r.raterUid !== myUid);
      const eqSnap = targetEquipped ? { ...targetEquipped } : {};
      await setDoc(ratingRef, {
        ratings: [...filtered, { raterUid: myUid, score, equippedSnapshot: eqSnap, createdAt: Date.now() }]
      }, { merge: true });
      setSaved(true);
    } catch {}
    setBusy(false);
  };

  if (saved) return (
    <div style={{ textAlign: 'center', padding: '8px 0' }}>
      <span style={{ fontSize: 12, color: '#4ade80', fontWeight: 700 }}>✓ Puan verildi: {score}/10</span>
    </div>
  );

  return (
    <div style={{ padding: '10px 0', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <p style={{ fontSize: 11, color: '#64748b' }}>{targetName} avatarını puan ver</p>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ fontSize: 13, fontWeight: 800, color: '#a78bfa', minWidth: 28 }}>{score}</span>
        <input type="range" min={0} max={10} value={score} onChange={e => setScore(+e.target.value)}
          style={{ flex: 1, accentColor: '#7c3aed', height: 4 }} />
        <span style={{ fontSize: 10, color: '#334155' }}>10</span>
      </div>
      <button onClick={save} disabled={busy}
        style={{ padding: '8px 0', borderRadius: 10, border: 'none', background: 'rgba(124,58,237,0.2)', color: '#a78bfa', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
        {busy ? '…' : 'Puanla'}
      </button>
    </div>
  );
}

// ── Radyo Sekmesi — Yakında ────────────────────────────────────
function RadioComingSoon() {
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16, padding: '40px 24px' }}>
      <div style={{ width: 72, height: 72, borderRadius: 24, background: 'rgba(124,58,237,0.1)', border: '1px solid rgba(124,58,237,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 32 }}>
        🎵
      </div>
      <div style={{ textAlign: 'center' }}>
        <p style={{ fontSize: 13, color: '#475569', lineHeight: 1.6, maxWidth: 260 }}>
          radyoyu henüz yazamadım ikragomutanım.
        </p>
      </div>
    </div>
  );
}

// ── Puanlar Sekmesi ────────────────────────────────────────────
function RatingsTab({ roomId, ownerUid, ownerName, participantUid, participantName, slugMap, ownerEquipped, partEquipped }) {
  const [ownerRatings, setOwnerRatings] = useState([]);
  const [partRatings, setPartRatings] = useState([]);

  useEffect(() => {
    if (!roomId) return;
    const unsub1 = onSnapshot(doc(db, 'rooms', roomId, 'ratings', ownerUid), snap => {
      setOwnerRatings(snap.exists() ? (snap.data().ratings || []) : []);
    }, () => {});
    return unsub1;
  }, [roomId, ownerUid]);

  useEffect(() => {
    if (!roomId || !participantUid) return;
    const unsub2 = onSnapshot(doc(db, 'rooms', roomId, 'ratings', participantUid), snap => {
      setPartRatings(snap.exists() ? (snap.data().ratings || []) : []);
    }, () => {});
    return unsub2;
  }, [roomId, participantUid]);

  const avg = (arr) => arr.length ? (arr.reduce((s, r) => s + r.score, 0) / arr.length).toFixed(1) : '—';

  const getSnapshotThumb = (eqSnap) => {
    if (!eqSnap || !slugMap) return null;
    const prioritySlots = ['avatarClothesBodyId','avatarHatId','avatarMaskId'];
    for (const slot of prioritySlots) {
      const id = eqSnap[slot];
      if (id && slugMap[id]) return { thumb: getThumbnailUrl(slugMap[id]), slug: slugMap[id], id };
    }
    for (const [slot, id] of Object.entries(eqSnap)) {
      if (id && slugMap[id]) return { thumb: getThumbnailUrl(slugMap[id]), slug: slugMap[id], id };
    }
    return null;
  };

  const RatingCard = ({ rating, raterName }) => {
    const snap = rating.equippedSnapshot;
    const thumbInfo = getSnapshotThumb(snap);
    const scoreColor = rating.score >= 8 ? '#4ade80' : rating.score >= 5 ? '#fbbf24' : '#f87171';
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderRadius: 13, background: 'rgba(255,255,255,0.025)', border: '1px solid rgba(255,255,255,0.07)', marginBottom: 7 }}>
        <div style={{ width: 44, height: 44, borderRadius: 10, background: 'rgba(124,58,237,0.1)', border: '1px solid rgba(124,58,237,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, overflow: 'hidden' }}>
          {thumbInfo
            ? <img src={thumbInfo.thumb} alt="" style={{ width: '85%', height: '85%', objectFit: 'contain' }} />
            : <span style={{ fontSize: 18, opacity: 0.3 }}>🎭</span>
          }
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <p style={{ fontSize: 10, fontWeight: 700, color: '#64748b', marginBottom: 2 }}>{raterName} puanladı</p>
          {thumbInfo && (
            <p style={{ fontSize: 9, color: '#334155', fontFamily: 'monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{thumbInfo.slug}</p>
          )}
        </div>
        <div style={{ textAlign: 'center', flexShrink: 0 }}>
          <p style={{ fontSize: 20, fontWeight: 800, color: scoreColor, lineHeight: 1 }}>{rating.score}</p>
          <p style={{ fontSize: 8, color: '#334155' }}>/10</p>
        </div>
      </div>
    );
  };

  const PersonBlock = ({ name, ratings }) => (
    <div style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <p style={{ fontSize: 12, fontWeight: 700, color: '#e2e8f0' }}>{name}</p>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'rgba(124,58,237,0.1)', border: '1px solid rgba(124,58,237,0.25)', borderRadius: 20, padding: '3px 10px' }}>
          <span style={{ fontSize: 13 }}>⭐</span>
          <span style={{ fontSize: 14, fontWeight: 800, color: '#a78bfa' }}>{avg(ratings)}</span>
        </div>
      </div>
      {ratings.length === 0
        ? <p style={{ fontSize: 11, color: '#334155', textAlign: 'center', padding: '12px 0' }}>Henüz puan yok</p>
        : ratings.map((r, i) => {
          const raterName = r.raterUid === ownerUid ? ownerName : (participantName || 'Katılımcı');
          return <RatingCard key={i} rating={r} raterName={raterName} />;
        })
      }
    </div>
  );

  return (
    <div style={{ padding: '12px 14px', overflowY: 'auto', flex: 1 }}>
      <PersonBlock name={ownerName} ratings={ownerRatings} />
      {participantUid && <PersonBlock name={participantName || 'Katılımcı'} ratings={partRatings} />}
    </div>
  );
}

// ── Sohbet Sekmesi ─────────────────────────────────────────────
function ChatTab({ roomId, myUid, myName, otherOnline }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const bottomRef = useRef(null);

  useEffect(() => {
    if (!roomId) return;
    return guardedSnapshot(
      () => query(collection(db, 'rooms', roomId, 'messages'), orderBy('createdAt', 'asc'), limit(100)),
      snap => {
        setMessages(snap.docs.map(d => ({ id: d.id, ...d.data() })));
        setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);
      },
    );
  }, [roomId]);

  const send = async () => {
    const text = input.trim();
    if (!text || text.length > 300) return;
    setInput('');
    try {
      await addDoc(collection(db, 'rooms', roomId, 'messages'), {
        uid: myUid, displayName: myName, text, createdAt: serverTimestamp(),
      });
    } catch {}
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <div style={{ flex: 1, overflowY: 'auto', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        {messages.length === 0 && (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <p style={{ fontSize: 12, color: '#1e293b' }}>Henüz mesaj yok. İlk mesajı sen yaz!</p>
          </div>
        )}
        {messages.map(m => (
          <div key={m.id} style={{ display: 'flex', flexDirection: 'column', alignItems: m.uid === myUid ? 'flex-end' : 'flex-start' }}>
            <p style={{ fontSize: 9, color: '#334155', marginBottom: 2, paddingLeft: m.uid !== myUid ? 4 : 0, paddingRight: m.uid === myUid ? 4 : 0 }}>
              {m.uid !== myUid && `${m.displayName} · `}{timeAgo(m.createdAt)}
            </p>
            <div style={{
              maxWidth: '80%', padding: '8px 12px', borderRadius: m.uid === myUid ? '14px 14px 4px 14px' : '14px 14px 14px 4px',
              background: m.uid === myUid ? 'rgba(124,58,237,0.25)' : 'rgba(255,255,255,0.06)',
              border: `1px solid ${m.uid === myUid ? 'rgba(124,58,237,0.4)' : 'rgba(255,255,255,0.08)'}`,
              fontSize: 13, color: '#e2e8f0', lineHeight: 1.5, wordBreak: 'break-word',
            }}>
              {m.text}
            </div>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>
      <div style={{ padding: '8px 12px', borderTop: '1px solid rgba(255,255,255,0.06)', display: 'flex', gap: 8 }}>
        <input
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && !e.shiftKey && send()}
          placeholder="Mesaj yaz…"
          maxLength={300}
          style={{ flex: 1, padding: '9px 12px', borderRadius: 12, border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(255,255,255,0.04)', color: '#e2e8f0', fontSize: 13, outline: 'none' }}
        />
        <button onClick={send} disabled={!input.trim()}
          style={{ padding: '9px 14px', borderRadius: 12, border: 'none', background: input.trim() ? '#7c3aed' : 'rgba(255,255,255,0.05)', color: input.trim() ? '#fff' : '#334155', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
          →
        </button>
      </div>
    </div>
  );
}

// ── Oda Yönetim Sekmesi ───────────────────────────────────────
function RoomAdminTab({ roomId, roomData, myUid, myName, onClose }) {
  const [busy, setBusy] = useState(false);
  const [friends, setFriends] = useState([]);
  const [inviting, setInviting] = useState(null);
  const [inviteMsg, setInviteMsg] = useState(null);

  useEffect(() => {
    if (!myUid) return;
    const unsub = onSnapshot(doc(db, 'users', myUid), snap => {
      if (!snap.exists()) return;
      const d = snap.data();
      const friendIds = d.friends || [];
      if (!friendIds.length) { setFriends([]); return; }
      Promise.all(
        friendIds.map(fid => getDoc(doc(db, 'users', fid)).then(s => s.exists() ? { uid: fid, name: s.data().displayName || `user#${fid.slice(-4)}` } : null))
      ).then(res => setFriends(res.filter(Boolean)));
    }, () => {});
    return unsub;
  }, [myUid]);

  const sendInvite = async (friendUid) => {
    setInviting(friendUid);
    try {
      const inviteId = `${roomId}_${friendUid}`;
      await setDoc(doc(db, 'roomInvites', inviteId), {
        invitedUid: friendUid,
        inviterUid: myUid,
        inviterName: myName,
        roomId,
        accepted: false,
        invitedAt: serverTimestamp(),
      });
      setInviteMsg({ uid: friendUid, ok: true });
    } catch {
      setInviteMsg({ uid: friendUid, ok: false });
    }
    setInviting(null);
    setTimeout(() => setInviteMsg(null), 3000);
  };

  const kickParticipant = async () => {
    if (!roomData?.participantId) return;
    setBusy(true);
    try {
      await updateDoc(doc(db, 'rooms', roomId), { participantId: null, participantName: null });
      await addDoc(collection(db, 'rooms', roomId, 'messages'), {
        uid: 'system', displayName: 'Sistem',
        text: `${roomData.participantName || 'Katılımcı'} odadan çıkarıldı.`,
        createdAt: serverTimestamp(),
      });
    } catch {}
    setBusy(false);
  };

  const closeRoom = async () => {
    setBusy(true);
    try {
      await updateDoc(doc(db, 'rooms', roomId), { isActive: false });
      onClose();
    } catch {}
    setBusy(false);
  };

  return (
    <div style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: 12, overflowY: 'auto', flex: 1 }}>
      <p style={{ fontSize: 11, fontWeight: 700, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.1em' }}>Oda Yönetimi</p>

      <div style={{ background: 'rgba(124,58,237,0.05)', border: '1px solid rgba(124,58,237,0.2)', borderRadius: 14, padding: '12px 14px' }}>
        <p style={{ fontSize: 11, fontWeight: 700, color: '#a78bfa', marginBottom: 10 }}>👫 Arkadaş Davet Et</p>
        {friends.length === 0
          ? <p style={{ fontSize: 11, color: '#334155' }}>Arkadaş listeniz boş</p>
          : friends.map(f => (
            <div key={f.uid} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 7 }}>
              <span style={{ flex: 1, fontSize: 12, color: '#e2e8f0', fontWeight: 600 }}>{f.name}</span>
              {inviteMsg?.uid === f.uid ? (
                <span style={{ fontSize: 11, color: inviteMsg.ok ? '#4ade80' : '#f87171', fontWeight: 700 }}>
                  {inviteMsg.ok ? '✓ Gönderildi' : '✗ Hata'}
                </span>
              ) : (
                <button onClick={() => sendInvite(f.uid)} disabled={inviting === f.uid}
                  style={{ padding: '5px 12px', borderRadius: 9, border: 'none', background: 'rgba(124,58,237,0.25)', color: '#a78bfa', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
                  {inviting === f.uid ? '…' : '📨 Davet'}
                </button>
              )}
            </div>
          ))
        }
      </div>

      <div style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.07)', borderRadius: 14, padding: '12px 14px' }}>
        <p style={{ fontSize: 12, color: '#94a3b8', marginBottom: 8 }}>
          Katılımcı: <strong style={{ color: '#e2e8f0' }}>{roomData?.participantName || 'Yok'}</strong>
        </p>
        {roomData?.participantId && (
          <button onClick={kickParticipant} disabled={busy}
            style={{ padding: '8px 16px', borderRadius: 10, border: '1px solid rgba(239,68,68,0.3)', background: 'rgba(239,68,68,0.08)', color: '#f87171', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
            {busy ? '…' : '👢 Kullanıcıyı At'}
          </button>
        )}
      </div>

      <div style={{ background: 'rgba(239,68,68,0.05)', border: '1px solid rgba(239,68,68,0.2)', borderRadius: 14, padding: '12px 14px' }}>
        <p style={{ fontSize: 12, color: '#f87171', marginBottom: 8 }}>Odayı kalıcı olarak kapat:</p>
        <button onClick={closeRoom} disabled={busy}
          style={{ padding: '10px 0', width: '100%', borderRadius: 10, border: 'none', background: 'rgba(239,68,68,0.15)', color: '#f87171', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
          {busy ? '…' : '🔒 Odayı Kapat'}
        </button>
      </div>
    </div>
  );
}

// ── Floating Mesaj Baloncuğu ───────────────────────────────────
function MessageBubble({ message, senderName }) {
  const [visible, setVisible] = useState(false);
  const [current, setCurrent] = useState(null);
  const timerRef = useRef(null);

  useEffect(() => {
    if (!message) return;
    setCurrent(message);
    setVisible(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setVisible(false), 3500);
    return () => clearTimeout(timerRef.current);
  }, [message?.id]);

  if (!current || !visible) return null;

  const lines = current.text.split('\n').slice(0, 4).join('\n');

  return (
    <div style={{
      position: 'fixed',
      top: '50%',
      left: '50%',
      transform: 'translate(-50%, -50%)',
      zIndex: 8000,
      padding: '10px 14px',
      borderRadius: 14,
      background: 'rgba(15,15,28,0.96)',
      border: '1px solid rgba(124,58,237,0.45)',
      fontSize: 12,
      color: '#e2e8f0',
      lineHeight: 1.5,
      wordBreak: 'break-word',
      whiteSpace: 'pre-wrap',
      boxShadow: '0 6px 28px rgba(0,0,0,0.6)',
      maxWidth: 240,
      textAlign: 'center',
      pointerEvents: 'none',
      animation: 'bubbleIn 0.2s ease',
    }}>
      <style>{`@keyframes bubbleIn{from{opacity:0;transform:translate(-50%,-46%)}to{opacity:1;transform:translate(-50%,-50%)}}`}</style>
      {senderName && <p style={{ fontSize: 9, color: '#a78bfa', fontWeight: 700, marginBottom: 4 }}>{senderName}</p>}
      {lines}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════
// ANA ROOM BİLEŞENİ
// ════════════════════════════════════════════════════════════════
export default function Room() {
  const { user, userDoc, setView, VIEWS, itemsVersion, refreshUserDoc } = useAuth();
  const { isFav, toggleFav, getFavIds } = useFavorites(user);

  const [typeGroups, setTypeGroups] = useState({});
  const [slugMap, setSlugMap] = useState({});
  const [bpSlugMap, setBpSlugMap] = useState({});
  const [bpIdMap, setBpIdMap] = useState({});
  const [backgrounds, setBackgrounds] = useState([]);
  const [itemsReady, setItemsReady] = useState(false);

  const [activeRoomId, setActiveRoomId] = useState(() => sessionStorage.getItem('ww_room') || null);
  const [roomData, setRoomData] = useState(null);
  const [roomLoading, setRoomLoading] = useState(false);

  const equippedInitRef = useRef(false);
  const [myEquipped, setMyEquipped] = useState(() => ({ ...DEFAULT_EQUIPPED, ...(userDoc?.equippedItems || {}) }));
  const [otherEquipped, setOtherEquipped] = useState({ ...DEFAULT_EQUIPPED });

  useEffect(() => {
    if (equippedInitRef.current) return;
    if (userDoc?.equippedItems) {
      setMyEquipped({ ...DEFAULT_EQUIPPED, ...userDoc.equippedItems });
      equippedInitRef.current = true;
    }
  }, [userDoc?.equippedItems]);

  const [myOnline, setMyOnline] = useState(true);
  const [otherOnline, setOtherOnline] = useState(false);
  const [otherLastSeen, setOtherLastSeen] = useState(null);

  const [tab, setTab] = useState('items');
  const setTabAndRef = (t) => { setTab(t); tabRef.current = t; };
  const [focusedSide, setFocusedSide] = useState('me');
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [pwModalOpen, setPwModalOpen] = useState(false);
  const [joiningRoomId, setJoiningRoomId] = useState(null);
  const [toast, setToast] = useState(null);
  const [publicRooms, setPublicRooms] = useState([]);
  const [unreadChat, setUnreadChat] = useState(0);
  const [lastChatMsg, setLastChatMsg] = useState(null);
  const [lastMsgBubbles, setLastMsgBubbles] = useState({ owner: null, participant: null });
  const lastSeenMsgIdRef = useRef(null);
  const tabRef = useRef('items');
  const showBubbles = userDoc?.showMessageBubbles !== false;

  const heartbeatRef = useRef(null);
  const afkTimerRef = useRef(null);
  const lastActivityRef = useRef(Date.now());

  const isOwner = roomData?.ownerId === user?.uid;
  const isParticipant = roomData?.participantId === user?.uid;
  const inRoom = !!(activeRoomId && (isOwner || isParticipant));
  const otherUid = isOwner ? roomData?.participantId : roomData?.ownerId;
  const otherName = isOwner ? roomData?.participantName : roomData?.ownerName;
  const myName = userDoc?.displayName || `user#${user?.uid?.slice(-4)}`;

  const showToast = useCallback((msg, ok = true) => {
    setToast({ msg, ok });
    setTimeout(() => setToast(null), 3500);
  }, []);

  // Items yükle
  useEffect(() => {
    loadItems(() => {}, itemsVersion).then(({ avatarItems, bodyPaints, backgrounds: bgs }) => {
      setSlugMap(buildSlugMap(avatarItems));
      setBpSlugMap(buildBodyPaintSlugMap(bodyPaints));
      setBpIdMap(buildBodyPaintIdMap(bodyPaints));
      setTypeGroups(groupItemsByType(avatarItems));
      setBackgrounds(bgs || []);
      setItemsReady(true);
    }).catch(() => {});
  }, [itemsVersion]);

  // Açık odaları dinle
  useEffect(() => {
    if (inRoom) return;
    let unsub = null; let cancelled = false;
    const t = setTimeout(() => {
      if (cancelled) return;
      const q = query(collection(db, 'rooms'), where('isActive', '==', true), limit(30));
      unsub = onSnapshot(q, snap => {
        const all = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        setPublicRooms(all.filter(r => !r.participantId).sort((a, b) => {
          const at = a.createdAt?.toMillis?.() ?? 0;
          const bt = b.createdAt?.toMillis?.() ?? 0;
          return bt - at;
        }));
      }, (err) => { console.warn('rooms listener:', err.message); });
    }, 0);
    return () => { cancelled = true; clearTimeout(t); if (unsub) unsub(); };
  }, [inRoom]);

  // Oda verisini dinle
  useEffect(() => {
    if (!activeRoomId) { setRoomData(null); return; }
    return guardedSnapshot(
      () => doc(db, 'rooms', activeRoomId),
      snap => {
        if (!snap.exists() || !snap.data().isActive) {
          sessionStorage.removeItem('ww_room');
          sessionStorage.removeItem('ww_join_room');
          equippedInitRef.current = false;
          setActiveRoomId(null);
          setRoomData(null);
          showToast('Oda kapandı', false);
          setView(VIEWS.HOME);
          return;
        }
        setRoomData({ id: snap.id, ...snap.data() });
      },
    );
  }, [activeRoomId]);

  // Karşı tarafın equipped'ını dinle
  useEffect(() => {
    if (!activeRoomId || !otherUid) {
      setOtherEquipped({ ...DEFAULT_EQUIPPED });
      setOtherOnline(false);
      return;
    }
    return guardedSnapshot(
      () => doc(db, 'rooms', activeRoomId, 'equipped', otherUid),
      snap => {
        if (snap.exists()) setOtherEquipped({ ...DEFAULT_EQUIPPED, ...snap.data() });
        else setOtherEquipped({ ...DEFAULT_EQUIPPED });
      },
    );
  }, [activeRoomId, otherUid]);

  // Karşı tarafın presence'ını dinle
  useEffect(() => {
    if (!activeRoomId || !otherUid) return;
    return guardedSnapshot(
      () => doc(db, 'rooms', activeRoomId, 'presence', otherUid),
      snap => {
        if (snap.exists()) {
          const d = snap.data();
          setOtherOnline(d.online === true);
          setOtherLastSeen(d.lastSeen);
          if (d.lastSeen) {
            const diff = Date.now() - (d.lastSeen.toMillis ? d.lastSeen.toMillis() : d.lastSeen);
            if (diff > AFK_MS) setOtherOnline(false);
          }
        }
      },
    );
  }, [activeRoomId, otherUid]);

  // Son sohbet mesajını dinle
  useEffect(() => {
    if (!activeRoomId) return;
    return guardedSnapshot(
      () => query(collection(db, 'rooms', activeRoomId, 'messages'), orderBy('createdAt', 'desc'), limit(1)),
      snap => {
        if (!snap.empty) {
          const msg = { id: snap.docs[0].id, ...snap.docs[0].data() };
          if (msg.id === lastSeenMsgIdRef.current) return;
          lastSeenMsgIdRef.current = msg.id;
          setLastChatMsg(msg);
          if (msg.uid !== 'system') {
            setLastMsgBubbles(p => ({
              ...p,
              owner: msg.uid === roomData?.ownerId ? msg : p.owner,
              participant: msg.uid === roomData?.participantId ? msg : p.participant,
            }));
          }
          if (tabRef.current !== 'chat' && msg.uid !== user?.uid && msg.uid !== 'system') {
            setUnreadChat(p => p + 1);
          }
        }
      },
    );
  }, [activeRoomId]);

  // Heartbeat
  useEffect(() => {
    if (!activeRoomId || !user?.uid) return;
    const writePresence = async (online = true) => {
      try {
        await setDoc(doc(db, 'rooms', activeRoomId, 'presence', user.uid), {
          online, lastSeen: serverTimestamp(),
        }, { merge: true });
      } catch {}
    };
    writePresence(true);
    heartbeatRef.current = setInterval(() => writePresence(true), HEARTBEAT_MS);

    const onBlur = () => writePresence(false);
    const onFocus = () => writePresence(true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);

    return () => {
      clearInterval(heartbeatRef.current);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      writePresence(false);
    };
  }, [activeRoomId, user?.uid]);

  // AFK
  useEffect(() => {
    if (!activeRoomId) return;
    const resetAfk = () => { lastActivityRef.current = Date.now(); };
    const checkAfk = async () => {
      if (Date.now() - lastActivityRef.current > AFK_MS) {
        await leaveRoom();
        showToast('3 dakika hareketsizlik nedeniyle odadan çıkarıldınız', false);
      }
    };
    window.addEventListener('mousemove', resetAfk);
    window.addEventListener('keydown', resetAfk);
    window.addEventListener('touchstart', resetAfk);
    afkTimerRef.current = setInterval(checkAfk, 30000);
    return () => {
      clearInterval(afkTimerRef.current);
      window.removeEventListener('mousemove', resetAfk);
      window.removeEventListener('keydown', resetAfk);
      window.removeEventListener('touchstart', resetAfk);
    };
  }, [activeRoomId]);

  // Kendi equipped'ını odaya yaz
  const writeMyEquipped = useCallback(async (eq) => {
    if (!activeRoomId || !user?.uid) return;
    try {
      await setDoc(doc(db, 'rooms', activeRoomId, 'equipped', user.uid), eq, { merge: true });
    } catch {}
  }, [activeRoomId, user?.uid]);

  const handleMyEquippedChange = useCallback((eq) => {
    setMyEquipped(eq);
    writeMyEquipped(eq);
  }, [writeMyEquipped]);

  // Oda oluştur
  const handleRoomCreated = async (roomId) => {
    setCreateModalOpen(false);
    sessionStorage.setItem('ww_room', roomId);
    setActiveRoomId(roomId);
    await setDoc(doc(db, 'rooms', roomId, 'equipped', user.uid), myEquipped, { merge: true });
    await refreshUserDoc();
    showToast('Oda oluşturuldu! 🎨');
  };

  // Odaya katıl
  const joinRoom = async (room, passwordInput = null) => {
    if (!user) return;
    if (room.ownerId === user.uid) {
      sessionStorage.setItem('ww_room', room.id);
      setActiveRoomId(room.id);
      return;
    }
    if (room.isPrivate) {
      if (!passwordInput) { setJoiningRoomId(room.id); setPwModalOpen(true); return; }
      if (hashPassword(passwordInput) !== room.passwordHash) return 'wrong';
    }
    try {
      const roomRef = doc(db, 'rooms', room.id);
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(roomRef);
        if (!snap.exists() || !snap.data().isActive) throw new Error('Oda mevcut değil');
        if (snap.data().participantId) throw new Error('ODA_DOLU');
        tx.update(roomRef, {
          participantId:   user.uid,
          participantName: myName,
          joinedAt:        serverTimestamp(),
        });
      });
      await setDoc(doc(db, 'rooms', room.id, 'equipped', user.uid), myEquipped, { merge: true });
      sessionStorage.setItem('ww_room', room.id);
      setActiveRoomId(room.id);
      showToast('Odaya katıldın! 🎨');
    } catch (e) {
      if (e.message === 'ODA_DOLU') showToast('Oda doldu, başka birisi girdi 😔', false);
      else showToast(e.message, false);
    }
  };

  // Home'dan gelen oda katılma isteği
  useEffect(() => {
    const joinId = sessionStorage.getItem('ww_join_room');
    if (inRoom) return;
    if (!joinId) return;
    if (!user) return;
    sessionStorage.removeItem('ww_join_room');
    getDoc(doc(db, 'rooms', joinId)).then(snap => {
      if (!snap.exists() || !snap.data().isActive) { showToast('Oda artık mevcut değil', false); return; }
      joinRoom({ id: snap.id, ...snap.data() });
    }).catch(() => {});
  }, [user, inRoom]);

  // Odadan çık
  const leaveRoom = useCallback(async () => {
    if (!activeRoomId || !user?.uid) return;
    try {
      const snap = await getDoc(doc(db, 'rooms', activeRoomId));
      if (!snap.exists()) { sessionStorage.removeItem('ww_room'); setActiveRoomId(null); setView(VIEWS.HOME); return; }
      const d = snap.data();
      if (d.ownerId === user.uid) {
        if (d.participantId) {
          await updateDoc(doc(db, 'rooms', activeRoomId), {
            ownerId: d.participantId,
            ownerName: d.participantName,
            participantId: null,
            participantName: null,
          });
          await addDoc(collection(db, 'rooms', activeRoomId, 'messages'), {
            uid: 'system', displayName: 'Sistem',
            text: `${myName} odayı terk etti. Yeni kurucu: ${d.participantName}`,
            createdAt: serverTimestamp(),
          });
        } else {
          await updateDoc(doc(db, 'rooms', activeRoomId), { isActive: false });
        }
      } else {
        await updateDoc(doc(db, 'rooms', activeRoomId), { participantId: null, participantName: null });
        await addDoc(collection(db, 'rooms', activeRoomId, 'messages'), {
          uid: 'system', displayName: 'Sistem',
          text: `${myName} odayı terk etti.`,
          createdAt: serverTimestamp(),
        });
      }
      await setDoc(doc(db, 'rooms', activeRoomId, 'presence', user.uid), { online: false, lastSeen: serverTimestamp() }, { merge: true });
      await deleteDoc(doc(db, 'rooms', activeRoomId, 'equipped', user.uid));
    } catch {}
    sessionStorage.removeItem('ww_room');
    sessionStorage.removeItem('ww_join_room');
    equippedInitRef.current = false;
    setActiveRoomId(null);
    setRoomData(null);
    setView(VIEWS.HOME);
  }, [activeRoomId, user?.uid, myName, setView, VIEWS]);

  // ── Oda listesi ekranı ────────────────────────────────────────
  if (!inRoom || !activeRoomId) {
    return (
      <div style={{ minHeight: '100dvh', background: '#030712', display: 'flex', flexDirection: 'column', color: '#e2e8f0' }}>
        {toast && <Toast {...toast} />}
        {createModalOpen && (
          <CreateRoomModal
            onClose={() => setCreateModalOpen(false)}
            onCreated={handleRoomCreated}
            coins={userDoc?.coins ?? 0}
            userDoc={userDoc}
            user={user}
          />
        )}
        {pwModalOpen && (
          <PasswordModal
            onClose={() => { setPwModalOpen(false); setJoiningRoomId(null); }}
            onSubmit={async (pw, setErr) => {
              const room = publicRooms.find(r => r.id === joiningRoomId);
              if (!room) return;
              const result = await joinRoom(room, pw);
              if (result === 'wrong') setErr('Yanlış şifre');
              else setPwModalOpen(false);
            }}
          />
        )}
        <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
        <div style={{ padding: '14px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid rgba(255,255,255,0.06)', flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 20 }}>🚪</span>
            <p style={{ fontSize: 16, fontWeight: 800, color: '#e2e8f0' }}>Odalar</p>
          </div>
          <button onClick={() => setCreateModalOpen(true)} style={{ padding: '8px 16px', borderRadius: 12, border: 'none', background: 'linear-gradient(135deg,#7c3aed,#a855f7)', color: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>+ Oda Kur</button>
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: '14px 16px' }}>
          {publicRooms.length === 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, paddingTop: 60, opacity: 0.45 }}>
              <span style={{ fontSize: 40 }}>🚪</span>
              <p style={{ fontSize: 13, color: '#334155', textAlign: 'center' }}>Açık oda yok. İlk odayı sen kur!</p>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {publicRooms.map(r => {
                const tc = { design: '#7c3aed', radio: '#f59e0b', both: '#06b6d4' };
                const t = r.type || 'design';
                return (
                  <div key={r.id} onClick={() => joinRoom(r)}
                    style={{ padding: '12px 14px', borderRadius: 16, background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.07)', display: 'flex', alignItems: 'center', gap: 11, cursor: 'pointer', transition: 'border-color 0.15s' }}
                    onMouseEnter={e => e.currentTarget.style.borderColor = 'rgba(124,58,237,0.35)'}
                    onMouseLeave={e => e.currentTarget.style.borderColor = 'rgba(255,255,255,0.07)'}>
                    <div style={{ width: 38, height: 38, borderRadius: 10, background: `${tc[t]}18`, border: `1px solid ${tc[t]}30`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 17, flexShrink: 0 }}>
                      {t === 'design' ? '🎨' : t === 'radio' ? '🎵' : '🎭'}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{ fontSize: 13, fontWeight: 700, color: '#e2e8f0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginBottom: 2 }}>
                        {r.ownerName || `Oda #${r.id?.slice(0, 6)}`}
                      </p>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <div style={{ width: 6, height: 6, borderRadius: '50%', background: '#4ade80' }} />
                        <span style={{ fontSize: 10, color: '#475569' }}>Açık</span>
                        {r.isPrivate && <span style={{ fontSize: 9, padding: '1px 6px', borderRadius: 20, background: 'rgba(100,116,139,0.15)', color: '#64748b' }}>🔒</span>}
                      </div>
                    </div>
                    <span style={{ fontSize: 11, color: '#a78bfa', fontWeight: 700 }}>Katıl →</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  // ── Oda içi render ────────────────────────────────────────────
  const ownerEquipped = isOwner ? myEquipped : otherEquipped;
  const partEquipped  = isOwner ? otherEquipped : myEquipped;
  const ownerName     = roomData?.ownerName || 'Kurucu';
  const partName      = roomData?.participantName || (otherUid ? '...' : 'Bekleniyor');
  const waitingForOther = !otherUid;
  const otherOnlineDot = otherOnline;

  const myEq    = { ...myEquipped, gravestoneId: null };
  const otherEq = { ...otherEquipped, gravestoneId: null };
  const bigEq   = focusedSide === 'me' ? myEq : otherEq;
  const bigName  = focusedSide === 'me' ? (isOwner ? ownerName : partName) : (isOwner ? partName : ownerName);
  const bigOnline = focusedSide === 'me' ? true : otherOnlineDot;
  const smallEq  = focusedSide === 'me' ? otherEq : myEq;
  const smallName = focusedSide === 'me' ? (isOwner ? partName : ownerName) : (isOwner ? ownerName : partName);

  const amIOwner = !!roomData && roomData.ownerId === user?.uid;

  const tabs = [
    { id: 'items',   label: 'İtemler' },
    { id: 'chat',    label: unreadChat > 0 ? `Sohbet (${unreadChat})` : 'Sohbet' },
    { id: 'radio',   label: '🎵 Radyo' },
    { id: 'ratings', label: 'Puanlar' },
    ...(amIOwner ? [{ id: 'roomadmin', label: '⚙️ Oda' }] : []),
  ];

  return (
    <div style={{ height: '100dvh', display: 'flex', flexDirection: 'column', background: '#07070f', overflow: 'hidden' }}>
      {toast && <Toast {...toast} />}

      {/* Avatar alanı */}
      <div style={{ flexShrink: 0, height: 220, background: '#0a0a14', position: 'relative', overflow: 'hidden' }}>
        {/* Büyük avatar */}
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'flex-end', justifyContent: 'center', paddingBottom: 0 }}>
          <AvatarRender equippedItems={bigEq} slugMap={slugMap} size={180} />
        </div>
        {/* İsim + online */}
        <div style={{ position: 'absolute', top: 8, left: 12, display: 'flex', alignItems: 'center', gap: 5 }}>
          <div style={{ width: 7, height: 7, borderRadius: '50%', background: bigOnline ? '#4ade80' : '#ef4444' }} />
          <span style={{ fontSize: 11, fontWeight: 700, color: 'rgba(255,255,255,0.7)' }}>{bigName}</span>
        </div>
        {/* Mesaj baloncuğu */}
        {(() => {
          const ownerMsg = lastMsgBubbles.owner;
          const partMsg = lastMsgBubbles.participant;
          const latestMsg = (!ownerMsg && !partMsg) ? null
            : (!ownerMsg) ? partMsg
            : (!partMsg) ? ownerMsg
            : ((ownerMsg?.createdAt?.toMillis?.() ?? ownerMsg?.createdAt ?? 0) >= (partMsg?.createdAt?.toMillis?.() ?? partMsg?.createdAt ?? 0) ? ownerMsg : partMsg);
          const senderName = latestMsg?.uid === roomData?.ownerId ? roomData?.ownerName : roomData?.participantName;
          return showBubbles ? <MessageBubble message={latestMsg} senderName={senderName} /> : null;
        })()}

        {/* Küçük avatar — PiP */}
        <div onClick={() => !waitingForOther && setFocusedSide(s => s === 'me' ? 'other' : 'me')}
          style={{ position: 'absolute', bottom: 10, right: 10, width: 70, background: '#111120', borderRadius: 14, border: '2px solid rgba(255,255,255,0.15)', overflow: 'hidden', cursor: waitingForOther ? 'default' : 'pointer', boxShadow: '0 4px 16px rgba(0,0,0,0.5)', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          {waitingForOther
            ? <div style={{ height: 90, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, opacity: 0.35 }}>
                <span style={{ fontSize: 20 }}>⌛</span>
                <span style={{ fontSize: 8, color: '#475569' }}>Bekliyor</span>
              </div>
            : <AvatarRender equippedItems={smallEq} slugMap={slugMap} size={65} />
          }
          {!waitingForOther && (
            <div style={{ position: 'absolute', top: 4, left: 5, display: 'flex', alignItems: 'center', gap: 3 }}>
              <div style={{ width: 5, height: 5, borderRadius: '50%', background: otherOnlineDot ? '#4ade80' : '#ef4444' }} />
              <span style={{ fontSize: 7, fontWeight: 700, color: 'rgba(255,255,255,0.6)', maxWidth: 42, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{smallName}</span>
            </div>
          )}
        </div>

        {/* Ana Sayfa butonu */}
        <button onClick={() => setView(VIEWS.HOME)}
          style={{ position: 'absolute', top: 8, right: 10, padding: '4px 11px', borderRadius: 12, background: 'rgba(124,58,237,0.2)', border: '1px solid rgba(124,58,237,0.4)', color: '#a78bfa', fontSize: 10, fontWeight: 700, cursor: 'pointer' }}>
          🏠 Ana Sayfa
        </button>
        <span style={{ position: 'absolute', top: 32, right: 12, fontSize: 8, color: 'rgba(255,255,255,0.2)' }}>#{activeRoomId?.slice(0, 6)}</span>
      </div>

      {/* Tab bar */}
      <div style={{ display: 'flex', borderBottom: '1px solid rgba(255,255,255,0.06)', background: '#111118', flexShrink: 0, overflowX: 'auto' }}>
        {tabs.map(t => (
          <button key={t.id} onClick={() => { setTabAndRef(t.id); if (t.id === 'chat') setUnreadChat(0); }}
            style={{ flex: 1, minWidth: 60, padding: '10px 4px', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', border: 'none', background: 'none', cursor: 'pointer', whiteSpace: 'nowrap', color: tab === t.id ? '#a78bfa' : '#334155', borderBottom: tab === t.id ? '2px solid #7c3aed' : '2px solid transparent' }}>
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab içeriği */}
      <div style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        {tab === 'items' && itemsReady && (
          <div style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <WardrobeEditor
              wardrobe={{ id: 'room', name: '', equippedItems: myEquipped }}
              onBack={() => {}}
              onSave={() => {}}
              onEquippedChange={handleMyEquippedChange}
              slugMap={slugMap}
              bpSlugMap={bpSlugMap}
              bpIdMap={bpIdMap}
              typeGroups={typeGroups}
              backgrounds={backgrounds}
              itemsVersion={itemsVersion}
              user={user}
              isFav={isFav}
              toggleFav={toggleFav}
              getFavIds={getFavIds}
              roomMode={true}
            />
          </div>
        )}

        {tab === 'items' && !itemsReady && (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, color: '#334155' }}>
            <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
            <div style={{ width: 20, height: 20, borderRadius: '50%', border: '2px solid rgba(124,58,237,0.2)', borderTopColor: '#7c3aed', animation: 'spin 0.8s linear infinite' }} />
            <span style={{ fontSize: 13 }}>İtemler yükleniyor…</span>
          </div>
        )}

        {tab === 'chat' && (
          <ChatTab
            roomId={activeRoomId}
            myUid={user?.uid}
            myName={myName}
            otherOnline={otherOnline}
          />
        )}

        {/* Radyo — Yakında */}
        {tab === 'radio' && <RadioComingSoon />}

        {tab === 'ratings' && (
          <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
            {otherUid && (
              <div style={{ margin: '12px 14px 0', background: 'rgba(124,58,237,0.07)', border: '1px solid rgba(124,58,237,0.2)', borderRadius: 14, padding: '12px 14px' }}>
                <RatingSlider targetUid={otherUid} targetName={otherName || 'Karşı Taraf'} roomId={activeRoomId} myUid={user?.uid} targetEquipped={otherEquipped} slugMap={slugMap} />
              </div>
            )}
            <RatingsTab
              roomId={activeRoomId}
              ownerUid={roomData?.ownerId}
              ownerName={roomData?.ownerName}
              participantUid={roomData?.participantId}
              participantName={roomData?.participantName}
              slugMap={slugMap}
              ownerEquipped={isOwner ? myEquipped : otherEquipped}
              partEquipped={isOwner ? otherEquipped : myEquipped}
            />
          </div>
        )}

        {tab === 'roomadmin' && amIOwner && (
          <RoomAdminTab
            roomId={activeRoomId}
            roomData={roomData}
            myUid={user?.uid}
            myName={myName}
            onClose={leaveRoom}
          />
        )}
      </div>
    </div>
  );
}