import { useState, useEffect, useRef, useCallback } from 'react';
import {
  collection, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc,
  onSnapshot, query, orderBy, serverTimestamp, where, limit,
  runTransaction,
} from 'firebase/firestore';
import { db } from './firebase';
import { useAuth } from './App';
import AvatarRender from './AvatarRender';
import { WardrobeEditor, useFavorites } from './Wardrobe';
import { loadItems } from './ItemCache';
import { hasWwKey } from './wwApi';
import RoomStageAvatar from './RoomStageAvatar';
import {
  buildSlugMap, buildBodyPaintSlugMap, buildBodyPaintIdMap,
  groupItemsByType, getThumbnailUrl,
  DEFAULT_EQUIPPED, generateShareCode, resolveAvatarCode,
  SLOTS,
} from './utils';

function guardedSnapshot(buildQuery, onData, onErr) {
  let unsub = null; let cancelled = false;
  const t = setTimeout(() => {
    if (cancelled) return;
    unsub = onSnapshot(buildQuery(), onData, onErr || (() => { }));
  }, 0);
  return () => { cancelled = true; clearTimeout(t); if (unsub) unsub(); };
}

const SLOT_TO_TYPE = {
  avatarBackId: 'BACK', avatarClothesBodyId: 'SHIRT', avatarHairId: 'HAIR',
  avatarEyesId: 'EYES', avatarMouthId: 'MOUTH', avatarGlassesId: 'GLASSES',
  avatarMaskId: 'MASK', avatarHatId: 'HAT', avatarFrontId: 'FRONT', gravestoneId: 'GRAVESTONE', badgeId: 'BADGE', avatarLegsId: 'LEGS',
};
function slotToType(slot) { return slot ? (SLOT_TO_TYPE[slot] ?? null) : null; }

const ROOM_COST = 10;
const ROOM_COST_PRIVATE = 25;
const HEARTBEAT_MS = 20000;
const ITEM_SHARE_COOLDOWN = 6000;

function genId() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }

function timeAgo(ts) {
  if (!ts) return '';
  const diff = Date.now() - (ts.toMillis ? ts.toMillis() : ts);
  if (diff < 60000) return 'Az önce';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} dk`;
  return `${Math.floor(diff / 3600000)} sa`;
}

function hashPassword(pw) {
  let h = 0;
  for (let i = 0; i < pw.length; i++) h = (Math.imul(31, h) + pw.charCodeAt(i)) | 0;
  return h.toString(16);
}

function Toast({ msg, ok }) {
  return (
    <div style={{ position: 'fixed', top: 70, left: '50%', transform: 'translateX(-50%)', zIndex: 9999, padding: '10px 20px', borderRadius: 14, background: ok ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)', border: `1px solid ${ok ? 'rgba(34,197,94,0.4)' : 'rgba(239,68,68,0.4)'}`, color: ok ? '#4ade80' : '#f87171', fontSize: 13, fontWeight: 600, pointerEvents: 'none', whiteSpace: 'nowrap', boxShadow: '0 4px 20px rgba(0,0,0,0.4)' }}>{msg}</div>
  );
}

/** 4 karakterli random oda kodu üretir: ör. "A3F9" */
export function genRoomCode() {
  return Math.random().toString(36).slice(2, 6).toUpperCase();
}

export function ToggleRow({ icon, label, sublabel, active, onToggle, activeColor = '#7c3aed', activeBg = 'rgba(124,58,237,0.12)' }) {
  return (
    <button
      onClick={onToggle}
      style={{
        display: 'flex', alignItems: 'center', gap: 12,
        padding: '12px 16px', borderRadius: 14, cursor: 'pointer', textAlign: 'left',
        border: `2px solid ${active ? activeColor : 'rgba(255,255,255,0.08)'}`,
        background: active ? activeBg : 'rgba(255,255,255,0.03)',
      }}
    >
      <span style={{ fontSize: 20, flexShrink: 0 }}>{icon}</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ fontSize: 13, fontWeight: 700, color: '#e2e8f0', marginBottom: sublabel ? 2 : 0 }}>{label}</p>
        {sublabel && <p style={{ fontSize: 11, color: '#475569' }}>{sublabel}</p>}
      </div>
      {/* Toggle switch */}
      <div style={{
        width: 38, height: 22, borderRadius: 11, flexShrink: 0, position: 'relative',
        background: active ? activeColor : 'rgba(255,255,255,0.1)',
        transition: 'background 0.2s',
      }}>
        <div style={{
          position: 'absolute', top: 3, left: active ? 19 : 3,
          width: 16, height: 16, borderRadius: '50%', background: '#fff',
          transition: 'left 0.2s', boxShadow: '0 1px 4px rgba(0,0,0,0.4)',
        }} />
      </div>
    </button>
  );
}

export function CreateRoomModal({ onClose, onCreated, coins, userDoc, user }) {
  const [isPrivate, setIsPrivate]   = useState(false);
  const [isHidden, setIsHidden]     = useState(false);
  const [isAnon, setIsAnon]         = useState(false);   // kuran kişi gizlensin mi
  const [password, setPassword]     = useState('');
  const [roomName, setRoomName]     = useState('');
  const [busy, setBusy]             = useState(false);
  const [err, setErr]               = useState('');

  const cost      = isPrivate ? ROOM_COST_PRIVATE : ROOM_COST;
  const canAfford = (coins ?? 0) >= cost;

  const create = async () => {
    if (!canAfford) { setErr(`Yetersiz altın (${cost} 🪙 gerekli)`); return; }
    if (isPrivate && password.trim().length < 4) { setErr('Şifre en az 4 karakter olmalı'); return; }
    setBusy(true);
    try {
      const displayName = userDoc?.displayName || `user#${user.uid.slice(-4)}`;
      // İsim girilmemişse random 4 karakterli kod
      const finalName   = roomName.trim() || `#${genRoomCode()}`;
      // Anonim modda ownerName yerine "Anonim" göster
      const shownOwner  = isAnon ? 'Anonim' : displayName;

      const roomRef = await addDoc(collection(db, 'rooms'), {
        ownerId: user.uid,
        ownerName: displayName,       // gerçek isim her zaman saklanır (sunucu tarafı için)
        ownerDisplayName: shownOwner, // listede gösterilecek isim
        roomName: finalName,
        isAnon,
        participantId: null, participantName: null,
        isActive: true, isPrivate, isHidden,
        passwordHash: isPrivate ? hashPassword(password.trim()) : null,
        type: 'design', createdAt: serverTimestamp(),
        region: userDoc?.regions?.[0] ?? 1, lastActivity: serverTimestamp(),
      });
      await updateDoc(doc(db, 'users', user.uid), { coins: (coins ?? 0) - cost, activeRoomId: roomRef.id });
      onCreated(roomRef.id);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="sheet" onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 9000, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(6px)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
      <div onClick={e => e.stopPropagation()} style={{ width: '90%', maxWidth: '500px',margin:'auto', background: '#13131f', borderRadius: '20px 20px 0 0', border: '1px solid rgba(255,255,255,0.1)', padding: '28px 24px 44px', display: 'flex', flexDirection: 'column', gap: 14 ,maxHeight:'90vh',overflowY:'auto'}}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.15)', margin: '0 auto -4px' }} />
        <p style={{ fontSize: 18, fontWeight: 800, color: '#e2e8f0', textAlign: 'center' }}>🎨 Oda Kur</p>

        {/* ── Oda ismi ── */}
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '11px 14px', borderRadius: 12, border: '1.5px solid rgba(255,255,255,0.12)', background: 'rgba(255,255,255,0.04)' }}>
            <span style={{ fontSize: 15, color: '#475569' }}>🏷️</span>
            <input
              value={roomName}
              onChange={e => { setRoomName(e.target.value.slice(0, 40)); setErr(''); }}
              placeholder="Oda adı  (boş bırakırsan #KOD olur)"
              style={{ flex: 1, background: 'none', border: 'none', color: '#e2e8f0', fontSize: 14, outline: 'none' }}
            />
            {roomName.length > 0 && (
              <span style={{ fontSize: 10, color: '#334155' }}>{roomName.length}/40</span>
            )}
          </div>
          {!roomName.trim() && (
            <p style={{ fontSize: 10, color: '#334155', marginTop: 4, marginLeft: 4 }}>
              Örn: <span style={{ color: '#475569', fontFamily: 'monospace' }}>#A3F9</span>
            </p>
          )}
        </div>

        {/* ── Oda tipi ── */}
        <div style={{ display: 'flex', gap: 8 }}>
          {[
            { val: false, label: 'Açık', icon: '🌐', cost: ROOM_COST },
            { val: true,  label: 'Şifreli', icon: '🔒', cost: ROOM_COST_PRIVATE },
          ].map(opt => (
            <button key={String(opt.val)} onClick={() => setIsPrivate(opt.val)}
              style={{
                flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
                padding: '12px 10px', borderRadius: 14, cursor: 'pointer',
                border: `2px solid ${isPrivate === opt.val ? '#7c3aed' : 'rgba(255,255,255,0.08)'}`,
                background: isPrivate === opt.val ? 'rgba(124,58,237,0.15)' : 'rgba(255,255,255,0.03)',
              }}>
              <span style={{ fontSize: 22 }}>{opt.icon}</span>
              <p style={{ fontSize: 12, fontWeight: 700, color: '#e2e8f0' }}>{opt.label}</p>
              <span style={{ fontSize: 11, fontWeight: 700, color: '#fbbf24' }}>{opt.cost} 🪙</span>
            </button>
          ))}
        </div>

        {isPrivate && (
          <input value={password} onChange={e => { setPassword(e.target.value); setErr(''); }}
            placeholder="Şifre (min 4 karakter)" type="password"
            style={{ padding: '12px 14px', borderRadius: 12, border: `1.5px solid ${err ? 'rgba(239,68,68,0.5)' : 'rgba(255,255,255,0.12)'}`, background: 'rgba(255,255,255,0.04)', color: '#e2e8f0', fontSize: 14, outline: 'none' }} />
        )}

        {/* ── Seçenekler ── */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <ToggleRow
            icon="👁️‍🗨️" label="Listede Gizle"
            sublabel="Sadece arama veya davet ile bulunabilir"
            active={isHidden} onToggle={() => setIsHidden(h => !h)}
            activeColor="#fbbf24" activeBg="rgba(251,191,36,0.08)"
          />
          <ToggleRow
            icon="🥷" label="Anonim Ol"
            sublabel="Kullanıcı adın listede gözükmez"
            active={isAnon} onToggle={() => setIsAnon(a => !a)}
            activeColor="#64748b" activeBg="rgba(100,116,139,0.1)"
          />
        </div>

        {err && <p style={{ fontSize: 12, color: '#f87171', textAlign: 'center' }}>{err}</p>}

        {/* ── Altın ── */}
        <div style={{ background: 'rgba(234,179,8,0.08)', border: '1px solid rgba(234,179,8,0.2)', borderRadius: 12, padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 13, color: '#94a3b8' }}>Mevcut: <strong style={{ color: '#fbbf24' }}>🪙 {coins ?? 0}</strong></span>
          <span style={{ fontSize: 13, color: canAfford ? '#4ade80' : '#f87171', fontWeight: 700 }}>
            {canAfford ? `Kalan: 🪙 ${(coins ?? 0) - cost}` : 'Yetersiz altın'}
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

export function RoomBanner({ roomId, onEnter, onLeave }) {
  return (
    <div style={{ margin: '10px 16px 0', padding: '14px 16px', borderRadius: 18, background: 'rgba(124,58,237,0.1)', border: '1px solid rgba(124,58,237,0.3)', display: 'flex', alignItems: 'center', gap: 12 }}>
      <span style={{ fontSize: 22 }}>🎨</span>
      <div style={{ flex: 1 }}>
        <p style={{ fontSize: 13, fontWeight: 700, color: '#e2e8f0', marginBottom: 2 }}>Aktif odadasın</p>
        <p style={{ fontSize: 11, color: '#a78bfa' }}>#{roomId?.slice(0, 6)}</p>
      </div>
      <button onClick={onEnter} style={{ padding: '7px 14px', borderRadius: 10, border: 'none', background: 'rgba(124,58,237,0.3)', color: '#a78bfa', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>Geri Dön →</button>
      <button onClick={onLeave} style={{ padding: '7px 12px', borderRadius: 10, border: '1px solid rgba(239,68,68,0.3)', background: 'rgba(239,68,68,0.08)', color: '#f87171', fontSize: 12, cursor: 'pointer' }}>Çık</button>
    </div>
  );
}

function RadioComingSoon() {
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16, padding: '40px 24px' }}>
      <div style={{ width: 72, height: 72, borderRadius: 24, background: 'rgba(124,58,237,0.1)', border: '1px solid rgba(124,58,237,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 32 }}>🎵</div>
      <p style={{ fontSize: 13, color: '#475569', lineHeight: 1.6, maxWidth: 260, textAlign: 'center' }}>...</p>
    </div>
  );
}

function NewWardrobeModal({ onClose, onConfirm }) {
  const [name, setName] = useState('');
  return (
    <div className="sheet" onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 9200, background: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(8px)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
      <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 440, background: '#13131f', borderRadius: '20px 20px 0 0', border: '1px solid rgba(255,255,255,0.1)', padding: '20px 20px 40px', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.15)', margin: '0 auto -4px' }} />
        <p style={{ fontSize: 16, fontWeight: 800, color: '#e2e8f0', textAlign: 'center' }}>Yeni Gardrop</p>
        <input value={name} onChange={e => setName(e.target.value.slice(0, 30))}
          onKeyDown={e => e.key === 'Enter' && onConfirm(name.trim() || 'Yeni Gardrop')}
          placeholder="Gardrop adı (opsiyonel)" autoFocus
          style={{ padding: '12px 14px', borderRadius: 12, border: '1px solid rgba(255,255,255,0.12)', background: 'rgba(255,255,255,0.05)', color: '#e2e8f0', fontSize: 14, outline: 'none' }} />
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={onClose} style={{ flex: 1, padding: '12px 0', borderRadius: 12, border: '1px solid rgba(255,255,255,0.1)', background: 'transparent', color: '#64748b', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>İptal</button>
          <button onClick={() => onConfirm(name.trim() || 'Yeni Gardrop')} style={{ flex: 2, padding: '12px 0', borderRadius: 12, border: 'none', background: 'linear-gradient(135deg,#7c3aed,#a855f7)', color: '#fff', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>Oluştur</button>
        </div>
      </div>
    </div>
  );
}

function AddToWardrobeModal({ onClose, wardrobes, wardrobeSlots, onAdd }) {
  const [selectedIdx, setSelectedIdx] = useState(null);
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    if (selectedIdx === null) return;
    setBusy(true);
    await onAdd(selectedIdx);
    setBusy(false);
    onClose();
  };
  return (
    <div className="sheet" onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 9300, background: 'rgba(0,0,0,0.85)', backdropFilter: 'blur(8px)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
      <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 440, background: '#13131f', borderRadius: '20px 20px 0 0', border: '1px solid rgba(255,255,255,0.1)', padding: '20px 20px 40px', display: 'flex', flexDirection: 'column', gap: 14, maxHeight: '70vh' }}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.15)', margin: '0 auto -4px' }} />
        <p style={{ fontSize: 16, fontWeight: 800, color: '#e2e8f0', textAlign: 'center' }}>👗 Gardroba Ekle</p>
        <p style={{ fontSize: 11, color: '#475569', textAlign: 'center', marginTop: -8 }}>Hangi gardroba kaydedilsin?</p>
        <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {wardrobes.length === 0 && (
            <p style={{ fontSize: 12, color: '#334155', textAlign: 'center', padding: '20px 0' }}>Henüz gardrop yok</p>
          )}
          {wardrobes.map((w, i) => (
            <button key={w.id || i} onClick={() => setSelectedIdx(i)}
              style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '13px 16px', borderRadius: 14, border: `2px solid ${selectedIdx === i ? '#7c3aed' : 'rgba(255,255,255,0.08)'}`, background: selectedIdx === i ? 'rgba(124,58,237,0.15)' : 'rgba(255,255,255,0.03)', cursor: 'pointer', textAlign: 'left' }}>
              <div style={{ flex: 1 }}>
                <p style={{ fontSize: 13, fontWeight: 700, color: '#e2e8f0' }}>{w.name || `Gardrop ${i + 1}`}</p>
              </div>
              {selectedIdx === i && <span style={{ color: '#a78bfa', fontSize: 18 }}>✓</span>}
            </button>
          ))}
        </div>
        <button onClick={confirm} disabled={busy || selectedIdx === null}
          style={{ padding: '13px 0', borderRadius: 14, border: 'none', background: selectedIdx !== null ? 'linear-gradient(135deg,#7c3aed,#a855f7)' : 'rgba(255,255,255,0.06)', color: selectedIdx !== null ? '#fff' : '#334155', fontSize: 14, fontWeight: 700, cursor: selectedIdx !== null ? 'pointer' : 'default' }}>
          {busy ? 'Kaydediliyor…' : 'Gardroba Kaydet'}
        </button>
      </div>
    </div>
  );
}

