/**
 * GameRoom.jsx
 * Bahis sistemi:
 *  - Oda açmak ücretsiz (0 altın)
 *  - Her tekrar oynada bahis belirlenir (0–100)
 *  - Kazanan tüm bahisi alır
 *  - Kaybeden koyduğunun %20'sini geri alır
 *  - Beraberde her iki taraf koyduklarını geri alır
 *  - Oyundan çıkan/atılan taraf parayı kayıpeder, kalan kazanır
 *
 * Tekrar oynama:
 *  - Tekrar Oyna'ya basınca bahis modal açılır
 *  - İstek Firestore'a yazılır (gameState.restartRequest)
 *  - Karşı taraf kabul/red edebilir
 *  - Her iki taraf kabul ederse yeni raund başlar, bahis önce kesilir
 */
import { useState, useEffect, useRef, useCallback } from 'react';
import {
  collection, doc, getDoc, setDoc, addDoc, updateDoc,
  onSnapshot, query, orderBy, serverTimestamp, runTransaction, limit,
} from 'firebase/firestore';
import { db } from './firebase';
import { useAuth } from './App';
import { loadItems } from './ItemCache';
import { buildSlugMap } from './utils';

import TicTacToe, {
  createInitialTicTacToeState,
  applyTicTacToeMove,
  restartTicTacToe,
} from './games/TicTacToe';

import Memory, {
  createInitialMemoryState,
  applyMemoryMove,
  resolveMemoryMismatch,
  restartMemory,
} from './games/Memory';

import Chess, {
  createInitialChessState,
  applyChessMove,
  applyChessTimeout,
  restartChess,
} from './games/Chess';

/* ── Sabitler ─────────────────────────────────────────── */
const HEARTBEAT_MS = 20000;
const MAX_BET = 500;
const MIN_BET = 10;
const MIN_TIME_MS = 1 * 60 * 1000;   // 1 dk
const MAX_TIME_MS = 30 * 60 * 1000;  // 30 dk
const DEFAULT_TIME_MS = 10 * 60 * 1000; // 10 dk

/* ── Oyun kaydı ───────────────────────────────────────── */
const GAME_REGISTRY = {
  tictactoe: {
    label: 'XOX', emoji: '❌', description: 'Klasik XOX oyunu',
    minPlayers: 2, maxPlayers: 2,
    createState: createInitialTicTacToeState,
    component: TicTacToe,
  },
  memory: {
    label: 'Hafıza', emoji: '🧠', description: '5×5 kart eşleştirme',
    minPlayers: 2, maxPlayers: 2,
    createState: createInitialMemoryState,
    component: Memory,
  },
  chess: {
    label: 'Satranç', emoji: '♟️', description: 'Klasik satranç, süre sınırlı',
    minPlayers: 2, maxPlayers: 2,
    createState: (timeLimitMs) => createInitialChessState(timeLimitMs || DEFAULT_TIME_MS),
    component: Chess,
    hasTimer: true,
  },
};

/* ── Yardımcılar ──────────────────────────────────────── */
function guardedSnapshot(buildQuery, onData, onErr) {
  let unsub = null; let cancelled = false;
  const t = setTimeout(() => {
    if (cancelled) return;
    unsub = onSnapshot(buildQuery(), onData, onErr || (() => { }));
  }, 0);
  return () => { cancelled = true; clearTimeout(t); if (unsub) unsub(); };
}

function hashPassword(pw) {
  let h = 0;
  for (let i = 0; i < pw.length; i++) h = (Math.imul(31, h) + pw.charCodeAt(i)) | 0;
  return h.toString(16);
}

function timeAgo(ts) {
  if (!ts) return '';
  const diff = Date.now() - (ts.toMillis ? ts.toMillis() : ts);
  if (diff < 60000) return 'Az önce';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} dk`;
  return `${Math.floor(diff / 3600000)} sa`;
}

export function genGameRoomCode() {
  return Math.random().toString(36).slice(2, 6).toUpperCase();
}

/* ── Toast ─────────────────────────────────────────────── */
function Toast({ msg, ok }) {
  return (
    <div style={{ position: 'fixed', top: 70, left: '50%', transform: 'translateX(-50%)', zIndex: 9999, padding: '10px 20px', borderRadius: 14, background: ok ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)', border: `1px solid ${ok ? 'rgba(34,197,94,0.4)' : 'rgba(239,68,68,0.4)'}`, color: ok ? '#4ade80' : '#f87171', fontSize: 13, fontWeight: 600, pointerEvents: 'none', whiteSpace: 'nowrap', boxShadow: '0 4px 20px rgba(0,0,0,0.4)' }}>{msg}</div>
  );
}

/* ── ToggleRow ─────────────────────────────────────────── */
function ToggleRow({ icon, label, sublabel, active, onToggle, activeColor = '#7c3aed', activeBg = 'rgba(124,58,237,0.12)' }) {
  return (
    <button onClick={onToggle} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px', borderRadius: 14, cursor: 'pointer', textAlign: 'left', border: `2px solid ${active ? activeColor : 'rgba(255,255,255,0.08)'}`, background: active ? activeBg : 'rgba(255,255,255,0.03)' }}>
      <span style={{ fontSize: 20, flexShrink: 0 }}>{icon}</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ fontSize: 13, fontWeight: 700, color: '#e2e8f0', marginBottom: sublabel ? 2 : 0 }}>{label}</p>
        {sublabel && <p style={{ fontSize: 11, color: '#475569' }}>{sublabel}</p>}
      </div>
      <div style={{ width: 38, height: 22, borderRadius: 11, flexShrink: 0, position: 'relative', background: active ? activeColor : 'rgba(255,255,255,0.1)', transition: 'background 0.2s' }}>
        <div style={{ position: 'absolute', top: 3, left: active ? 19 : 3, width: 16, height: 16, borderRadius: '50%', background: '#fff', transition: 'left 0.2s', boxShadow: '0 1px 4px rgba(0,0,0,0.4)' }} />
      </div>
    </button>
  );
}

/* ── Bahis Modal ───────────────────────────────────────── */
function BetModal({ myCoins, onConfirm, onCancel, isChess = false, currentTimeLimitMs = DEFAULT_TIME_MS }) {
  const [bet, setBet] = useState(0);
  const [timeLimitMs, setTimeLimitMs] = useState(currentTimeLimitMs);
  const canPlay = bet === 0 || myCoins >= bet;
  const maxBet = Math.min(MAX_BET, myCoins);

  function fmtMin(ms) {
    const m = Math.round(ms / 60000);
    return m === 1 ? '1 dk' : `${m} dk`;
  }

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 9500, background: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(6px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ width: '100%', maxWidth: 320, background: '#13131f', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 20, padding: '28px 22px', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <p style={{ fontSize: 17, fontWeight: 800, color: '#e2e8f0', textAlign: 'center' }}>para yatır</p>
        <p style={{ fontSize: 12, color: '#475569', textAlign: 'center', marginTop: -8 }}>
          Kazanan tüm parayı alır · Kaybeden %20 geri alır · Beraberlikte iade
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: '#94a3b8' }}>Bahis miktarı</span>
            <span style={{ fontSize: 13, fontWeight: 800, color: '#fbbf24' }}>🪙 {bet}</span>
          </div>
          <input type="range" min={0} max={maxBet} value={bet}
            onChange={e => setBet(Number(e.target.value))}
            style={{ width: '100%', accentColor: '#7c3aed' }} />
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: '#334155' }}>
            <span>0</span><span>{maxBet}</span>
          </div>
        </div>

        {/* Hızlı seçim */}
        <div style={{ display: 'flex', gap: 6 }}>
          {[0, 10, 50, 100, 500].filter(v => v <= maxBet).map(v => (
            <button key={v} onClick={() => setBet(v)}
              style={{ flex: 1, padding: '6px 0', borderRadius: 9, border: `1.5px solid ${bet === v ? '#7c3aed' : 'rgba(255,255,255,0.08)'}`, background: bet === v ? 'rgba(124,58,237,0.2)' : 'rgba(255,255,255,0.03)', color: bet === v ? '#a78bfa' : '#475569', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
              {v === 0 ? 'Yok' : v}
            </button>
          ))}
        </div>

        {/* Satranç süre ayarı */}
        {isChess && (
          <div style={{ borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 12, color: '#94a3b8' }}>⏱ Süre (kişi başı)</span>
              <span style={{ fontSize: 13, fontWeight: 800, color: '#a5b4fc' }}>{fmtMin(timeLimitMs)}</span>
            </div>
            <input type="range" min={1} max={30} value={Math.round(timeLimitMs / 60000)}
              onChange={e => setTimeLimitMs(Number(e.target.value) * 60000)}
              style={{ width: '100%', accentColor: '#6366f1' }} />
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: '#334155' }}>
              <span>1 dk</span><span>30 dk</span>
            </div>
            <div style={{ display: 'flex', gap: 5 }}>
              {[1, 3, 5, 10, 15, 30].map(m => (
                <button key={m} onClick={() => setTimeLimitMs(m * 60000)}
                  style={{ flex: 1, padding: '5px 0', borderRadius: 8, border: `1.5px solid ${timeLimitMs === m * 60000 ? '#6366f1' : 'rgba(255,255,255,0.08)'}`, background: timeLimitMs === m * 60000 ? 'rgba(99,102,241,0.2)' : 'rgba(255,255,255,0.03)', color: timeLimitMs === m * 60000 ? '#a5b4fc' : '#475569', fontSize: 10, fontWeight: 700, cursor: 'pointer' }}>
                  {m}
                </button>
              ))}
            </div>
          </div>
        )}

        <div style={{ background: 'rgba(234,179,8,0.08)', border: '1px solid rgba(234,179,8,0.2)', borderRadius: 10, padding: '8px 12px', fontSize: 11, color: '#94a3b8' }}>
          Bakiyen: <strong style={{ color: '#fbbf24' }}>🪙 {myCoins}</strong>
          {bet > 0 && <> · Kalan: <strong style={{ color: canPlay ? '#4ade80' : '#f87171' }}>🪙 {myCoins - bet}</strong></>}
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={onCancel}
            style={{ flex: 1, padding: '11px 0', borderRadius: 12, border: '1px solid rgba(255,255,255,0.1)', background: 'none', color: '#64748b', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
            İptal
          </button>
          <button onClick={() => onConfirm(bet, isChess ? timeLimitMs : undefined)} disabled={!canPlay}
            style={{
              flex: 2, padding: '11px 0', borderRadius: 12, border: 'none',
              background: canPlay ? 'linear-gradient(135deg,#7c3aed,#a855f7)' : 'rgba(255,255,255,0.06)',
              color: canPlay ? '#fff' : '#334155', fontSize: 13, fontWeight: 700, cursor: canPlay ? 'pointer' : 'default'
            }}>
            {bet > 0 ? `🪙 ${bet} Bahis ile Oyna` : 'Bahissiz Oyna'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Oda Kur Modal ─────────────────────────────────────── */
export function CreateGameRoomModal({ onClose, onCreated, coins, userDoc, user }) {
  const [gameType, setGameType] = useState('tictactoe');
  const [isPrivate, setIsPrivate] = useState(false);
  const [isHidden, setIsHidden] = useState(false);
  const [isAnon, setIsAnon] = useState(false);
  const [password, setPassword] = useState('');
  const [roomName, setRoomName] = useState('');
  const [initialBet, setInitialBet] = useState(0);
  const [timeLimitMs, setTimeLimitMs] = useState(DEFAULT_TIME_MS);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const myCoins = coins ?? 0;
  const game = GAME_REGISTRY[gameType];
  const maxBet = Math.min(MAX_BET, myCoins);

  function fmtMin(ms) {
    const m = Math.round(ms / 60000);
    return m === 1 ? '1 dk' : `${m} dk`;
  }

  const create = async () => {
    if (isPrivate && password.trim().length < 4) { setErr('Şifre en az 4 karakter olmalı'); return; }
    if (initialBet > myCoins) { setErr('Yetersiz altın'); return; }
    setBusy(true);
    try {
      const displayName = userDoc?.displayName || `user#${user.uid.slice(-4)}`;
      const finalName = roomName.trim() || `#${genGameRoomCode()}`;
      const shownOwner = isAnon ? 'Anonim' : displayName;
      const initialState = gameType === 'chess'
        ? createInitialChessState(timeLimitMs)
        : game.createState();

      const roomRef = await addDoc(collection(db, 'game_rooms'), {
        ownerId: user.uid,
        ownerName: displayName,
        ownerDisplayName: shownOwner,
        roomName: finalName,
        gameType,
        isAnon,
        participantId: null,
        participantName: null,
        isActive: true,
        isPrivate,
        isHidden,
        region: userDoc?.regions?.[0] ?? 1,
        passwordHash: isPrivate ? hashPassword(password.trim()) : null,
        gameState: initialState,
        currentBet: 0,
        pendingBet: initialBet,
        chessTimeLimitMs: gameType === 'chess' ? timeLimitMs : null,
        playerX: { uid: user.uid, name: displayName, equippedItems: userDoc?.equippedItems || null },
        playerO: null,
        createdAt: serverTimestamp(),
        lastActivity: serverTimestamp(),
      });

      await updateDoc(doc(db, 'users', user.uid), { activeGameRoomId: roomRef.id });
      onCreated(roomRef.id);
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 9000, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(6px)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
      <div onClick={e => e.stopPropagation()} style={{ width: '90%', maxWidth: '500px',margin : 'auto', background: '#13131f', borderRadius: '20px 20px 0 0', border: '1px solid rgba(255,255,255,0.1)', padding: '28px 24px 44px', display: 'flex', flexDirection: 'column', gap: 14 ,maxHeight: '90vh',overflowY:"auto"}}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.15)', margin: '0 auto -4px' }} />
        <p style={{ fontSize: 18, fontWeight: 800, color: '#e2e8f0', textAlign: 'center' }}>🎮 Oyun Odası Kur</p>
        <p style={{ fontSize: 12, color: '#475569', textAlign: 'center', marginTop: -8 }}>oyunlarda para koyup kazanabilirsiniz</p>

        {/* Oyun seçimi */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {Object.entries(GAME_REGISTRY).map(([key, g]) => (
            <button key={key} onClick={() => setGameType(key)}
              style={{
                flex: 1, minWidth: 90, display: 'flex', alignItems: 'center', gap: 9, padding: '10px 12px',
                borderRadius: 12, cursor: 'pointer', textAlign: 'left',
                border: `1.5px solid ${gameType === key ? '#7c3aed' : 'rgba(255,255,255,0.07)'}`,
                background: gameType === key ? 'rgba(124,58,237,0.12)' : 'rgba(255,255,255,0.02)',
              }}>
              <span style={{ fontSize: 20, flexShrink: 0 }}>{g.emoji}</span>
              <div style={{ minWidth: 0 }}>
                <p style={{ fontSize: 12, fontWeight: 700, color: '#e2e8f0' }}>{g.label}</p>
                <p style={{ fontSize: 10, color: '#475569' }}>{g.description}</p>
              </div>
            </button>
          ))}
        </div>

        {/* Satranç süre ayarı */}
        {gameType === 'chess' && (
          <div style={{ padding: '14px', borderRadius: 14, background: 'rgba(99,102,241,0.06)', border: '1px solid rgba(99,102,241,0.25)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: '#94a3b8' }}>⏱ Kişi Başı Süre</span>
              <span style={{ fontSize: 14, fontWeight: 900, color: '#a5b4fc' }}>{fmtMin(timeLimitMs)}</span>
            </div>
            <input type="range" min={1} max={30} value={Math.round(timeLimitMs / 60000)}
              onChange={e => setTimeLimitMs(Number(e.target.value) * 60000)}
              style={{ width: '100%', accentColor: '#6366f1', marginBottom: 8 }} />
            <div style={{ display: 'flex', gap: 5 }}>
              {[1, 3, 5, 10, 15, 30].map(m => (
                <button key={m} onClick={() => setTimeLimitMs(m * 60000)}
                  style={{ flex: 1, padding: '5px 0', borderRadius: 8, border: `1.5px solid ${timeLimitMs === m * 60000 ? '#6366f1' : 'rgba(255,255,255,0.08)'}`, background: timeLimitMs === m * 60000 ? 'rgba(99,102,241,0.2)' : 'rgba(255,255,255,0.03)', color: timeLimitMs === m * 60000 ? '#a5b4fc' : '#475569', fontSize: 10, fontWeight: 700, cursor: 'pointer' }}>
                  {m}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Oda adı */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '11px 14px', borderRadius: 12, border: '1.5px solid rgba(255,255,255,0.12)', background: 'rgba(255,255,255,0.04)' }}>
          <span style={{ fontSize: 15, color: '#475569' }}>🏷️</span>
          <input value={roomName} onChange={e => { setRoomName(e.target.value.slice(0, 40)); setErr(''); }}
            placeholder="Oda adı (boş bırakırsan #KOD olur)"
            style={{ flex: 1, background: 'none', border: 'none', color: '#e2e8f0', fontSize: 14, outline: 'none' }} />
        </div>

        {/* Başlangıç Bahisi */}
        <div style={{ padding: '14px', borderRadius: 14, background: 'rgba(234,179,8,0.06)', border: '1px solid rgba(234,179,8,0.2)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: '#94a3b8' }}>🪙 Başlangıç Bahisi</span>
            <span style={{ fontSize: 14, fontWeight: 900, color: initialBet > 0 ? '#fbbf24' : '#334155' }}>
              {initialBet > 0 ? `🪙 ${initialBet}` : 'Bahissiz'}
            </span>
          </div>
          <input type="range" min={0} max={maxBet} value={initialBet}
            onChange={e => { setInitialBet(Number(e.target.value)); setErr(''); }}
            style={{ width: '100%', accentColor: '#f59e0b', marginBottom: 8 }} />
          <div style={{ display: 'flex', gap: 6 }}>
            {[0, 10, 50, 100, 500].filter(v => v <= maxBet).map(v => (
              <button key={v} onClick={() => setInitialBet(v)}
                style={{ flex: 1, padding: '5px 0', borderRadius: 8, border: `1.5px solid ${initialBet === v ? '#f59e0b' : 'rgba(255,255,255,0.08)'}`, background: initialBet === v ? 'rgba(245,158,11,0.18)' : 'rgba(255,255,255,0.03)', color: initialBet === v ? '#fbbf24' : '#475569', fontSize: 10, fontWeight: 700, cursor: 'pointer' }}>
                {v === 0 ? 'Yok' : v}
              </button>
            ))}
          </div>
          <p style={{ fontSize: 10, color: '#475569', marginTop: 8 }}>
            Bakiye: <strong style={{ color: '#fbbf24' }}>🪙 {myCoins}</strong>
            {initialBet > 0 && <> · Katılımcı da aynı miktarı koyar · Kazanan <strong style={{ color: '#4ade80' }}>+🪙{initialBet}</strong> alır</>}
          </p>
        </div>

        {/* Tip */}
        <div style={{ display: 'flex', gap: 8 }}>
          {[{ val: false, label: 'Açık', icon: '🌐' }, { val: true, label: 'Şifreli', icon: '🔒' }].map(opt => (
            <button key={String(opt.val)} onClick={() => setIsPrivate(opt.val)}
              style={{
                flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, padding: '12px 10px', borderRadius: 14, cursor: 'pointer',
                border: `2px solid ${isPrivate === opt.val ? '#7c3aed' : 'rgba(255,255,255,0.08)'}`,
                background: isPrivate === opt.val ? 'rgba(124,58,237,0.15)' : 'rgba(255,255,255,0.03)'
              }}>
              <span style={{ fontSize: 22 }}>{opt.icon}</span>
              <p style={{ fontSize: 12, fontWeight: 700, color: '#e2e8f0' }}>{opt.label}</p>
            </button>
          ))}
        </div>

        {isPrivate && (
          <input value={password} onChange={e => { setPassword(e.target.value); setErr(''); }}
            placeholder="Şifre (min 4 karakter)" type="password"
            style={{ padding: '12px 14px', borderRadius: 12, border: `1.5px solid ${err ? 'rgba(239,68,68,0.5)' : 'rgba(255,255,255,0.12)'}`, background: 'rgba(255,255,255,0.04)', color: '#e2e8f0', fontSize: 14, outline: 'none' }} />
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <ToggleRow icon="👁️‍🗨️" label="Listede Gizle" sublabel="Sadece arama veya davet ile bulunabilir"
            active={isHidden} onToggle={() => setIsHidden(h => !h)} activeColor="#fbbf24" activeBg="rgba(251,191,36,0.08)" />
          <ToggleRow icon="🥷" label="Anonim Ol" sublabel="Kullanıcı adın listede gözükmez"
            active={isAnon} onToggle={() => setIsAnon(a => !a)} activeColor="#64748b" activeBg="rgba(100,116,139,0.1)" />
        </div>

        {err && <p style={{ fontSize: 12, color: '#f87171', textAlign: 'center' }}>{err}</p>}

        <button onClick={create} disabled={busy}
          style={{ padding: '14px 0', borderRadius: 14, border: 'none', background: 'linear-gradient(135deg,#7c3aed,#a855f7)', color: '#fff', fontSize: 14, fontWeight: 700, cursor: 'pointer', boxShadow: '0 4px 18px rgba(124,58,237,0.4)', opacity: busy ? 0.7 : 1 }}>
          {busy ? 'Oluşturuluyor…' : initialBet > 0 ? `🪙 ${initialBet} Bahisli Oda Kur` : 'Oyun Odası Kur 🎮'}
        </button>
      </div>
    </div>
  );
}

/* ── Banner (Home'da aktif oda) ────────────────────────── */
export function GameRoomBanner({ roomId, onEnter, onLeave }) {
  return (
    <div style={{ margin: '10px 16px 0', padding: '14px 16px', borderRadius: 18, background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.25)', display: 'flex', alignItems: 'center', gap: 12 }}>
      <span style={{ fontSize: 22 }}>🎮</span>
      <div style={{ flex: 1 }}>
        <p style={{ fontSize: 13, fontWeight: 700, color: '#e2e8f0', marginBottom: 2 }}>Aktif oyun odasındasın</p>
        <p style={{ fontSize: 11, color: '#fbbf24' }}>#{roomId?.slice(0, 6)}</p>
      </div>
      <button onClick={onEnter} style={{ padding: '7px 14px', borderRadius: 10, border: 'none', background: 'rgba(245,158,11,0.2)', color: '#fbbf24', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>Geri Dön →</button>
      <button onClick={onLeave} style={{ padding: '7px 12px', borderRadius: 10, border: '1px solid rgba(239,68,68,0.3)', background: 'rgba(239,68,68,0.08)', color: '#f87171', fontSize: 12, cursor: 'pointer' }}>Çık</button>
    </div>
  );
}

/* ── Sohbet ────────────────────────────────────────────── */
function ChatMessage({ msg, myUid }) {
  const isMe = msg.uid === myUid;
  const isSystem = msg.uid === 'system';
  if (isSystem) return (
    <div style={{ textAlign: 'center', padding: '3px 0' }}>
      <span style={{ fontSize: 10, color: '#334155', background: 'rgba(255,255,255,0.04)', padding: '3px 10px', borderRadius: 20 }}>{msg.text}</span>
    </div>
  );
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

function ChatTab({ roomId, myUid, myName }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const bottomRef = useRef(null);

  useEffect(() => {
    if (!roomId) return;
    return guardedSnapshot(
      () => query(collection(db, 'game_rooms', roomId, 'messages'), orderBy('createdAt', 'asc'), limit(120)),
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
      await addDoc(collection(db, 'game_rooms', roomId, 'messages'), { uid: myUid, displayName: myName, text, type: 'text', createdAt: serverTimestamp() });
    } catch { }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <div style={{ flex: 1, overflowY: 'auto', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 6, WebkitOverflowScrolling: 'touch', overscrollBehavior: 'contain' }}>
        {messages.length === 0 && (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <p style={{ fontSize: 12, color: '#1e293b' }}>Henüz mesaj yok.</p>
          </div>
        )}
        {messages.map(m => <ChatMessage key={m.id} msg={m} myUid={myUid} />)}
        <div ref={bottomRef} style={{ height: 1 }} />
      </div>
      <div style={{ padding: '8px 10px', borderTop: '1px solid rgba(255,255,255,0.06)', background: '#0f0f1a', flexShrink: 0 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <div style={{ flex: 1, background: 'rgba(255,255,255,0.06)', borderRadius: 20, border: '1px solid rgba(255,255,255,0.1)', display: 'flex', alignItems: 'center', minHeight: 44, padding: '0 4px 0 14px' }}>
            <input value={input} onChange={e => setInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
              placeholder="Mesaj yaz…" maxLength={300}
              autoComplete="off" autoCorrect="off" spellCheck={false} inputMode="text" enterKeyHint="send"
              style={{ flex: 1, background: 'none', border: 'none', color: '#e2e8f0', fontSize: 15, outline: 'none', padding: '12px 0', lineHeight: '1.4', minWidth: 0 }} />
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

/* ── Oda Yönetim Tab ───────────────────────────────────── */
function RoomAdminTab({ roomId, roomData, myUid, myName, onClose }) {
  const [busy, setBusy] = useState(false);
  const [friends, setFriends] = useState([]);
  const [inviting, setInviting] = useState(null);
  const [inviteMsg, setInviteMsg] = useState(null);

  useEffect(() => {
    if (!myUid) return;
    const unsub = onSnapshot(doc(db, 'users', myUid), snap => {
      if (!snap.exists()) return;
      const ids = snap.data().friends || [];
      if (!ids.length) { setFriends([]); return; }
      Promise.all(ids.map(id => getDoc(doc(db, 'users', id)).then(s => s.exists() ? { uid: id, name: s.data().displayName || `user#${id.slice(-4)}` } : null)))
        .then(res => setFriends(res.filter(Boolean)));
    }, () => { });
    return unsub;
  }, [myUid]);

  const sendInvite = async fuid => {
    setInviting(fuid);
    try {
      await setDoc(doc(db, 'gameRoomInvites', `${roomId}_${fuid}`), {
        invitedUid: fuid, inviterUid: myUid, inviterName: myName,
        roomId, roomName: roomData?.roomName || `${myName}'nin Odası`,
        gameType: roomData?.gameType || 'tictactoe',
        accepted: false, invitedAt: serverTimestamp(), type: 'game_room',
      });
      setInviteMsg({ uid: fuid, ok: true });
    } catch { setInviteMsg({ uid: fuid, ok: false }); }
    setInviting(null);
    setTimeout(() => setInviteMsg(null), 3000);
  };

  const closeRoom = async () => {
    setBusy(true);
    try {
      if (roomData?.participantId)
        await updateDoc(doc(db, 'users', roomData.participantId), { activeGameRoomId: null }).catch(() => { });
      await updateDoc(doc(db, 'game_rooms', roomId), { isActive: false });
      onClose();
    } catch { }
    setBusy(false);
  };

  return (
    <div style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: 12, overflowY: 'auto', flex: 1 }}>
      <p style={{ fontSize: 11, fontWeight: 700, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.1em' }}>Oda Yönetimi</p>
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
      <div style={{ background: 'rgba(239,68,68,0.05)', border: '1px solid rgba(239,68,68,0.2)', borderRadius: 14, padding: '12px 14px' }}>
        <p style={{ fontSize: 12, color: '#f87171', marginBottom: 8 }}>Odayı kalıcı olarak kapat:</p>
        <button onClick={closeRoom} disabled={busy} style={{ padding: '10px 0', width: '100%', borderRadius: 10, border: 'none', background: 'rgba(239,68,68,0.15)', color: '#f87171', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
          {busy ? '…' : '🔒 Odayı Kapat'}
        </button>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════
   ANA GAME ROOM BİLEŞENİ
════════════════════════════════════════════════════════ */
export default function GameRoom() {
  const { user, userDoc, setView, VIEWS, refreshUserDoc } = useAuth();

  const [activeRoomId, setActiveRoomId] = useState(() =>
    sessionStorage.getItem('ww_game_room') || sessionStorage.getItem('ww_game_join') || null
  );
  const [roomData, setRoomData] = useState(null);
  const [toast, setToast] = useState(null);
  const [tab, setTab] = useState('game');
  const [unreadChat, setUnreadChat] = useState(0);
  const [betModal, setBetModal] = useState(false); // tekrar oyna basınca açılır

  // slug map for avatars
  const [slugMap, setSlugMap] = useState({});
  const [itemsReady, setItemsReady] = useState(false);

  const heartbeatRef = useRef(null);
  const roomConfirmedRef = useRef(false);
  const joiningRef = useRef(false);
  const tabRef = useRef('game');

  const setTabAndRef = useCallback(t => { setTab(t); tabRef.current = t; }, []);

  const myName = userDoc?.displayName || `user#${user?.uid?.slice(-4)}`;
  const isOwner = roomData?.ownerId === user?.uid;
  const isParticipant = roomData?.participantId === user?.uid;
  const myRole = isOwner ? 'X' : isParticipant ? 'O' : null;
  const inRoom = !!(activeRoomId && (isOwner || isParticipant || roomData === null));
  const myCoins = userDoc?.coins ?? 0;

  const showToast = useCallback((msg, ok = true) => {
    setToast({ msg, ok }); setTimeout(() => setToast(null), 3500);
  }, []);

  /* ── Items (avatar için) ───────────────────────────── */
  useEffect(() => {
    loadItems(() => { }).then(({ avatarItems }) => {
      setSlugMap(buildSlugMap(avatarItems));
      setItemsReady(true);
    }).catch(() => setItemsReady(true));
  }, []);

  /* ── Kendi equipped'ini oda dokümanına sync et ─────── */
  useEffect(() => {
    if (!activeRoomId || !user?.uid || !userDoc?.equippedItems) return;
    const myPlayerKey = isOwner ? 'playerX' : isParticipant ? 'playerO' : null;
    if (!myPlayerKey || !roomData) return;
    const currentPlayer = roomData[myPlayerKey];
    // Sadece değiştiyse yaz
    if (JSON.stringify(currentPlayer?.equippedItems) === JSON.stringify(userDoc.equippedItems)) return;
    updateDoc(doc(db, 'game_rooms', activeRoomId), {
      [`${myPlayerKey}.equippedItems`]: userDoc.equippedItems,
    }).catch(() => { });
  }, [userDoc?.equippedItems, activeRoomId, isOwner, isParticipant]); // eslint-disable-line

  /* ── Oda dinleyici ─────────────────────────────────── */
  useEffect(() => {
    if (!activeRoomId) { setRoomData(null); roomConfirmedRef.current = false; return; }
    roomConfirmedRef.current = false;
    return guardedSnapshot(
      () => doc(db, 'game_rooms', activeRoomId),
      async snap => {
        if (!snap.exists() || !snap.data().isActive) {
          if (user?.uid) updateDoc(doc(db, 'users', user.uid), { activeGameRoomId: null }).catch(() => { });
          sessionStorage.removeItem('ww_game_room');
          sessionStorage.removeItem('ww_game_join');
          roomConfirmedRef.current = false;
          setActiveRoomId(null); setRoomData(null);
          showToast('Oda kapandı 🔒', false);
          setView(VIEWS.HOME);
          return;
        }
        const rd = { id: snap.id, ...snap.data() };
        if (rd.ownerId === user?.uid || rd.participantId === user?.uid) {
          roomConfirmedRef.current = true;
          setRoomData(rd);
          return;
        }
        if (joiningRef.current || !roomConfirmedRef.current) { setRoomData(rd); return; }
        if (user?.uid) updateDoc(doc(db, 'users', user.uid), { activeGameRoomId: null }).catch(() => { });
        sessionStorage.removeItem('ww_game_room');
        sessionStorage.removeItem('ww_game_join');
        setActiveRoomId(null); setRoomData(null);
        showToast('Odadan çıkarıldın 👢', false);
        setView(VIEWS.HOME);
      },
    );
  }, [activeRoomId, user?.uid, setView]); // eslint-disable-line

  /* ── Heartbeat ─────────────────────────────────────── */
  useEffect(() => {
    if (!activeRoomId || !user?.uid) return;
    const write = async (online = true) => {
      try {
        await setDoc(doc(db, 'game_rooms', activeRoomId, 'presence', user.uid), { online, lastSeen: serverTimestamp() }, { merge: true });
        if (online) updateDoc(doc(db, 'game_rooms', activeRoomId), { lastActivity: serverTimestamp() }).catch(() => { });
      } catch { }
    };
    write(true);
    heartbeatRef.current = setInterval(() => write(true), HEARTBEAT_MS);
    const onBlur = () => write(false);
    const onFocus = () => write(true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    return () => { clearInterval(heartbeatRef.current); window.removeEventListener('blur', onBlur); window.removeEventListener('focus', onFocus); write(false); };
  }, [activeRoomId, user?.uid]);

  /* ── Unread chat ───────────────────────────────────── */
  const lastSeenMsgRef = useRef(null);
  useEffect(() => {
    if (!activeRoomId) return;
    return guardedSnapshot(
      () => query(collection(db, 'game_rooms', activeRoomId, 'messages'), orderBy('createdAt', 'desc'), limit(1)),
      snap => {
        if (!snap.empty) {
          const msg = { id: snap.docs[0].id, ...snap.docs[0].data() };
          if (msg.id === lastSeenMsgRef.current) return;
          lastSeenMsgRef.current = msg.id;
          if (tabRef.current !== 'chat' && msg.uid !== user?.uid && msg.uid !== 'system')
            setUnreadChat(p => p + 1);
        }
      },
    );
  }, [activeRoomId]);

  /* ── Davet ile katıl ───────────────────────────────── */
  useEffect(() => {
    const joinId = sessionStorage.getItem('ww_game_join');
    if (!joinId || !user?.uid) return;
    if (sessionStorage.getItem('ww_game_room')) { sessionStorage.removeItem('ww_game_join'); return; }
    sessionStorage.removeItem('ww_game_join');
    getDoc(doc(db, 'game_rooms', joinId)).then(async snap => {
      if (!snap.exists() || !snap.data().isActive) { showToast('Oda artık mevcut değil 🔒', false); setActiveRoomId(null); setView(VIEWS.HOME); return; }
      const rd = snap.data();
      if (rd.participantId && rd.participantId !== user.uid) { showToast('Oda dolu 🔒', false); setActiveRoomId(null); setView(VIEWS.HOME); return; }
      await joinRoom({ id: snap.id, ...rd }, '__verified__');
    }).catch(() => { setActiveRoomId(null); setView(VIEWS.HOME); });
  }, [user?.uid]); // eslint-disable-line

  /* ── Katıl ─────────────────────────────────────────── */
  const joinRoom = async (room, passwordInput = null) => {
    if (!user) return;
    if (room.ownerId === user.uid || room.participantId === user.uid) {
      sessionStorage.setItem('ww_game_room', room.id);
      setActiveRoomId(room.id);
      try { await updateDoc(doc(db, 'users', user.uid), { activeGameRoomId: room.id }); } catch { }
      return;
    }
    const existingSnap = await getDoc(doc(db, 'users', user.uid)).catch(() => null);
    const existingId = existingSnap?.data()?.activeGameRoomId;
    if (existingId && existingId !== room.id) {
      showToast('Önce mevcut oyun odandan çıkmalısın!', false);
      if (!sessionStorage.getItem('ww_game_room')) setActiveRoomId(null);
      setView(VIEWS.HOME);
      return;
    }
    if (room.isPrivate && passwordInput !== '__verified__') {
      if (!passwordInput) { if (!sessionStorage.getItem('ww_game_room')) setActiveRoomId(null); return; }
      if (hashPassword(passwordInput) !== room.passwordHash) return 'wrong';
    }

    // pendingBet varsa katılımcının yeterli altını olmalı
    const pendingBet = room.pendingBet || 0;
    if (pendingBet > 0) {
      const myCurrentCoins = existingSnap?.data()?.coins ?? myCoins;
      if (myCurrentCoins < pendingBet) {
        showToast(`Bu odaya girmek için 🪙${pendingBet} gerekiyor`, false);
        setView(VIEWS.HOME);
        return;
      }
    }

    joiningRef.current = true;
    try {
      const displayName = userDoc?.displayName || `user#${user.uid.slice(-4)}`;
      const roomRef = doc(db, 'game_rooms', room.id);

      if (pendingBet > 0) {
        // Transaction: hem owner'dan hem participant'tan kes, currentBet yaz
        await runTransaction(db, async tx => {
          const snap = await tx.get(roomRef);
          if (!snap.exists() || !snap.data().isActive) throw new Error('Oda kopuk');
          if (snap.data().participantId) throw new Error('ODA_DOLU');
          const oSnap = await tx.get(doc(db, 'users', room.ownerId));
          const pSnap = await tx.get(doc(db, 'users', user.uid));
          const oCoins = oSnap.data()?.coins ?? 0;
          const pCoins = pSnap.data()?.coins ?? 0;
          if (oCoins < pendingBet || pCoins < pendingBet) throw new Error('INSUFFICIENT');
          tx.update(doc(db, 'users', room.ownerId), { coins: oCoins - pendingBet });
          tx.update(doc(db, 'users', user.uid), { coins: pCoins - pendingBet, activeGameRoomId: room.id });
          tx.update(roomRef, {
            participantId: user.uid, participantName: displayName, joinedAt: serverTimestamp(),
            playerO: { uid: user.uid, name: displayName, equippedItems: userDoc?.equippedItems || null },
            currentBet: pendingBet, pendingBet: 0,
          });
        });
      } else {
        await runTransaction(db, async tx => {
          const snap = await tx.get(roomRef);
          if (!snap.exists() || !snap.data().isActive) throw new Error('Oda kopuk');
          if (snap.data().participantId) throw new Error('ODA_DOLU');
          tx.update(roomRef, {
            participantId: user.uid, participantName: displayName, joinedAt: serverTimestamp(),
            playerO: { uid: user.uid, name: displayName, equippedItems: userDoc?.equippedItems || null },
          });
        });
        await updateDoc(doc(db, 'users', user.uid), { activeGameRoomId: room.id });
      }

      sessionStorage.setItem('ww_game_room', room.id);
      setActiveRoomId(room.id);
      const betMsg = pendingBet > 0 ? ` 🪙 ${pendingBet} bahis ile` : '';
      await addDoc(collection(db, 'game_rooms', room.id, 'messages'), {
        uid: 'system', displayName: 'Sistem',
        text: `${displayName} odaya katıldı!${betMsg} Oyun başlıyor ⚡`,
        createdAt: serverTimestamp(),
      });
      showToast(pendingBet > 0 ? `Oyuna katıldın! 🪙${pendingBet} bahis kesildi` : 'Oyun odasına katıldın! 🎮');
    } catch (e) {
      joiningRef.current = false;
      if (!sessionStorage.getItem('ww_game_room')) setActiveRoomId(null);
      if (e.message === 'ODA_DOLU') showToast('Oda dolu 😔', false);
      else if (e.message === 'Oda kopuk') showToast('Oda kapanmış 🔒', false);
      else if (e.message === 'INSUFFICIENT') showToast('Yetersiz altın', false);
      else showToast(e.message || 'Katılım başarısız', false);
      setView(VIEWS.HOME);
      return;
    }
    setTimeout(() => { joiningRef.current = false; }, 2000);
  };

  /* ── Bahis dağıtımı ────────────────────────────────── */
  // Bahis mantığı:
  //   Her raund başlangıcında her iki oyuncudan da `bet` kesilir → pot = bet * 2
  //   Kazanan tüm potu alır  → net +bet
  //   Kaybeden zaten kesilmişti  → net -bet
  //   Beraberde ikisi de kendi bet'ini geri alır → net 0
  //   Çıkma: çıkan kaybeder (zaten kesildi), kalan potu alır → net +bet
  const settleBet = useCallback(async (winnerRole, quitterRole = null) => {
    if (!roomData) return;
    const bet = roomData.currentBet || 0;
    if (bet <= 0) return;

    const ownerUid = roomData.ownerId;
    const partUid = roomData.participantId;
    const ownerName = roomData.ownerName || 'X';
    const partName = roomData.participantName || 'O';
    const gameName = GAME_REGISTRY[roomData.gameType]?.label || 'Oyun';
    if (!ownerUid || !partUid) return;

    // ownerDelta / partDelta: raund başında zaten -bet kesildi.
    // Kazanan için ek +pot (bet*2), beraberlikte ek +bet (kendi koyduğu geri)
    let ownerDelta = 0;
    let partDelta = 0;
    let resultText = '';
    let ownerWon = null; // true | false | null(berabere)
    let partWon = null;
    let ownerMsg = '';
    let partMsg = '';

    if (quitterRole) {
      if (quitterRole === 'X') {
        partDelta = bet * 2;           // kalan potu alır
        resultText = `${partName} kazandı (rakip çıktı) — 🪙 +${bet}`;
        ownerWon = false; ownerMsg = 'Oyundan çıktın — bahis kaybedildi';
        partWon = true; partMsg = `${ownerName} oyundan çıktı — kazandın! 🎉`;
      } else {
        ownerDelta = bet * 2;
        resultText = `${ownerName} kazandı (rakip çıktı) — 🪙 +${bet}`;
        ownerWon = true; ownerMsg = `${partName} oyundan çıktı — kazandın! 🎉`;
        partWon = false; partMsg = 'Oyundan çıktın — bahis kaybedildi';
      }
    } else if (winnerRole === 'draw') {
      ownerDelta = bet;   // koyduğunu geri al
      partDelta = bet;
      resultText = 'Berabere! Bahisler iade edildi 🤝';
      ownerWon = null; ownerMsg = 'Berabere — bahis iade edildi';
      partWon = null; partMsg = 'Berabere — bahis iade edildi';
    } else if (winnerRole === 'X') {
      ownerDelta = bet * 2;
      resultText = `${ownerName} kazandı — 🪙 +${bet}`;
      ownerWon = true; ownerMsg = `Kazandın! +🪙${bet} 🎉`;
      partWon = false; partMsg = `${ownerName} kazandı — 🪙${bet} kaybedildi`;
    } else if (winnerRole === 'O') {
      partDelta = bet * 2;
      resultText = `${partName} kazandı — 🪙 +${bet}`;
      ownerWon = false; ownerMsg = `${partName} kazandı — 🪙${bet} kaybedildi`;
      partWon = true; partMsg = `Kazandın! +🪙${bet} 🎉`;
    }

    // Transaction ile güvenli güncelleme
    try {
      await runTransaction(db, async tx => {
        const oSnap = await tx.get(doc(db, 'users', ownerUid));
        const pSnap = await tx.get(doc(db, 'users', partUid));
        const oCoins = oSnap.data()?.coins ?? 0;
        const pCoins = pSnap.data()?.coins ?? 0;
        if (ownerDelta > 0)
          tx.update(doc(db, 'users', ownerUid), { coins: oCoins + ownerDelta });
        if (partDelta > 0)
          tx.update(doc(db, 'users', partUid), { coins: pCoins + partDelta });
      });
    } catch { return; }

    // Sohbet bildirimi
    if (resultText) {
      addDoc(collection(db, 'game_rooms', activeRoomId, 'messages'), {
        uid: 'system', displayName: 'Sistem', text: `🪙 ${resultText}`, createdAt: serverTimestamp(),
      }).catch(() => { });
    }

    // Bildirimler koleksiyonu — her iki oyuncuya bet_result
    const notifBase = { type: 'bet_result', read: false, createdAt: serverTimestamp() };
    addDoc(collection(db, 'notifications'), {
      ...notifBase, userId: ownerUid,
      data: { message: ownerMsg, bet, delta: ownerDelta - bet, won: ownerWon, gameName, roomName: roomData.roomName || '' },
    }).catch(() => { });
    addDoc(collection(db, 'notifications'), {
      ...notifBase, userId: partUid,
      data: { message: partMsg, bet, delta: partDelta - bet, won: partWon, gameName, roomName: roomData.roomName || '' },
    }).catch(() => { });

    // Bahisi sıfırla
    updateDoc(doc(db, 'game_rooms', activeRoomId), { currentBet: 0 }).catch(() => { });
  }, [roomData, activeRoomId]);

  /* ── Hamle ─────────────────────────────────────────── */
  const handleMove = useCallback(async (moveData) => {
    if (!activeRoomId || !roomData || !myRole) return;

    const gameType = roomData.gameType || 'tictactoe';
    let newState;

    if (gameType === 'chess') {
      // Teslim ol
      if (moveData?.resign) {
        const winner = myRole === 'X' ? 'O' : 'X';
        newState = {
          ...roomData.gameState,
          winner,
          winReason: 'resign',
          scoreX: winner === 'X' ? (roomData.gameState.scoreX || 0) + 1 : (roomData.gameState.scoreX || 0),
          scoreO: winner === 'O' ? (roomData.gameState.scoreO || 0) + 1 : (roomData.gameState.scoreO || 0),
        };
      } else {
        newState = applyChessMove(roomData.gameState, moveData);
        // Hamle yapılınca açık beraberlik teklifini temizle
        if (newState !== roomData.gameState && newState.drawOffer) {
          newState = { ...newState, drawOffer: null };
        }
      }
    } else if (gameType === 'memory') {
      newState = applyMemoryMove(roomData.gameState, moveData, myRole);
    } else {
      newState = applyTicTacToeMove(roomData.gameState, moveData, myRole);
    }

    if (newState === roomData.gameState) return;

    try {
      await updateDoc(doc(db, 'game_rooms', activeRoomId), { gameState: newState, lastActivity: serverTimestamp() });

      // Memory: mismatch durumunda 1sn sonra kartları kapat
      if (gameType === 'memory' && newState.mismatch) {
        setTimeout(async () => {
          try {
            const snap = await getDoc(doc(db, 'game_rooms', activeRoomId));
            if (!snap.exists()) return;
            const cur = snap.data().gameState;
            if (!cur?.mismatch) return;
            const resolved = resolveMemoryMismatch(cur);
            await updateDoc(doc(db, 'game_rooms', activeRoomId), { gameState: resolved, lastActivity: serverTimestamp() });
          } catch { }
        }, 900);
      }

      // Oyun bitti mi?
      if (newState.winner) {
        const w = newState.winner;
        const winnerName = w === 'X' ? (roomData.playerX?.name || 'X') : w === 'draw' ? null : (roomData.playerO?.name || 'O');
        const text = w === 'draw' ? 'Berabere! 🤝' : `${winnerName} kazandı! 🎉`;
        await addDoc(collection(db, 'game_rooms', activeRoomId, 'messages'), { uid: 'system', displayName: 'Sistem', text, createdAt: serverTimestamp() });
        await settleBet(w);
      }
    } catch { }
  }, [activeRoomId, roomData, myRole, settleBet]);

  /* ── Satranç Timeout ─────────────────────────────────── */
  const handleTimeout = useCallback(async (timedOutRole) => {
    if (!activeRoomId || !roomData) return;
    if (roomData.gameState?.winner) return;
    const newState = applyChessTimeout(roomData.gameState, timedOutRole);
    try {
      await updateDoc(doc(db, 'game_rooms', activeRoomId), { gameState: newState, lastActivity: serverTimestamp() });
      const winner = newState.winner;
      const winnerName = winner === 'X' ? (roomData.playerX?.name || 'Beyaz') : (roomData.playerO?.name || 'Siyah');
      await addDoc(collection(db, 'game_rooms', activeRoomId, 'messages'), {
        uid: 'system', displayName: 'Sistem',
        text: `⏱ Süre doldu! ${winnerName} kazandı! 🎉`,
        createdAt: serverTimestamp(),
      });
      await settleBet(winner);
    } catch { }
  }, [activeRoomId, roomData, settleBet]);

  /* ── Tekrar oyna isteği gönder ─────────────────────── */
  const handleRequestRestart = useCallback(() => {
    setBetModal(true);
  }, []);

  const handleBetConfirm = useCallback(async (betAmount, newTimeLimitMs) => {
    setBetModal(false);
    if (!activeRoomId || !roomData || !myRole) return;
    if (betAmount > 0 && myCoins < betAmount) { showToast('Yetersiz altın', false); return; }

    const timeLimitMs = newTimeLimitMs ?? roomData.gameState?.timeLimitMs ?? DEFAULT_TIME_MS;
    const newState = {
      ...roomData.gameState,
      restartRequest: {
        from: myRole,
        bet: betAmount,
        timeLimitMs: roomData.gameType === 'chess' ? timeLimitMs : undefined,
      },
    };
    try {
      await updateDoc(doc(db, 'game_rooms', activeRoomId), { gameState: newState, lastActivity: serverTimestamp() });
    } catch { }
  }, [activeRoomId, roomData, myRole, myCoins, showToast]);

  /* ── Restart kabul ─────────────────────────────────── */
  const handleAcceptRestart = useCallback(async () => {
    if (!activeRoomId || !roomData || !myRole) return;
    const req = roomData.gameState?.restartRequest;
    if (!req) return;
    const betAmount = req.bet || 0;

    if (betAmount > 0 && myCoins < betAmount) { showToast('Yetersiz altın', false); return; }

    // Transaction ile her iki taraftan bahis kes
    if (betAmount > 0) {
      const ownerUid = roomData.ownerId;
      const partUid = roomData.participantId;
      try {
        await runTransaction(db, async tx => {
          const oSnap = await tx.get(doc(db, 'users', ownerUid));
          const pSnap = await tx.get(doc(db, 'users', partUid));
          const oCoins = oSnap.data()?.coins ?? 0;
          const pCoins = pSnap.data()?.coins ?? 0;
          if (oCoins < betAmount || pCoins < betAmount) throw new Error('INSUFFICIENT');
          tx.update(doc(db, 'users', ownerUid), { coins: oCoins - betAmount });
          tx.update(doc(db, 'users', partUid), { coins: pCoins - betAmount });
        });
      } catch (e) {
        showToast(e.message === 'INSUFFICIENT' ? 'Bir tarafın bakiyesi yetersiz' : 'Hata', false);
        return;
      }
    }

    const gameType2 = roomData.gameType || 'tictactoe';
    let newState;
    if (gameType2 === 'chess') {
      const newTimeLimitMs = req.timeLimitMs ?? roomData.gameState?.timeLimitMs ?? DEFAULT_TIME_MS;
      newState = restartChess(roomData.gameState, newTimeLimitMs);
    } else if (gameType2 === 'memory') {
      newState = restartMemory(roomData.gameState);
    } else {
      newState = restartTicTacToe(roomData.gameState);
    }
    await updateDoc(doc(db, 'game_rooms', activeRoomId), {
      gameState: newState,
      currentBet: betAmount,
      lastActivity: serverTimestamp(),
    });
    await addDoc(collection(db, 'game_rooms', activeRoomId, 'messages'), {
      uid: 'system', displayName: 'Sistem',
      text: betAmount > 0
        ? `Raunt ${newState.round} başladı! 🪙 ${betAmount} bahis ⚡`
        : `Raunt ${newState.round} başladı! ⚡`,
      createdAt: serverTimestamp(),
    });
  }, [activeRoomId, roomData, myRole, myCoins, showToast]);

  /* ── Restart red / iptal ───────────────────────────── */
  const handleDeclineRestart = useCallback(async () => {
    if (!activeRoomId || !roomData) return;
    const newState = { ...roomData.gameState, restartRequest: null };
    try {
      await updateDoc(doc(db, 'game_rooms', activeRoomId), { gameState: newState });
    } catch { }
  }, [activeRoomId, roomData]);

  /* ── Beraberlik teklif et ──────────────────────────── */
  const handleOfferDraw = useCallback(async () => {
    if (!activeRoomId || !roomData || !myRole) return;
    if (roomData.gameState?.winner || roomData.gameState?.drawOffer) return;
    const newState = { ...roomData.gameState, drawOffer: { from: myRole } };
    try {
      await updateDoc(doc(db, 'game_rooms', activeRoomId), { gameState: newState, lastActivity: serverTimestamp() });
    } catch { }
  }, [activeRoomId, roomData, myRole]);

  /* ── Beraberlik teklifine cevap ────────────────────── */
  const handleRespondDraw = useCallback(async (accept) => {
    if (!activeRoomId || !roomData || !myRole) return;
    if (!roomData.gameState?.drawOffer) return;
    if (accept) {
      // Beraberlik kabul: oyunu berabere bitir
      const newState = {
        ...roomData.gameState,
        winner: 'draw',
        winReason: 'agreement',
        drawOffer: null,
      };
      try {
        await updateDoc(doc(db, 'game_rooms', activeRoomId), { gameState: newState, lastActivity: serverTimestamp() });
        await addDoc(collection(db, 'game_rooms', activeRoomId, 'messages'), {
          uid: 'system', displayName: 'Sistem',
          text: 'Beraberlik anlaşması ile oyun sona erdi. 🤝',
          createdAt: serverTimestamp(),
        });
        await settleBet('draw');
      } catch { }
    } else {
      // Teklif reddedildi
      const newState = { ...roomData.gameState, drawOffer: null };
      try {
        await updateDoc(doc(db, 'game_rooms', activeRoomId), { gameState: newState, lastActivity: serverTimestamp() });
      } catch { }
    }
  }, [activeRoomId, roomData, myRole, settleBet]);

  /* ── Ayrıl ─────────────────────────────────────────── */
  const leaveRoom = useCallback(async () => {
    if (!activeRoomId || !user?.uid) return;
    try {
      const snap = await getDoc(doc(db, 'game_rooms', activeRoomId));
      if (!snap.exists()) {
        sessionStorage.removeItem('ww_game_room');
        await updateDoc(doc(db, 'users', user.uid), { activeGameRoomId: null }).catch(() => { });
        setActiveRoomId(null); setView(VIEWS.HOME); return;
      }
      const d = snap.data();
      const gameWinner = d.gameState?.winner;

      if (d.ownerId === user.uid) {
        // Kurucu çıkınca oda kapanır
        // Eğer oyun bitmemişse katılımcıyı kazandır (bahis varsa dağıt)
        if (d.participantId && !gameWinner && d.currentBet > 0) {
          await settleBet(null, 'X'); // X (owner) çıktı, O (katılımcı) kazandı
        }
        await updateDoc(doc(db, 'game_rooms', activeRoomId), { isActive: false });
        if (d.participantId) {
          await updateDoc(doc(db, 'users', d.participantId), { activeGameRoomId: null }).catch(() => { });
          await addDoc(collection(db, 'game_rooms', activeRoomId, 'messages'), { uid: 'system', displayName: 'Sistem', text: `${myName} odayı kapattı.`, createdAt: serverTimestamp() }).catch(() => {});
        }
      } else if (d.participantId === user.uid) {
        // Katılımcı çıkıyor: oda otomatik kapanır
        if (!gameWinner && d.currentBet > 0) {
          await settleBet(null, 'O'); // O (katılımcı) çıktı, X (owner) kazandı
        }
        await updateDoc(doc(db, 'game_rooms', activeRoomId), { isActive: false, participantId: null, participantName: null, playerO: null, lastActivity: serverTimestamp() });
        await addDoc(collection(db, 'game_rooms', activeRoomId, 'messages'), { uid: 'system', displayName: 'Sistem', text: `${myName} odayı terk etti. Oda kapatıldı.`, createdAt: serverTimestamp() }).catch(() => {});
        // Owner'ın activeGameRoomId'sini de temizle
        if (d.ownerId) {
          await updateDoc(doc(db, 'users', d.ownerId), { activeGameRoomId: null }).catch(() => {});
        }
      }
      await setDoc(doc(db, 'game_rooms', activeRoomId, 'presence', user.uid), { online: false, lastSeen: serverTimestamp() }, { merge: true });
      await updateDoc(doc(db, 'users', user.uid), { activeGameRoomId: null }).catch(() => { });
    } catch { }
    sessionStorage.removeItem('ww_game_room');
    sessionStorage.removeItem('ww_game_join');
    joiningRef.current = false;
    roomConfirmedRef.current = false;
    setActiveRoomId(null); setRoomData(null); setView(VIEWS.HOME);
  }, [activeRoomId, user?.uid, myName, setView, VIEWS, settleBet]);

  /* ── Loading ───────────────────────────────────────── */
  if (activeRoomId && !roomData) {
    return (
      <div style={{ height: '100dvh', background: '#07070f', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
        <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
        <div style={{ width: 24, height: 24, borderRadius: '50%', border: '3px solid rgba(124,58,237,0.2)', borderTopColor: '#7c3aed', animation: 'spin 0.8s linear infinite' }} />
        <span style={{ fontSize: 13, color: '#475569' }}>Oyun odasına bağlanılıyor…</span>
      </div>
    );
  }

  if (!inRoom || !activeRoomId) return null;

  /* ── Render ────────────────────────────────────────── */
  const gameType = roomData?.gameType || 'tictactoe';
  const gameInfo = GAME_REGISTRY[gameType];
  const GameComponent = gameInfo?.component || TicTacToe;
  const currentBet = roomData?.currentBet || 0;

  const tabs = [
    { id: 'game', label: `${gameInfo?.emoji || '🎮'} Oyun` },
    { id: 'chat', label: unreadChat > 0 ? `💬 (${unreadChat})` : '💬 Sohbet' },
    ...(isOwner ? [{ id: 'roomadmin', label: '⚙️' }] : []),
  ];

  return (
    <div style={{ height: '100dvh', display: 'flex', flexDirection: 'column', background: '#07070f', overflow: 'hidden', overscrollBehavior: 'none' }}>
      {toast && <Toast {...toast} />}
      {betModal && (
        <BetModal
          myCoins={myCoins}
          onConfirm={handleBetConfirm}
          onCancel={() => setBetModal(false)}
          isChess={gameType === 'chess'}
          currentTimeLimitMs={roomData?.gameState?.timeLimitMs ?? DEFAULT_TIME_MS}
        />
      )}

      {/* ── Üst bar ── */}
      <div style={{ flexShrink: 0, background: '#111118', borderBottom: '1px solid rgba(255,255,255,0.06)', padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ fontSize: 20 }}>{gameInfo?.emoji || '🎮'}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <p style={{ fontSize: 13, fontWeight: 700, color: '#e2e8f0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {roomData?.roomName || `#${activeRoomId?.slice(0, 6)}`}
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <p style={{ fontSize: 10, color: '#475569' }}>
              {!roomData?.participantId ? '⌛ Rakip bekleniyor…' : `${roomData?.ownerName} vs ${roomData?.participantName}`}
            </p>
            {currentBet > 0 && <span style={{ fontSize: 10, color: '#fbbf24', fontWeight: 700 }}>🪙 {currentBet}</span>}
          </div>
        </div>
        <button onClick={() => setView(VIEWS.HOME)}
          style={{ padding: '5px 11px', borderRadius: 10, background: 'rgba(124,58,237,0.18)', border: '1px solid rgba(124,58,237,0.35)', color: '#a78bfa', fontSize: 10, fontWeight: 700, cursor: 'pointer', flexShrink: 0 }}>
          🏠
        </button>
        <button onClick={leaveRoom}
          style={{ padding: '5px 11px', borderRadius: 10, background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.25)', color: '#f87171', fontSize: 10, fontWeight: 700, cursor: 'pointer', flexShrink: 0 }}>
          Çık
        </button>
      </div>

      {/* ── Tab bar ── */}
      <div style={{ display: 'flex', borderBottom: '1px solid rgba(255,255,255,0.06)', background: '#111118', flexShrink: 0 }}>
        {tabs.map(t => (
          <button key={t.id} onClick={() => { setTabAndRef(t.id); if (t.id === 'chat') setUnreadChat(0); }}
            style={{ flex: 1, padding: '10px 4px', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.03em', border: 'none', background: 'none', cursor: 'pointer', whiteSpace: 'nowrap', color: tab === t.id ? '#a78bfa' : '#334155', borderBottom: tab === t.id ? '2px solid #7c3aed' : '2px solid transparent' }}>
            {t.label}
          </button>
        ))}
      </div>

      {/* ── Tab içeriği ── */}
      <div style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        {tab === 'game' && (
          <div style={{ flex: 1, overflowY: 'auto', overscrollBehavior: 'contain' }}>
            <GameComponent
              gameState={roomData?.gameState}
              myUid={user?.uid}
              myRole={myRole}
              playerX={roomData?.playerX}
              playerO={roomData?.playerO}
              slugMap={itemsReady ? slugMap : {}}
              bet={currentBet}
              myCoins={myCoins}
              onMove={handleMove}
              onTimeout={handleTimeout}
              onRequestRestart={handleRequestRestart}
              onAcceptRestart={handleAcceptRestart}
              onDeclineRestart={handleDeclineRestart}
              onOfferDraw={roomData?.gameType === 'chess' ? handleOfferDraw : undefined}
              onRespondDraw={roomData?.gameType === 'chess' ? handleRespondDraw : undefined}
            />
          </div>
        )}
        {tab === 'chat' && (
          <ChatTab roomId={activeRoomId} myUid={user?.uid} myName={myName} />
        )}
        {tab === 'roomadmin' && isOwner && (
          <RoomAdminTab roomId={activeRoomId} roomData={roomData} myUid={user?.uid} myName={myName} onClose={leaveRoom} />
        )}
      </div>
    </div>
  );
}

export { hashPassword as hashGamePassword };