const BUBBLE_ANIM = `
@keyframes bubbleIn {
  from { opacity:0; transform:translateX(-50%) translateY(8px); }
  to   { opacity:1; transform:translateX(-50%) translateY(0); }
}
`;

function ChatMessage({ msg, myUid, onWear, onFav, isFav, onAddToWardrobe, slugMap }) {
  const [copied, setCopied] = useState(false);
  const isMe = msg.uid === myUid;
  const isSystem = msg.uid === 'system';
  const isItem = msg.type === 'item';
  const isAvatar = msg.type === 'avatar';

  const copyCode = async (code) => {
    try { await navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { }
  };

  if (isSystem) return (
    <div style={{ textAlign: 'center', padding: '4px 0' }}>
      <span style={{ fontSize: 10, color: '#334155', background: 'rgba(255,255,255,0.04)', padding: '3px 10px', borderRadius: 20 }}>{msg.text}</span>
    </div>
  );

  if (isAvatar) {
    const hasSnap = msg.equippedSnapshot && typeof msg.equippedSnapshot === 'object';
    const snapEq = hasSnap ? { ...msg.equippedSnapshot, gravestoneId: null } : null;
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: isMe ? 'flex-end' : 'flex-start', gap: 2 }}>
        <p style={{ fontSize: 9, color: '#334155', paddingLeft: isMe ? 0 : 4, paddingRight: isMe ? 4 : 0 }}>
          {!isMe && `${msg.displayName} · `}{timeAgo(msg.createdAt)}
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '12px 14px', borderRadius: isMe ? '16px 16px 4px 16px' : '16px 16px 16px 4px', background: isMe ? 'rgba(124,58,237,0.18)' : 'rgba(255,255,255,0.05)', border: `1.5px solid ${isMe ? 'rgba(124,58,237,0.4)' : 'rgba(255,255,255,0.1)'}`, minWidth: 190, maxWidth: 230 }}>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 10 }}>
            {snapEq ? (
              <div style={{ width: 54, height: 72, flexShrink: 0, position: 'relative', overflow: 'visible' }}>
                <AvatarRender equippedItems={snapEq} slugMap={slugMap || {}} size={54} />
              </div>
            ) : (
              <div style={{ width: 40, height: 40, borderRadius: 12, background: 'rgba(124,58,237,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20, flexShrink: 0 }}>👤</div>
            )}
            <div style={{ flex: 1 }}>
              <p style={{ fontSize: 9, fontWeight: 700, color: '#64748b', marginBottom: 3, textTransform: 'uppercase', letterSpacing: '0.06em' }}>{msg.avatarCode ? 'Avatar Kodu' : 'Avatar'}</p>
              <p style={{ fontSize: 20, fontWeight: 800, color: '#e2e8f0', letterSpacing: '0.15em', fontFamily: 'monospace' }}>{msg.avatarCode}</p>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            {!isMe && (
              <button onClick={() => onWear?.('__avatar__', null, msg.avatarCode, msg.equippedSnapshot)}
                style={{ flex: 1, padding: '7px 0', borderRadius: 10, border: 'none', background: 'linear-gradient(135deg,rgba(124,58,237,0.5),rgba(168,85,247,0.5))', color: '#e9d5ff', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
                👕 Giy
              </button>
            )}
            {!isMe && (
              <button onClick={() => onAddToWardrobe?.({ type: 'avatar', avatarCode: msg.avatarCode, snapshot: msg.equippedSnapshot })}
                style={{ flex: 1, padding: '7px 0', borderRadius: 10, border: '1px solid rgba(34,197,94,0.3)', background: 'rgba(34,197,94,0.08)', color: '#4ade80', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
                👗 Gardrop
              </button>
            )}
            {msg.avatarCode && <button onClick={() => copyCode(msg.avatarCode)}
              style={{ flex: isMe ? 2 : 1, padding: '7px 0', borderRadius: 10, border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(255,255,255,0.05)', color: copied ? '#4ade80' : '#64748b', fontSize: 11, fontWeight: 600, cursor: 'pointer', transition: 'color 0.2s' }}>
              {copied ? '✓' : '📋'}
            </button>}
          </div>
        </div>
      </div>
    );
  }

  if (isItem) {
    const thumb = msg.itemSlug ? getThumbnailUrl(msg.itemSlug) : null;
    const itemType = slotToType(msg.itemSlot);
    const favd = isFav?.(itemType, msg.itemId);
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: isMe ? 'flex-end' : 'flex-start', gap: 2 }}>
        <p style={{ fontSize: 9, color: '#334155', paddingLeft: isMe ? 0 : 4, paddingRight: isMe ? 4 : 0 }}>
          {!isMe && `${msg.displayName} · `}{timeAgo(msg.createdAt)}
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 9, padding: '10px 12px', borderRadius: isMe ? '16px 16px 4px 16px' : '16px 16px 16px 4px', background: isMe ? 'rgba(124,58,237,0.18)' : 'rgba(255,255,255,0.05)', border: `1.5px solid ${isMe ? 'rgba(124,58,237,0.4)' : 'rgba(255,255,255,0.1)'}`, minWidth: 190 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ width: 54, height: 54, borderRadius: 12, background: 'rgba(0,0,0,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, overflow: 'hidden', border: '1px solid rgba(255,255,255,0.07)' }}>
              {thumb
                ? <img src={thumb} alt="" style={{ width: '90%', height: '90%', objectFit: 'contain' }} />
                : <span style={{ fontSize: 22, opacity: 0.4 }}>?</span>
              }
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <p style={{ fontSize: 9, fontWeight: 700, color: '#64748b', marginBottom: 3, textTransform: 'uppercase', letterSpacing: '0.06em' }}>{msg.itemSlotLabel || 'İtem'}</p>
              <p style={{ fontSize: 12, fontWeight: 700, color: '#e2e8f0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{msg.itemSlug || msg.itemId}</p>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button onClick={() => onWear?.(msg.itemSlot, msg.itemId)}
              style={{ flex: 2, padding: '7px 0', borderRadius: 10, border: 'none', background: 'linear-gradient(135deg,rgba(124,58,237,0.5),rgba(168,85,247,0.5))', color: '#e9d5ff', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
              👕 Giy
            </button>
            <button onClick={() => onAddToWardrobe?.({ type: 'item', itemId: msg.itemId, itemSlot: msg.itemSlot, itemSlug: msg.itemSlug, itemSlotLabel: msg.itemSlotLabel })}
              style={{ flex: 2, padding: '7px 0', borderRadius: 10, border: '1px solid rgba(34,197,94,0.3)', background: 'rgba(34,197,94,0.08)', color: '#4ade80', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
              👗 Gardrop
            </button>
            <button onClick={() => onFav?.(itemType, msg.itemId)}
              style={{ width: 36, padding: '7px 0', borderRadius: 10, border: `1.5px solid ${favd ? 'rgba(251,191,36,0.5)' : 'rgba(255,255,255,0.1)'}`, background: favd ? 'rgba(251,191,36,0.12)' : 'rgba(255,255,255,0.04)', color: favd ? '#fbbf24' : '#475569', fontSize: 16, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {favd ? '★' : '☆'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: isMe ? 'flex-end' : 'flex-start' }}>
      <p style={{ fontSize: 9, color: '#334155', marginBottom: 2, paddingLeft: !isMe ? 4 : 0, paddingRight: isMe ? 4 : 0 }}>
        {!isMe && `${msg.displayName} · `}{timeAgo(msg.createdAt)}
      </p>
      <div style={{ maxWidth: '80%', padding: '8px 12px', borderRadius: isMe ? '14px 14px 4px 14px' : '14px 14px 14px 4px', background: isMe ? 'rgba(124,58,237,0.25)' : 'rgba(255,255,255,0.06)', border: `1px solid ${isMe ? 'rgba(124,58,237,0.4)' : 'rgba(255,255,255,0.08)'}`, fontSize: 13, color: '#e2e8f0', lineHeight: 1.5, wordBreak: 'break-word' }}>
        {msg.text}
      </div>
    </div>
  );
}

function ChatTab({ showTip, onCloseTip, roomId, myUid, myName, onSwipeRight, onWearFromChat, isFav, toggleFav, onAddToWardrobeFromChat, slugMap }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const bottomRef = useRef(null);
  const inputRef = useRef(null);
  const startXRef = useRef(null);
  const startYRef = useRef(null);

  const onTouchStart = e => {
    if (e.target.closest('input,button,textarea')) return;
    startXRef.current = e.touches[0].clientX;
    startYRef.current = e.touches[0].clientY;
  };
  const onTouchEnd = e => {
    if (startXRef.current === null) return;
    const dx = e.changedTouches[0].clientX - startXRef.current;
    const dy = e.changedTouches[0].clientY - startYRef.current;
    if (Math.abs(dx) > 90 && Math.abs(dx) > Math.abs(dy) * 2 && dx > 0) onSwipeRight?.();
    startXRef.current = null;
  };

  useEffect(() => {
    if (!roomId) return;
    return guardedSnapshot(
      () => query(collection(db, 'rooms', roomId, 'messages'), orderBy('createdAt', 'asc'), limit(120)),
      snap => {
        setMessages(snap.docs.map(d => ({ id: d.id, ...d.data() })));
        requestAnimationFrame(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); });
      },
    );
  }, [roomId]);

  const send = async () => {
    const text = input.trim();
    if (!text || text.length > 300) return;
    setInput('');
    try {
      await addDoc(collection(db, 'rooms', roomId, 'messages'), { uid: myUid, displayName: myName, text, type: 'text', createdAt: serverTimestamp() });
    } catch { }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}
      onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      {showTip && (
        <div style={{ margin: '8px 10px 0', padding: '10px 12px', borderRadius: 14, background: 'rgba(124,58,237,0.14)', border: '1px solid rgba(124,58,237,0.35)', fontSize: 12, color: '#cbd5e1', lineHeight: 1.6, flexShrink: 0, maxHeight: '45%', overflowY: 'auto' }}>
          <div style={{ display: 'flex', alignItems: 'center' }}>
            <strong style={{ flex: 1, color: '#c4b5fd' }}>👋 Hoş geldin! Küçük ipuçları</strong>
            <button onClick={onCloseTip} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}>✕</button>
          </div>
          📱 Bir iteme <b>basılı tut</b>: ★ favori, 💬 sohbette paylaş, 🧩 aynı serinin parçaları.<br />
          🖱 PC'de üzerine gel veya sağ tıkla.<br />
          👗 <b>Setler</b> sekmesinden hazır bir set tak, sonra parçalarını değiştir.
        </div>
      )}
      <div style={{ flex: 1, overflowY: 'auto', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 6, WebkitOverflowScrolling: 'touch', overscrollBehavior: 'contain' }}>
        {messages.length === 0 && (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <p style={{ fontSize: 12, color: '#1e293b' }}>Henüz mesaj yok. İlk mesajı sen yaz!</p>
          </div>
        )}
        {messages.map(m => (
          <ChatMessage key={m.id} msg={m} myUid={myUid}
            slugMap={slugMap}
            isFav={isFav}
            onFav={(type, id) => type && id && toggleFav(type, id)}
            onWear={onWearFromChat}
            onAddToWardrobe={onAddToWardrobeFromChat}
          />
        ))}
        <div ref={bottomRef} style={{ height: 1 }} />
      </div>
      <div style={{ padding: '8px 10px', borderTop: '1px solid rgba(255,255,255,0.06)', background: '#0f0f1a', flexShrink: 0 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <div style={{ flex: 1, background: 'rgba(255,255,255,0.06)', borderRadius: 20, border: '1px solid rgba(255,255,255,0.1)', display: 'flex', alignItems: 'center', minHeight: 44, padding: '0 4px 0 14px' }}>
            <input
              ref={inputRef}
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
              placeholder="Mesaj yaz…"
              maxLength={300}
              autoComplete="off" autoCorrect="off" spellCheck={false}
              inputMode="text" enterKeyHint="send"
              style={{ flex: 1, background: 'none', border: 'none', color: '#e2e8f0', fontSize: 15, outline: 'none', padding: '12px 0', lineHeight: '1.4', minWidth: 0 }}
            />
          </div>
          <button onClick={send} disabled={!input.trim()}
            style={{ width: 44, height: 44, borderRadius: '50%', border: 'none', background: input.trim() ? '#7c3aed' : 'rgba(255,255,255,0.07)', color: input.trim() ? '#fff' : '#334155', fontSize: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: input.trim() ? 'pointer' : 'default', flexShrink: 0, transition: 'background 0.15s' }}>
            ↑
          </button>
        </div>
      </div>
    </div>
  );
}

function MessageBubble({ message, senderName }) {
  const [visible, setVisible] = useState(false);
  const [current, setCurrent] = useState(null);
  const timerRef = useRef(null);
  useEffect(() => {
    if (!message) return;
    setCurrent(message); setVisible(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setVisible(false), 3500);
    return () => clearTimeout(timerRef.current);
  }, [message?.id]);
  if (!current || !visible) return null;
  const isItem = current.type === 'item';
  const isAvatar = current.type === 'avatar';
  return (
    <div style={{ position: 'absolute', bottom: 8, left: '50%', transform: 'translateX(-50%)', zIndex: 8000, padding: '8px 12px', borderRadius: 14, background: 'rgba(15,15,28,0.96)', border: '1px solid rgba(124,58,237,0.45)', fontSize: 12, color: '#e2e8f0', lineHeight: 1.5, wordBreak: 'break-word', boxShadow: '0 6px 28px rgba(0,0,0,0.6)', maxWidth: 220, textAlign: 'center', pointerEvents: 'none', animation: 'bubbleIn 0.2s ease', display: 'flex', alignItems: 'center', gap: 8 }}>
      {isItem && current.itemSlug && <img src={getThumbnailUrl(current.itemSlug)} alt="" style={{ width: 28, height: 28, objectFit: 'contain', borderRadius: 6, flexShrink: 0 }} />}
      {isAvatar && <span style={{ fontSize: 16 }}>👤</span>}
      <div>
        {senderName && <p style={{ fontSize: 9, color: '#a78bfa', fontWeight: 700, marginBottom: 2 }}>{senderName}</p>}
        <p style={{ fontSize: 11 }}>
          {isItem ? (current.itemSlug || current.itemId) : isAvatar ? current.avatarCode : current.text?.split('\n').slice(0, 3).join('\n')}
        </p>
      </div>
    </div>
  );
}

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
      Promise.all(friendIds.map(fid => getDoc(doc(db, 'users', fid)).then(s => s.exists() ? { uid: fid, name: s.data().displayName || `user#${fid.slice(-4)}` } : null)))
        .then(res => setFriends(res.filter(Boolean)));
    }, () => { });
    return unsub;
  }, [myUid]);

  const sendInvite = async friendUid => {
    setInviting(friendUid);
    try {
      // Düzeltme #4: roomName alanı eklendi — bildirim panelinde görünecek
      const roomName = roomData?.roomName || `${myName}'nin Odası`;
      await setDoc(doc(db, 'roomInvites', `${roomId}_${friendUid}`), { invitedUid: friendUid, inviterUid: myUid, inviterName: myName, roomId, roomName, accepted: false, invitedAt: serverTimestamp() });
      setInviteMsg({ uid: friendUid, ok: true });
    } catch { setInviteMsg({ uid: friendUid, ok: false }); }
    setInviting(null);
    setTimeout(() => setInviteMsg(null), 3000);
  };

  const kickParticipant = async () => {
    if (!roomData?.participantId) return;
    setBusy(true);
    try {
      await updateDoc(doc(db, 'users', roomData.participantId), { activeRoomId: null }).catch(() => {});
      await updateDoc(doc(db, 'rooms', roomId), { participantId: null, participantName: null });
      await addDoc(collection(db, 'rooms', roomId, 'messages'), { uid: 'system', displayName: 'Sistem', text: `${roomData.participantName || 'Katılımcı'} odadan çıkarıldı.`, createdAt: serverTimestamp() });
    } catch { }
    setBusy(false);
  };

  const closeRoom = async () => {
    setBusy(true);
    try {
      // Katılımcının activeRoomId'sini de temizle
      if (roomData?.participantId) {
        await updateDoc(doc(db, 'users', roomData.participantId), { activeRoomId: null }).catch(() => {});
      }
      await updateDoc(doc(db, 'rooms', roomId), { isActive: false });
      onClose();
    } catch { }
    setBusy(false);
  };

  const [editingName, setEditingName] = useState(false);
  const [newRoomName, setNewRoomName] = useState(roomData?.roomName || '');
  const saveRoomName = async () => {
    if (!newRoomName.trim()) return;
    try { await updateDoc(doc(db, 'rooms', roomId), { roomName: newRoomName.trim() }); setEditingName(false); } catch {}
  };

  return (
    <div style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: 12, overflowY: 'auto', flex: 1 }}>
      <p style={{ fontSize: 11, fontWeight: 700, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.1em' }}>Oda Yönetimi</p>
      {/* Oda ismi düzenle */}
      <div style={{ background: 'rgba(124,58,237,0.05)', border: '1px solid rgba(124,58,237,0.2)', borderRadius: 14, padding: '12px 14px' }}>
        <p style={{ fontSize: 11, fontWeight: 700, color: '#a78bfa', marginBottom: 8 }}>🏷️ Oda Adı</p>
        {editingName ? (
          <div style={{ display: 'flex', gap: 7 }}>
            <input value={newRoomName} onChange={e => setNewRoomName(e.target.value.slice(0, 40))}
              style={{ flex: 1, padding: '8px 10px', borderRadius: 9, border: '1px solid rgba(124,58,237,0.4)', background: 'rgba(255,255,255,0.04)', color: '#e2e8f0', fontSize: 12, outline: 'none' }} />
            <button onClick={saveRoomName} style={{ padding: '8px 12px', borderRadius: 9, border: 'none', background: '#7c3aed', color: '#fff', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>✓</button>
            <button onClick={() => setEditingName(false)} style={{ padding: '8px 10px', borderRadius: 9, border: '1px solid rgba(255,255,255,0.1)', background: 'none', color: '#64748b', fontSize: 11, cursor: 'pointer' }}>✕</button>
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ flex: 1, fontSize: 13, color: '#e2e8f0', fontWeight: 600 }}>{roomData?.roomName || 'İsimsiz Oda'}</span>
            <button onClick={() => { setNewRoomName(roomData?.roomName || ''); setEditingName(true); }}
              style={{ padding: '5px 10px', borderRadius: 8, border: '1px solid rgba(124,58,237,0.3)', background: 'rgba(124,58,237,0.1)', color: '#a78bfa', fontSize: 11, cursor: 'pointer' }}>Düzenle</button>
          </div>
        )}
      </div>
      <div style={{ background: 'rgba(124,58,237,0.05)', border: '1px solid rgba(124,58,237,0.2)', borderRadius: 14, padding: '12px 14px' }}>
        <p style={{ fontSize: 11, fontWeight: 700, color: '#a78bfa', marginBottom: 10 }}>👫 Arkadaş Davet Et</p>
        {friends.length === 0 ? <p style={{ fontSize: 11, color: '#334155' }}>Arkadaş listesi boş</p> : friends.map(f => (
          <div key={f.uid} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 7 }}>
            <span style={{ flex: 1, fontSize: 12, color: '#e2e8f0', fontWeight: 600 }}>{f.name}</span>
            {inviteMsg?.uid === f.uid ? (
              <span style={{ fontSize: 11, color: inviteMsg.ok ? '#4ade80' : '#f87171', fontWeight: 700 }}>{inviteMsg.ok ? '✓ Gönderildi' : '✗ Hata'}</span>
            ) : (
              <button onClick={() => sendInvite(f.uid)} disabled={inviting === f.uid} style={{ padding: '5px 12px', borderRadius: 9, border: 'none', background: 'rgba(124,58,237,0.25)', color: '#a78bfa', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
                {inviting === f.uid ? '…' : '📨 Davet'}
              </button>
            )}
          </div>
        ))}
      </div>
      <div style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.07)', borderRadius: 14, padding: '12px 14px' }}>
        <p style={{ fontSize: 12, color: '#94a3b8', marginBottom: 8 }}>Katılımcı: <strong style={{ color: '#e2e8f0' }}>{roomData?.participantName || 'Yok'}</strong></p>
        {roomData?.participantId && (
          <button onClick={kickParticipant} disabled={busy} style={{ padding: '8px 16px', borderRadius: 10, border: '1px solid rgba(239,68,68,0.3)', background: 'rgba(239,68,68,0.08)', color: '#f87171', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
            {busy ? '…' : '👢 Kullanıcıyı At'}
          </button>
        )}
      </div>
      <div style={{ background: 'rgba(239,68,68,0.05)', border: '1px solid rgba(239,68,68,0.2)', borderRadius: 14, padding: '12px 14px' }}>
        <p style={{ fontSize: 12, color: '#f87171', marginBottom: 8 }}>Odayı kalıcı olarak kapat:</p>
        <button onClick={closeRoom} disabled={busy} style={{ padding: '10px 0', width: '100%', borderRadius: 10, border: 'none', background: 'rgba(239,68,68,0.15)', color: '#f87171', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
          {busy ? '…' : '🔒 Odayı Kapat'}
        </button>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════
   ANA ROOM BİLEŞENİ
══════════════════════════════════════════════════════════ */
export default function Room() {
  const { user, userDoc, setView, VIEWS, itemsVersion, refreshUserDoc } = useAuth();
  const { isFav, toggleFav, getFavIds } = useFavorites(user);

  const [typeGroups, setTypeGroups] = useState({});
  const [slugMap, setSlugMap] = useState({});
  const [bpSlugMap, setBpSlugMap] = useState({});
  const [bpIdMap, setBpIdMap] = useState({});
  const [backgrounds, setBackgrounds] = useState([]);
  const [itemsReady, setItemsReady] = useState(false);
  const [itemsError, setItemsError] = useState(false);
  const [itemsTry, setItemsTry] = useState(0);

  // ww_join_room varsa henüz ww_room yoktur — activeRoomId'yi hemen set et ki loading ekranı görünsün
  const [activeRoomId, setActiveRoomId] = useState(() => {
    return sessionStorage.getItem('ww_room') || sessionStorage.getItem('ww_join_room') || null;
  });
  const [roomData, setRoomData] = useState(null);
  const [roomBg, setRoomBg] = useState({ bg: null, bgMode: 'night', bgColor: '#0a0a14', bgImageUrl: null });

  const equippedInitRef = useRef(false);
  const [myEquipped, setMyEquipped] = useState(() => ({ ...DEFAULT_EQUIPPED, ...(userDoc?.equippedItems || {}) }));
  const [otherEquipped, setOtherEquipped] = useState({ ...DEFAULT_EQUIPPED });

  /* ── Gardroplar ── */
  const [liveWardrobes, setLiveWardrobes] = useState([]);
  const [wardrobeSlots, setWardrobeSlots] = useState(2);
  const [activeWardrobeId, setActiveWardrobeId] = useState(null);
  const wardrobeSaveTimer = useRef(null);

  useEffect(() => {
    if (!user?.uid) return;
    const unsub = onSnapshot(doc(db, 'users', user.uid), snap => {
      if (snap.exists()) {
        const wds = snap.data().wardrobes || [];
        setLiveWardrobes(wds);
        setWardrobeSlots(snap.data().wardrobeSlots || 2);
        setActiveWardrobeId(prev => prev ?? (wds.find(w => w.id === snap.data().activeWardrobeId)?.id || wds[0]?.id || null));
      }
    });
    return unsub;
  }, [user?.uid]);

  useEffect(() => {
    if (equippedInitRef.current) return;
    if (userDoc?.equippedItems) { setMyEquipped({ ...DEFAULT_EQUIPPED, ...userDoc.equippedItems }); equippedInitRef.current = true; }
  }, [userDoc?.equippedItems]);

  const [otherOnline, setOtherOnline] = useState(false);
  const [tab, setTab] = useState('items');
  const tabRef = useRef('items');
  const setTabAndRef = useCallback(t => { setTab(t); tabRef.current = t; }, []);

  /* ── İleri/geri geçmiş (room modunda, WardrobeEditor dışında yönetiyoruz) ── */
  const [hist, setHist] = useState([]);
  const [histIdx, setHistIdx] = useState(-1);
  const histRef = useRef([]);
  const histIdxRef = useRef(-1);

  /* equipped değişince history'ye ekle — ama sadece WardrobeEditor'dan gelen değişiklikler */
  const equippedSaveTimer = useRef(null);
  const userEquippedSaveTimer = useRef(null); // users/{uid}/equippedItems için ayrı timer

  const handleMyEquippedChange = useCallback(eq => {
    setMyEquipped(eq);

    /* 1sn debounce — rooms/{id}/equipped/{uid} (oda içi görünüm) */
    if (equippedSaveTimer.current) clearTimeout(equippedSaveTimer.current);
    equippedSaveTimer.current = setTimeout(() => {
      writeMyEquippedRef.current?.(eq);
    }, 1000);

    /* 5sn debounce — users/{uid}/equippedItems (ana sayfa & gardrob avatarı) max 10sn gecikme */
    if (userEquippedSaveTimer.current) clearTimeout(userEquippedSaveTimer.current);
    userEquippedSaveTimer.current = setTimeout(async () => {
      if (!user?.uid) return;
      try {
        await setDoc(doc(db, 'users', user.uid), { equippedItems: eq }, { merge: true });
      } catch {}
    }, 5000);

    /* history */
    const cur = histRef.current;
    const idx = histIdxRef.current;
    const cut = cur.slice(0, idx + 1);
    const next = [...cut, eq].slice(-60);
    histRef.current = next;
    histIdxRef.current = next.length - 1;
    setHist(next);
    setHistIdx(next.length - 1);

    /* aktif gardrop güncelle (debounced) */
    if (!user?.uid || !activeWardrobeId) return;
    setLiveWardrobes(prev => {
      const updated = prev.map(w => w.id === activeWardrobeId ? { ...w, equippedItems: eq } : w);
      if (wardrobeSaveTimer.current) clearTimeout(wardrobeSaveTimer.current);
      wardrobeSaveTimer.current = setTimeout(async () => {
        try { await updateDoc(doc(db, 'users', user.uid), { wardrobes: updated }); } catch { }
      }, 3000);
      return updated;
    });
  }, [user?.uid, activeWardrobeId]);

  const writeMyEquippedRef = useRef(null);

  const [focusedSide, setFocusedSide] = useState('me');
  const [toast, setToast] = useState(null);
  const [unreadChat, setUnreadChat] = useState(0);
  const [lastMsgBubbles, setLastMsgBubbles] = useState({ owner: null, participant: null });
  const lastSeenMsgIdRef = useRef(null);
  const showBubbles = userDoc?.showMessageBubbles !== false;

  const [newWardrobeOpen, setNewWardrobeOpen] = useState(false);
  const [sharingAvatar, setSharingAvatar] = useState(false);
  const [addToWardrobePayload, setAddToWardrobePayload] = useState(null);

  /* nav callback: fav'a basınca items tab'ına geç + o slota odaklan */
  const [jumpToSlot, setJumpToSlot] = useState(null);

  const lastItemShareRef = useRef(0);
  const lastSentItemRef = useRef(null);
  const heartbeatRef = useRef(null);

  const isOwner = roomData?.ownerId === user?.uid;
  const isParticipant = roomData?.participantId === user?.uid;
  // roomData henüz yüklenmediyse (null) ama activeRoomId varsa → bağlanıyoruz, inRoom=true (loading göster)
  const inRoom = !!(activeRoomId && (isOwner || isParticipant || roomData === null));
  const otherUid = isOwner ? roomData?.participantId : roomData?.ownerId;
  const myName = userDoc?.displayName || `user#${user?.uid?.slice(-4)}`;

  const showToast = useCallback((msg, ok = true) => {
    setToast({ msg, ok }); setTimeout(() => setToast(null), 3500);
  }, []);

  const writeMyEquipped = useCallback(async eq => {
    if (!activeRoomId || !user?.uid) return;
    try { await setDoc(doc(db, 'rooms', activeRoomId, 'equipped', user.uid), eq, { merge: true }); } catch { }
  }, [activeRoomId, user?.uid]);

  /* writeMyEquippedRef güncel kalmalı */
  useEffect(() => { writeMyEquippedRef.current = writeMyEquipped; }, [writeMyEquipped]);

  /* users/{uid}/equippedItems sync — ana sayfa & gardrob avatarı (undo/redo için de) */
  const syncUserEquipped = useCallback(async (eq) => {
    if (!user?.uid) return;
    try { await setDoc(doc(db, 'users', user.uid), { equippedItems: eq }, { merge: true }); } catch {}
  }, [user?.uid]);

  const cleanupEquipped = useCallback(async () => {
    if (!activeRoomId || !user?.uid) return;
    try { await deleteDoc(doc(db, 'rooms', activeRoomId, 'equipped', user.uid)); } catch { }
  }, [activeRoomId, user?.uid]);

  // Bilgi mesajı odadan çıkınca sıfırlanır: her girişte yeniden görünür
  const [tipClosedFor, setTipClosedFor] = useState(null);
  useEffect(() => { if (!activeRoomId) setTipClosedFor(null); }, [activeRoomId]);

  /* ── Items yükle ── */
  useEffect(() => {
    loadItems(() => { }, itemsVersion).then(({ avatarItems, bodyPaints, backgrounds: bgs }) => {
      setSlugMap(buildSlugMap(avatarItems));
      setBpSlugMap(buildBodyPaintSlugMap(bodyPaints));
      setBpIdMap(buildBodyPaintIdMap(bodyPaints));
      setTypeGroups(groupItemsByType(avatarItems));
      setBackgrounds(bgs || []);
      setItemsReady(true);
      setItemsError(false);
    }).catch(() => setItemsError(true));
  }, [itemsVersion, itemsTry]);

  /* ── Oda verisi ── */
  const roomConfirmedRef = useRef(false); // en az 1 kez owner/participant olarak doğrulandık mı
  const joiningRef = useRef(false);       // joinRoom transaction devam ediyor mu

  useEffect(() => {
    if (!activeRoomId) { setRoomData(null); roomConfirmedRef.current = false; return; }
    roomConfirmedRef.current = false;
    return guardedSnapshot(
      () => doc(db, 'rooms', activeRoomId),
      async snap => {
        if (!snap.exists() || !snap.data().isActive) {
          if (user?.uid) updateDoc(doc(db, 'users', user.uid), { activeRoomId: null }).catch(() => {});
          sessionStorage.removeItem('ww_room'); sessionStorage.removeItem('ww_join_room');
          equippedInitRef.current = false;
          roomConfirmedRef.current = false;
          setActiveRoomId(null); setRoomData(null);
          showToast('Oda kapandı 🔒', false);
          setView(VIEWS.HOME);
          return;
        }
        const rd = { id: snap.id, ...snap.data() };
        const iAmOwner = rd.ownerId === user?.uid;
        const iAmParticipant = rd.participantId === user?.uid;

        if (iAmOwner || iAmParticipant) {
          roomConfirmedRef.current = true;
          setRoomData(rd);
          return;
        }

        // Ne owner ne participant —
        // join devam ediyorsa veya henüz hiç doğrulanmadıysa: kick etme, bekle
        if (joiningRef.current || !roomConfirmedRef.current) {
          setRoomData(rd);
          return;
        }

        // Daha önce doğrulanmıştık, artık değiliz → atıldık
        if (user?.uid) updateDoc(doc(db, 'users', user.uid), { activeRoomId: null }).catch(() => {});
        sessionStorage.removeItem('ww_room'); sessionStorage.removeItem('ww_join_room');
        equippedInitRef.current = false;
        roomConfirmedRef.current = false;
        setActiveRoomId(null); setRoomData(null);
        showToast('Odadan çıkarıldın 👢', false);
        setView(VIEWS.HOME);
      },
    );
  }, [activeRoomId, user?.uid, setView]); // eslint-disable-line

  /* ── Karşı taraf equipped ── */
  useEffect(() => {
    if (!activeRoomId || !otherUid) { setOtherEquipped({ ...DEFAULT_EQUIPPED }); setOtherOnline(false); return; }
    return guardedSnapshot(
      () => doc(db, 'rooms', activeRoomId, 'equipped', otherUid),
      snap => { if (snap.exists()) setOtherEquipped({ ...DEFAULT_EQUIPPED, ...snap.data() }); else setOtherEquipped({ ...DEFAULT_EQUIPPED }); },
    );
  }, [activeRoomId, otherUid]);

  /* ── Karşı taraf presence ── */
  useEffect(() => {
    if (!activeRoomId || !otherUid) return;
    return guardedSnapshot(
      () => doc(db, 'rooms', activeRoomId, 'presence', otherUid),
      snap => { if (snap.exists()) setOtherOnline(snap.data().online === true); },
    );
  }, [activeRoomId, otherUid]);

  /* ── Son mesaj ── */
  useEffect(() => {
    if (!activeRoomId) return;
    return guardedSnapshot(
      () => query(collection(db, 'rooms', activeRoomId, 'messages'), orderBy('createdAt', 'desc'), limit(1)),
      snap => {
        if (!snap.empty) {
          const msg = { id: snap.docs[0].id, ...snap.docs[0].data() };
          if (msg.id === lastSeenMsgIdRef.current) return;
          lastSeenMsgIdRef.current = msg.id;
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
  }, [activeRoomId, roomData?.ownerId, roomData?.participantId]);

  /* ── Heartbeat ── */
  useEffect(() => {
    if (!activeRoomId || !user?.uid) return;
    const writePresence = async (online = true) => {
      try {
        await setDoc(doc(db, 'rooms', activeRoomId, 'presence', user.uid), { online, lastSeen: serverTimestamp() }, { merge: true });
        // Düzeltme #7: Owner aktifken lastActivity güncelle — Cloud Function için stale oda tespiti
        if (online) {
          await updateDoc(doc(db, 'rooms', activeRoomId), { lastActivity: serverTimestamp() }).catch(() => {});
        }
      } catch { }
    };
    writePresence(true);
    heartbeatRef.current = setInterval(() => writePresence(true), HEARTBEAT_MS);
    const onBlur = () => writePresence(false);
    const onFocus = () => writePresence(true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    return () => { clearInterval(heartbeatRef.current); window.removeEventListener('blur', onBlur); window.removeEventListener('focus', onFocus); writePresence(false); };
  }, [activeRoomId, user?.uid]);

  /* ── Undo / Redo ── */
  const undo = useCallback(() => {
    const idx = histIdxRef.current;
    if (idx <= 0) return;
    const ni = idx - 1;
    histIdxRef.current = ni;
    setHistIdx(ni);
    const eq = histRef.current[ni];
    setMyEquipped(eq);
    writeMyEquipped(eq);
    syncUserEquipped(eq); // ana sayfa avatarını güncelle
  }, [writeMyEquipped, syncUserEquipped]);

  const redo = useCallback(() => {
    const idx = histIdxRef.current;
    const len = histRef.current.length;
    if (idx >= len - 1) return;
    const ni = idx + 1;
    histIdxRef.current = ni;
    setHistIdx(ni);
    const eq = histRef.current[ni];
    setMyEquipped(eq);
    writeMyEquipped(eq);
    syncUserEquipped(eq); // ana sayfa avatarını güncelle
  }, [writeMyEquipped, syncUserEquipped]);

  /* ── Item sohbete gönder (long press) ── */
  const handleSuggestToOther = useCallback(async (itemSlot, itemId, itemSlug, slotLabel) => {
    if (!activeRoomId || !user?.uid) return;
    const now = Date.now();
    if (now - lastItemShareRef.current < ITEM_SHARE_COOLDOWN) {
      showToast(`${Math.ceil((ITEM_SHARE_COOLDOWN - (now - lastItemShareRef.current)) / 1000)}s bekleyin`, false);
      return;
    }
    if (lastSentItemRef.current === itemId) {
      showToast('Bu item zaten gönderildi', false);
      return;
    }
    lastItemShareRef.current = now;
    lastSentItemRef.current = itemId;
    try {
      await addDoc(collection(db, 'rooms', activeRoomId, 'messages'), {
        uid: user.uid, displayName: myName,
        type: 'item', itemId, itemSlot, itemSlug: itemSlug || null,
        itemSlotLabel: slotLabel || itemSlot, createdAt: serverTimestamp(),
      });
      showToast('Item paylaşıldı 💬');
      setTabAndRef('chat');
      setUnreadChat(0);
    } catch { showToast('Gönderilemedi', false); }
  }, [activeRoomId, user?.uid, myName, showToast, setTabAndRef]);

  /* ── Avatar sohbete gönder ── */
  const handleShareAvatarToChat = useCallback(async () => {
    if (!activeRoomId || !user?.uid || !myEquipped || sharingAvatar) return;
    if (!myEquipped.avatarClothesBodyId && !myEquipped.bodyPaintSlug) {
      showToast('Kıyafet veya deri tonu seçili olmalı', false);
      return;
    }
    setSharingAvatar(true);
    try {
      // Anahtar yoksa kod üretilmez; avatar anlık görüntüyle paylaşılır
      const code = hasWwKey() ? await generateShareCode(myEquipped, bpIdMap) : null;
      if (hasWwKey() && (!code || typeof code !== 'string' || code.length < 4)) throw new Error('API geçersiz kod döndürdü');
      await addDoc(collection(db, 'rooms', activeRoomId, 'messages'), {
        uid: user.uid, displayName: myName,
        type: 'avatar', avatarCode: code,
        equippedSnapshot: myEquipped,
        createdAt: serverTimestamp(),
      });
      setTabAndRef('chat');
      setUnreadChat(0);
      showToast(code ? `Avatar paylaşıldı: ${code} ✓` : 'Avatar paylaşıldı ✓');
    } catch (e) {
      const m = e.message || '';
      showToast(m.includes('403') || m.includes('allowlist') ? 'API erişim hatası' : m || 'Kod üretilemedi', false);
    } finally { setSharingAvatar(false); }
  }, [activeRoomId, user?.uid, myEquipped, myName, bpIdMap, showToast, sharingAvatar, setTabAndRef]);

  /* ── Sohbetten giy ── */
  const handleWearFromChat = useCallback(async (slotOrFlag, itemId, avatarCode, snapshot) => {
    if (slotOrFlag === '__avatar__' && (avatarCode || snapshot)) {
      try {
        const resolved = snapshot || await resolveAvatarCode(avatarCode, bpSlugMap);
        const next = { ...DEFAULT_EQUIPPED, ...resolved };
        setMyEquipped(next);
        writeMyEquipped(next);
        showToast(avatarCode ? `${avatarCode} kodu giyildi!` : 'Avatar giyildi!');
      } catch (e) { showToast(e.message || 'Giyilemedi', false); }
    } else if (slotOrFlag && itemId) {
      const next = { ...myEquipped, [slotOrFlag]: itemId };
      setMyEquipped(next);
      writeMyEquipped(next);
      showToast('Item giyildi!');
    }
  }, [myEquipped, writeMyEquipped, bpSlugMap, showToast]);

  /* ── Sohbetten fav'a bas → items tab'ına geç, o slota odaklan ── */
  const handleFavFromChat = useCallback(async (itemType, itemId, itemSlot) => {
    if (!itemType || !itemId) return;
    const result = await toggleFav(itemType, itemId);
    if (result === false) { showToast('Favori limiti dolu', false); return; }
    if (result === true && isFav(itemType, itemId) === false) {
      showToast('Favorilere eklendi ⭐');
    } else {
      showToast('Favorilerden çıkarıldı');
    }
    if (itemSlot) {
      setTabAndRef('items');
      setJumpToSlot(itemSlot);
    }
  }, [toggleFav, isFav, showToast, setTabAndRef]);

  /* ── Sohbetten gardroba ekle ── */
  const handleAddToWardrobeFromChat = useCallback((payload) => {
    setAddToWardrobePayload(payload);
  }, []);

  const handleConfirmAddToWardrobe = useCallback(async (wardrobeIdx) => {
    if (!user || wardrobeIdx === null || !addToWardrobePayload) return;
    const w = liveWardrobes[wardrobeIdx];
    if (!w) return;
    let updatedEquipped = { ...(w.equippedItems || DEFAULT_EQUIPPED) };

    if (addToWardrobePayload.type === 'item') {
      const { itemId, itemSlot } = addToWardrobePayload;
      if (itemSlot && itemId) updatedEquipped[itemSlot] = itemId;
    } else if (addToWardrobePayload.type === 'avatar') {
      try {
        const resolved = addToWardrobePayload.snapshot || await resolveAvatarCode(addToWardrobePayload.avatarCode, bpSlugMap);
        updatedEquipped = { ...DEFAULT_EQUIPPED, ...resolved };
      } catch (e) { showToast(e.message || 'Kod çözülemedi', false); return; }
    }

    const updated = liveWardrobes.map((wd, i) =>
      i === wardrobeIdx ? { ...wd, equippedItems: updatedEquipped } : wd
    );
    try {
      await updateDoc(doc(db, 'users', user.uid), { wardrobes: updated });
      showToast(`${w.name || 'Gardrop'} güncellendi ✓`);
    } catch { showToast('Hata', false); }
    setAddToWardrobePayload(null);
  }, [user, liveWardrobes, addToWardrobePayload, bpSlugMap, showToast]);

  /* ── Gardrop ekle ── */
  const handleAddWardrobe = useCallback(async (name) => {
    if (!user) return;
    if (liveWardrobes.length >= wardrobeSlots) { showToast('Slot dolu!', false); return; }
    const newW = {
      id: genId(), name: name || 'Yeni Gardrop', tags: [],
      equippedItems: { ...myEquipped },
      createdAt: Date.now(), order: liveWardrobes.length,
    };
    const next = [...liveWardrobes, newW];
    try {
      await updateDoc(doc(db, 'users', user.uid), { wardrobes: next });
      showToast('Gardrop oluşturuldu!');
    } catch { showToast('Hata', false); }
  }, [user, liveWardrobes, wardrobeSlots, myEquipped, showToast]);

  const handleApplyWardrobe = useCallback((w) => {
    setActiveWardrobeId(w.id);
    updateDoc(doc(db, 'users', user.uid), { activeWardrobeId: w.id }).catch(() => {});
    const next = { ...(w.equippedItems || {}) };
    setMyEquipped(next);
    writeMyEquipped(next);
    showToast(`${w.name || 'Gardrop'} seçildi — düzenlenmeye hazır`);
  }, [user?.uid, writeMyEquipped, showToast]);

  /* ── Oda oluştur/katıl/ayrıl ── */

  // Kullanıcının başka aktif odası var mı kontrol et
  const checkAlreadyInRoom = useCallback(async () => {
    if (!user?.uid) return null;
    try {
      const snap = await getDoc(doc(db, 'users', user.uid));
      if (!snap.exists()) return null;
      const existingRoomId = snap.data().activeRoomId;
      if (!existingRoomId) return null;
      const roomSnap = await getDoc(doc(db, 'rooms', existingRoomId));
      if (!roomSnap.exists() || !roomSnap.data().isActive) {
        await updateDoc(doc(db, 'users', user.uid), { activeRoomId: null });
        return null;
      }
      const rd = roomSnap.data();
      if (rd.ownerId !== user.uid && rd.participantId !== user.uid) {
        await updateDoc(doc(db, 'users', user.uid), { activeRoomId: null });
        return null;
      }
      return existingRoomId;
    } catch { return null; }
  }, [user?.uid]);

  const handleRoomCreated = async roomId => {
    sessionStorage.setItem('ww_room', roomId);
    setActiveRoomId(roomId);
    await setDoc(doc(db, 'rooms', roomId, 'equipped', user.uid), myEquipped, { merge: true });
    await updateDoc(doc(db, 'users', user.uid), { activeRoomId: roomId });
    await refreshUserDoc();
    showToast('Oda oluşturuldu! 🎨');
  };

  const joinRoom = async (room, passwordInput = null) => {
    if (!user) return;

    // Kendi odana geri dönüyorsan sadece aç
    if (room.ownerId === user.uid || room.participantId === user.uid) {
      sessionStorage.setItem('ww_room', room.id);
      setActiveRoomId(room.id);
      try { await updateDoc(doc(db, 'users', user.uid), { activeRoomId: room.id }); } catch { }
      return;
    }

    // Başka odada mısın?
    const existingId = await checkAlreadyInRoom();
    if (existingId && existingId !== room.id) {
      showToast('Önce mevcut odandan çıkmalısın!', false);
      // ww_join_room'dan geldiyse activeRoomId'yi temizle
      if (!sessionStorage.getItem('ww_room')) setActiveRoomId(null);
      setView(VIEWS.HOME);
      return;
    }

    // Şifre — '__verified__' sentinel: dışarıda zaten doğrulandı
    if (room.isPrivate && passwordInput !== '__verified__') {
      if (!passwordInput) {
        if (!sessionStorage.getItem('ww_room')) setActiveRoomId(null);
        return;
      }
      if (hashPassword(passwordInput) !== room.passwordHash) return 'wrong';
    }

    joiningRef.current = true;
    try {
      const roomRef = doc(db, 'rooms', room.id);
      await runTransaction(db, async tx => {
        const snap = await tx.get(roomRef);
        if (!snap.exists() || !snap.data().isActive) throw new Error('Oda kopuk');
        if (snap.data().participantId) throw new Error('ODA_DOLU');
        tx.update(roomRef, { participantId: user.uid, participantName: myName, joinedAt: serverTimestamp() });
      });
      await setDoc(doc(db, 'rooms', room.id, 'equipped', user.uid), myEquipped, { merge: true });
      await updateDoc(doc(db, 'users', user.uid), { activeRoomId: room.id });
      sessionStorage.setItem('ww_room', room.id);
      setActiveRoomId(room.id);
      showToast('Odaya katıldın! 🎨');
    } catch (e) {
      joiningRef.current = false;
      // Join başarısız → activeRoomId'yi temizle, HOME'a dön
      if (!sessionStorage.getItem('ww_room')) setActiveRoomId(null);
      if (e.message === 'ODA_DOLU') showToast('Oda dolu 😔', false);
      else if (e.message === 'Oda kopuk') showToast('Oda kapanmış 🔒', false);
      else showToast(e.message || 'Katılım başarısız', false);
      setView(VIEWS.HOME);
      return;
    }
    // Transaction bittikten 2sn sonra joiningRef'i kapat (snapshot race condition için)
    setTimeout(() => { joiningRef.current = false; }, 2000);
  };

  // Davet / liste ile odaya katıl — sessionStorage sinyali
  useEffect(() => {
    const joinId = sessionStorage.getItem('ww_join_room');
    if (!joinId || !user?.uid) return;
    // ww_room zaten set ise (kendi odamız) atla
    if (sessionStorage.getItem('ww_room')) { sessionStorage.removeItem('ww_join_room'); return; }

    sessionStorage.removeItem('ww_join_room');
    getDoc(doc(db, 'rooms', joinId)).then(async snap => {
      if (!snap.exists() || !snap.data().isActive) {
        showToast('Oda artık mevcut değil 🔒', false);
        setActiveRoomId(null); setView(VIEWS.HOME); return;
      }
      const rd = snap.data();
      if (rd.participantId && rd.participantId !== user.uid) {
        showToast('Oda dolu 🔒', false);
        setActiveRoomId(null); setView(VIEWS.HOME); return;
      }
      const existingId = await checkAlreadyInRoom();
      if (existingId && existingId !== joinId) {
        showToast('Önce mevcut odandan çıkmalısın!', false);
        setActiveRoomId(null); setView(VIEWS.HOME); return;
      }
      await joinRoom({ id: snap.id, ...rd }, '__verified__');
    }).catch(() => { setActiveRoomId(null); setView(VIEWS.HOME); });
  }, [user?.uid]); // eslint-disable-line

  const leaveRoom = useCallback(async () => {
    if (!activeRoomId || !user?.uid) return;
    try {
      const snap = await getDoc(doc(db, 'rooms', activeRoomId));
      if (!snap.exists()) {
        sessionStorage.removeItem('ww_room');
        await updateDoc(doc(db, 'users', user.uid), { activeRoomId: null }).catch(() => {});
        setActiveRoomId(null); setView(VIEWS.HOME); return;
      }
      const d = snap.data();
      if (d.ownerId === user.uid) {
        if (d.participantId) {
          // Owner çıkıyor, katılımcı var: odayı kapat (2 kişiden 1 kalmamalı, owner gittiğinde kapat)
          await updateDoc(doc(db, 'rooms', activeRoomId), { isActive: false });
          await addDoc(collection(db, 'rooms', activeRoomId, 'messages'), { uid: 'system', displayName: 'Sistem', text: `${myName} odayı kapattı.`, createdAt: serverTimestamp() }).catch(() => {});
          // Katılımcının activeRoomId'sini temizle
          await updateDoc(doc(db, 'users', d.participantId), { activeRoomId: null }).catch(() => {});
        } else {
          // Owner tek başına, odayı kapat
          await updateDoc(doc(db, 'rooms', activeRoomId), { isActive: false });
        }
      } else {
        // Katılımcı çıkıyor: oda otomatik kapanır (her iki taraf çıkınca oda ölmeli)
        await updateDoc(doc(db, 'rooms', activeRoomId), { isActive: false, participantId: null, participantName: null, lastActivity: serverTimestamp() });
        await addDoc(collection(db, 'rooms', activeRoomId, 'messages'), { uid: 'system', displayName: 'Sistem', text: `${myName} odayı terk etti. Oda kapatıldı.`, createdAt: serverTimestamp() }).catch(() => {});
        // Owner'ın activeRoomId'sini de temizle
        if (d.ownerId) {
          await updateDoc(doc(db, 'users', d.ownerId), { activeRoomId: null }).catch(() => {});
        }
      }
      await setDoc(doc(db, 'rooms', activeRoomId, 'presence', user.uid), { online: false, lastSeen: serverTimestamp() }, { merge: true });
      await cleanupEquipped();
      await updateDoc(doc(db, 'users', user.uid), { activeRoomId: null }).catch(() => {});
    } catch { }
    sessionStorage.removeItem('ww_room'); sessionStorage.removeItem('ww_join_room');
    equippedInitRef.current = false;
    joiningRef.current = false;
    roomConfirmedRef.current = false;
    setActiveRoomId(null); setRoomData(null); setView(VIEWS.HOME);
  }, [activeRoomId, user?.uid, myName, setView, VIEWS, cleanupEquipped]);

  useEffect(() => {
    if (!activeRoomId && !sessionStorage.getItem('ww_room') && !sessionStorage.getItem('ww_join_room')) setView(VIEWS.HOME);
  }, [activeRoomId, setView, VIEWS]);

  // activeRoomId var ama roomData henüz yüklenmediyse loading göster (karanlık ekran önleme)
  if (activeRoomId && !roomData) {
    return (
      <div style={{ height: '100dvh', background: '#07070f', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
        <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
        <div style={{ width: 24, height: 24, borderRadius: '50%', border: '3px solid rgba(124,58,237,0.2)', borderTopColor: '#7c3aed', animation: 'spin 0.8s linear infinite' }} />
        <span style={{ fontSize: 13, color: '#475569' }}>Odaya bağlanılıyor…</span>
      </div>
    );
  }

  // Odada değilsek null döndür — Home.jsx yönetir
  if (!inRoom || !activeRoomId) return null;

  /* ────────────────── ODA İÇİ ────────────────── */
  const ownerName = roomData?.ownerName || 'Kurucu';
  const partName = roomData?.participantName || (otherUid ? '...' : 'Bekleniyor');
  const waitingForOther = !otherUid;
  const myEq = { ...myEquipped, gravestoneId: null };
  const otherEq = { ...otherEquipped, gravestoneId: null };
  const bigEq = focusedSide === 'me' ? myEq : otherEq;
  const bigName = focusedSide === 'me' ? (isOwner ? ownerName : partName) : (isOwner ? partName : ownerName);
  const bigOnline = focusedSide === 'me' ? true : otherOnline;
  const smallEq = focusedSide === 'me' ? otherEq : myEq;
  const smallName = focusedSide === 'me' ? (isOwner ? partName : ownerName) : (isOwner ? ownerName : partName);
  const amIOwner = !!roomData && roomData.ownerId === user?.uid;

  const ownerMsg = lastMsgBubbles.owner;
  const partMsg = lastMsgBubbles.participant;
  const latestMsg = (!ownerMsg && !partMsg) ? null : (!ownerMsg) ? partMsg : (!partMsg) ? ownerMsg :
    ((ownerMsg?.createdAt?.toMillis?.() ?? ownerMsg?.createdAt ?? 0) >= (partMsg?.createdAt?.toMillis?.() ?? partMsg?.createdAt ?? 0) ? ownerMsg : partMsg);
  const bubbleSenderName = latestMsg?.uid === roomData?.ownerId ? roomData?.ownerName : roomData?.participantName;

  const canUndo = histIdx > 0;
  const canRedo = histIdx < hist.length - 1;

  const tabs = [
    { id: 'items', label: 'İtem' },
    { id: 'wardrobe', label: 'Gardrop' },
    { id: 'chat', label: unreadChat > 0 ? `Sohbet (${unreadChat})` : 'Sohbet' },
    { id: 'radio', label: '🎵 Radyo' },
    ...(amIOwner ? [{ id: 'roomadmin', label: '⚙️ Oda' }] : []),
  ];

  return (
    <div className="room-shell" style={{ height: '100dvh', display: 'flex', flexDirection: 'column', background: '#07070f', overflow: 'hidden', overscrollBehavior: 'none' }}>
      <style>{BUBBLE_ANIM}</style>

      {toast && <Toast {...toast} />}
      {newWardrobeOpen && (
        <NewWardrobeModal onClose={() => setNewWardrobeOpen(false)}
          onConfirm={async name => { setNewWardrobeOpen(false); await handleAddWardrobe(name); }} />
      )}
      {addToWardrobePayload && (
        <AddToWardrobeModal
          onClose={() => setAddToWardrobePayload(null)}
          wardrobes={liveWardrobes}
          wardrobeSlots={wardrobeSlots}
          onAdd={handleConfirmAddToWardrobe}
        />
      )}

      {/* ── Avatar alanı ── */}
      <div className="room-stage" style={{ flexShrink: 0, height: 196, background: roomBg.bgColor || '#0a0a14', position: 'relative', overflow: 'hidden' }}>
        {roomBg.bgImageUrl && (
          <img src={roomBg.bgImageUrl} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', pointerEvents: 'none' }} />
        )}
        <RoomStageAvatar equippedItems={bigEq} slugMap={slugMap} />
        <div style={{ position: 'absolute', top: 8, left: 12, display: 'flex', alignItems: 'center', gap: 5 }}>
          <div style={{ width: 7, height: 7, borderRadius: '50%', background: bigOnline ? '#4ade80' : '#ef4444' }} />
          <span style={{ fontSize: 11, fontWeight: 700, color: 'rgba(255,255,255,0.7)' }}>{bigName}</span>
        </div>

        {/* İleri / Geri butonları */}
        {tab === 'items' && (
          <div style={{ position: 'absolute', top: 8, left: '50%', transform: 'translateX(-50%)', display: 'flex', gap: 5, zIndex: 20 }}>
            <button onClick={undo} disabled={!canUndo}
              style={{ padding: '4px 11px', borderRadius: 10, background: 'rgba(0,0,0,0.55)', border: `1px solid ${canUndo ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.06)'}`, color: canUndo ? '#e2e8f0' : '#1e293b', fontSize: 15, cursor: canUndo ? 'pointer' : 'default' }}>↩</button>
            <button onClick={redo} disabled={!canRedo}
              style={{ padding: '4px 11px', borderRadius: 10, background: 'rgba(0,0,0,0.55)', border: `1px solid ${canRedo ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.06)'}`, color: canRedo ? '#e2e8f0' : '#1e293b', fontSize: 15, cursor: canRedo ? 'pointer' : 'default' }}>↪</button>
          </div>
        )}

        {showBubbles && <MessageBubble message={latestMsg} senderName={bubbleSenderName} />}

        {/* Küçük avatar */}
        <div onClick={() => !waitingForOther && setFocusedSide(s => s === 'me' ? 'other' : 'me')}
          style={{ position: 'absolute', bottom: 8, right: 8, width: 80, background: '#111120', borderRadius: 14, border: '2px solid rgba(255,255,255,0.2)', overflow: 'hidden', cursor: waitingForOther ? 'default' : 'pointer', boxShadow: '0 4px 16px rgba(0,0,0,0.6)', display: 'flex', flexDirection: 'column', alignItems: 'center', minHeight: 94 }}>
          {waitingForOther
            ? <div style={{ height: 94, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, opacity: 0.35 }}><span style={{ fontSize: 20 }}>⌛</span><span style={{ fontSize: 8, color: '#475569' }}>Bekliyor</span></div>
            : <AvatarRender equippedItems={smallEq} slugMap={slugMap} size={80} />
          }
          {!waitingForOther && (
            <div style={{ position: 'absolute', top: 4, left: 5, display: 'flex', alignItems: 'center', gap: 3 }}>
              <div style={{ width: 5, height: 5, borderRadius: '50%', background: otherOnline ? '#4ade80' : '#ef4444' }} />
              <span style={{ fontSize: 7, fontWeight: 700, color: 'rgba(255,255,255,0.6)', maxWidth: 52, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{smallName}</span>
            </div>
          )}
        </div>

        <button onClick={() => setView(VIEWS.HOME)}
          style={{ position: 'absolute', top: 8, right: 10, padding: '4px 11px', borderRadius: 12, background: 'rgba(124,58,237,0.2)', border: '1px solid rgba(124,58,237,0.4)', color: '#a78bfa', fontSize: 10, fontWeight: 700, cursor: 'pointer' }}>
          🏠 Ana Sayfa
        </button>
        <span style={{ position: 'absolute', top: 30, right: 14, fontSize: 8, color: 'rgba(255,255,255,0.2)' }}>#{activeRoomId?.slice(0, 6)}</span>
      </div>

      {/* ── Tab bar ── */}
      <div className="room-tabs" style={{ display: 'flex', borderBottom: '1px solid rgba(255,255,255,0.06)', background: '#111118', flexShrink: 0, overflowX: 'auto' }}>
        {tabs.map(t => (
          <button key={t.id} onClick={() => { setTabAndRef(t.id); if (t.id === 'chat') setUnreadChat(0); }}
            style={{ flex: 1, minWidth: 58, padding: '10px 3px', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.03em', border: 'none', background: 'none', cursor: 'pointer', whiteSpace: 'nowrap', color: tab === t.id ? '#a78bfa' : '#334155', borderBottom: tab === t.id ? '2px solid #7c3aed' : '2px solid transparent' }}>
            {t.label}
          </button>
        ))}
      </div>

      {/* ── Tab içeriği ── */}
      <div className="room-main" style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column', minHeight: 0 }}>

        {/* İTEM SEKMESİ */}
        {tab === 'items' && (
          <div style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            {!itemsReady && itemsError ? (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, color: '#94a3b8', fontSize: 13 }}>
                Itemler şu an yüklenemiyor.
                <button onClick={() => { setItemsError(false); setItemsTry(n => n + 1); }} style={{ padding: '8px 16px', borderRadius: 10, border: 'none', background: '#7c3aed', color: '#fff', cursor: 'pointer' }}>Tekrar dene</button>
              </div>
            ) : !itemsReady ? (
              <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, color: '#334155' }}>
                <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
                <div style={{ width: 20, height: 20, borderRadius: '50%', border: '2px solid rgba(124,58,237,0.2)', borderTopColor: '#7c3aed', animation: 'spin 0.8s linear infinite' }} />
                <span style={{ fontSize: 13 }}>İtemler yükleniyor…</span>
              </div>
            ) : (
              <WardrobeEditor
                wardrobe={{ id: activeWardrobeId || 'room', name: '', equippedItems: myEquipped }}
                onBack={() => { }} onSave={() => { }}
                onEquippedChange={handleMyEquippedChange}
                slugMap={slugMap} bpSlugMap={bpSlugMap} bpIdMap={bpIdMap}
                typeGroups={typeGroups} backgrounds={backgrounds}
                itemsVersion={itemsVersion} user={user}
                isFav={isFav} toggleFav={toggleFav} getFavIds={getFavIds}
                roomMode={true}
                otherUid={otherUid}
                onSuggestToOther={handleSuggestToOther}
                onShareItemToChat={handleSuggestToOther}
                onSwipeLeftToChat={() => { setTabAndRef('chat'); setUnreadChat(0); }}
                onShareAvatarToRoom={handleShareAvatarToChat}
                initialSlot={jumpToSlot}
                onInitialSlotConsumed={() => setJumpToSlot(null)}
                onBgChange={setRoomBg}
              />
            )}
          </div>
        )}

        {/* GARDROP SEKMESİ */}
        {tab === 'wardrobe' && (
          <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', overscrollBehavior: 'contain' }}>
            <div style={{ padding: '12px 14px 8px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid rgba(255,255,255,0.06)', flexShrink: 0 }}>
              <div>
                <p style={{ fontSize: 13, fontWeight: 700, color: '#e2e8f0' }}>Gardroplarım</p>
                <p style={{ fontSize: 10, color: '#475569' }}>{liveWardrobes.length} / {wardrobeSlots} slot</p>
              </div>
              <button
                onClick={() => liveWardrobes.length < wardrobeSlots ? setNewWardrobeOpen(true) : showToast('Slot dolu!', false)}
                style={{ padding: '7px 14px', borderRadius: 11, border: 'none', background: liveWardrobes.length < wardrobeSlots ? 'linear-gradient(135deg,#7c3aed,#a855f7)' : 'rgba(255,255,255,0.05)', color: liveWardrobes.length < wardrobeSlots ? '#fff' : '#334155', fontSize: 11, fontWeight: 700, cursor: liveWardrobes.length < wardrobeSlots ? 'pointer' : 'default' }}>
                + Yeni
              </button>
            </div>
            <div style={{ flex: 1, padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 9 }}>
              {liveWardrobes.length === 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, paddingTop: 40, opacity: 0.5 }}>
                  <span style={{ fontSize: 40 }}>👗</span>
                  <p style={{ fontSize: 12, color: '#475569', textAlign: 'center' }}>Henüz gardrop yok.<br />+ Yeni ile oluştur.</p>
                </div>
              ) : liveWardrobes.map((w, i) => {
                const isActive = w.id === activeWardrobeId;
                const previewEq = { ...(w.equippedItems || DEFAULT_EQUIPPED), gravestoneId: null };
                return (
                  <div key={w.id || i} onClick={() => handleApplyWardrobe(w)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', borderRadius: 16,
                      background: isActive ? 'rgba(124,58,237,0.12)' : 'rgba(255,255,255,0.03)',
                      border: `1.5px solid ${isActive ? 'rgba(124,58,237,0.55)' : 'rgba(255,255,255,0.07)'}`,
                      cursor: 'pointer', transition: 'all 0.15s'
                    }}>
                    <div style={{ width: 56, height: 74, flexShrink: 0, position: 'relative', overflow: 'hidden', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
                      <AvatarRender equippedItems={previewEq} slugMap={slugMap} size={52} />
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 3 }}>
                        {isActive && <span style={{ fontSize: 9, fontWeight: 800, padding: '2px 7px', borderRadius: 20, background: 'rgba(168,85,247,0.25)', border: '1px solid rgba(168,85,247,0.5)', color: '#c4b5fd' }}>✏️ Düzenleniyor</span>}
                        <p style={{ fontSize: 13, fontWeight: 700, color: isActive ? '#e2e8f0' : '#94a3b8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{w.name || `Gardrop ${i + 1}`}</p>
                      </div>
                      <p style={{ fontSize: 10, color: '#334155' }}>{Object.entries(w.equippedItems || {}).filter(([k, v]) => v && !['skinColor', 'bodyPaintSlug'].includes(k)).length} item</p>
                    </div>
                    <div style={{ width: 28, height: 28, borderRadius: 8, background: isActive ? 'rgba(168,85,247,0.2)' : 'rgba(124,58,237,0.15)', border: `1px solid ${isActive ? 'rgba(168,85,247,0.4)' : 'rgba(124,58,237,0.3)'}`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, flexShrink: 0 }}>
                      {isActive ? '✓' : '›'}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* SOHBET SEKMESİ */}
        {tab === 'chat' && (
          <ChatTab
            showTip={tipClosedFor !== activeRoomId}
            onCloseTip={() => setTipClosedFor(activeRoomId)}
            roomId={activeRoomId}
            myUid={user?.uid}
            myName={myName}
            slugMap={slugMap}
            isFav={isFav}
            toggleFav={(type, id) => {
              const slot = Object.entries(SLOT_TO_TYPE).find(([, t]) => t === type)?.[0];
              handleFavFromChat(type, id, slot);
            }}
            onSwipeRight={() => { setTabAndRef('items'); }}
            onWearFromChat={handleWearFromChat}
            onAddToWardrobeFromChat={handleAddToWardrobeFromChat}
          />
        )}

        {tab === 'radio' && <RadioComingSoon />}

        {tab === 'roomadmin' && amIOwner && (
          <RoomAdminTab roomId={activeRoomId} roomData={roomData} myUid={user?.uid} myName={myName} onClose={leaveRoom} />
        )}
      </div>
    </div>
  );
}