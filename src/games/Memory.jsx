/**
 * games/Memory.jsx
 * 5×5 grid hafıza oyunu (25 kart = 12 çift + 1 joker yok → 12 çift = 24 kart, 1 boş kart "joker" olarak ortada)
 * Aslında 25 kart: 12 çift (24) + 1 tek "yıldız" kart — tek kartı açan direkt 1 puan alır.
 *
 * Kurallar:
 *  - Sıradaki oyuncu 2 kart açar.
 *  - Eşleşirse kartlar açık kalır, aynı oyuncu tekrar oynar.
 *  - Eşleşmezse kartlar kapanır, sıra geçer.
 *  - Tek (yıldız) kartı açan direkt 1 puan alır, tekrar açma hakkı kazanır.
 *  - Tüm kartlar açılınca oyun biter, en çok eşleşen kazanır.
 *  - Eşit → berabere.
 *
 * Props: gameState, myUid, myRole, onMove, onRequestRestart, onAcceptRestart,
 *        onDeclineRestart, playerX, playerO, slugMap, bet, myCoins
 */
import { useMemo } from 'react';
import AvatarRender from '../AvatarRender';

/* ── Kart sembolleri ──────────────────────────────────── */
const SYMBOLS = ['🐺','🦊','🐻','🦁','🐯','🐸','🦋','🐙','🦄','🐲','🌙','⭐'];
// 12 çift → 24 kart + 1 joker kart (tek, ortada index 12)
const STAR_SYMBOL = '🌟'; // tek kart

/* ── State fabrikası ──────────────────────────────────── */
export function createInitialMemoryState() {
  // 24 kart (12 çift) + 1 yıldız → toplam 25
  const deck = [];
  for (const sym of SYMBOLS) { deck.push(sym); deck.push(sym); }
  deck.push(STAR_SYMBOL);

  // Fisher-Yates shuffle — deterministik seed yok, sunucu tarafında çalışmaz
  // ama bu oyun owner tarafından başlatılıyor, sonra Firestore'a yazılıyor
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }

  return {
    cards: deck,            // string[25] — sembol dizisi
    flipped: Array(25).fill(false),   // açık mı?
    matched: Array(25).fill(false),   // eşleşti mi (kalıcı açık)?
    owner: Array(25).fill(null),      // 'X'|'O'|null — kimin eşleştirdiği
    turn: 'X',
    firstPick: null,        // ilk seçilen kart indeksi (null = henüz seçilmedi)
    scoreX: 0,
    scoreO: 0,
    winner: null,           // 'X'|'O'|'draw'|null
    round: 1,
    restartRequest: null,
    // Geçici: animasyon için "yanlış çift" bilgisi
    mismatch: null,         // [i, j] — bu iki kart kapanacak
  };
}

// Raunt puanı yalnızca bu raundun kartlarından hesaplanır (yıldız 1, çift 1)
function roundPoints(cards, owner, role) {
  const mine = cards.filter((_, i) => owner[i] === role);
  const stars = mine.filter(c => c === STAR_SYMBOL).length;
  return stars + (mine.length - stars) / 2;
}

function finishRound(state, next) {
  if (!next.matched.every(Boolean)) return next;
  const winner = next.scoreX > next.scoreO ? 'X' : next.scoreO > next.scoreX ? 'O' : 'draw';
  return {
    ...next, winner,
    winsX: (state.winsX || 0) + (winner === 'X' ? 1 : 0),
    winsO: (state.winsO || 0) + (winner === 'O' ? 1 : 0),
  };
}

/* ── Hamle uygula ─────────────────────────────────────── */
export function applyMemoryMove(state, cardIndex, role) {
  if (!state || state.winner) return state;
  if (state.turn !== role) return state;
  if (state.matched[cardIndex] || state.flipped[cardIndex]) return state;
  // mismatch animasyonu sırasında tıklama engelle
  if (state.mismatch) return state;

  const newFlipped = [...state.flipped];
  newFlipped[cardIndex] = true;

  // Yıldız kartı — tek kart, direkt puan, tekrar oynama hakkı
  if (state.cards[cardIndex] === STAR_SYMBOL) {
    const newMatched = [...state.matched];
    const newOwner   = [...state.owner];
    newMatched[cardIndex] = true;
    newOwner[cardIndex]   = role;

    // firstPick korunur: yıldız ikinci kart olarak açıldıysa ilk seçim hâlâ geçerli.
    // turn değişmez — yıldız kartı açana tekrar hak
    return finishRound(state, {
      ...state, flipped: newFlipped, matched: newMatched, owner: newOwner,
      scoreX: roundPoints(state.cards, newOwner, 'X'),
      scoreO: roundPoints(state.cards, newOwner, 'O'),
    });
  }

  // İlk seçim
  if (state.firstPick === null) {
    return { ...state, flipped: newFlipped, firstPick: cardIndex };
  }

  // İkinci seçim
  const first  = state.firstPick;
  const second = cardIndex;

  if (state.cards[first] === state.cards[second]) {
    // Eşleşti!
    const newMatched = [...state.matched];
    const newOwner   = [...state.owner];
    newMatched[first]  = true;
    newMatched[second] = true;
    newOwner[first]    = role;
    newOwner[second]   = role;

    // turn değişmez — eşleşen tekrar oynar
    return finishRound(state, {
      ...state, flipped: newFlipped, matched: newMatched, owner: newOwner, firstPick: null,
      scoreX: roundPoints(state.cards, newOwner, 'X'),
      scoreO: roundPoints(state.cards, newOwner, 'O'),
    });
  }

  // Eşleşmedi → mismatch işaretle, sıra değişecek (GameRoom timeout sonrası çağırır)
  return {
    ...state,
    flipped:   newFlipped,
    firstPick: null,
    mismatch:  [first, second],
    turn:      role === 'X' ? 'O' : 'X',
  };
}

/* ── Mismatch kapat ────────────────────────────────────── */
// GameRoom, mismatch sonrası ~1 sn bekleyip bu fonksiyonu çağırır
export function resolveMemoryMismatch(state) {
  if (!state?.mismatch) return state;
  const [i, j] = state.mismatch;
  const newFlipped = [...state.flipped];
  newFlipped[i] = false;
  newFlipped[j] = false;
  return { ...state, flipped: newFlipped, mismatch: null };
}

/* ── Yeniden başlat ───────────────────────────────────── */
export function restartMemory(state) {
  const fresh = createInitialMemoryState();
  return {
    ...fresh,
    winsX:  state.winsX || 0,
    winsO:  state.winsO || 0,
    round:  (state.round || 1) + 1,
    restartRequest: null,
  };
}

/* ── Avatar küçük ─────────────────────────────────────── */
function PlayerAvatar({ player, isMyTurn, slugMap, colorName, mark }) {
  const eq = player?.equippedItems ? { ...player.equippedItems, gravestoneId: null } : null;
  const glowColor = colorName === 'teal' ? '#2dd4bf' : '#a78bfa';
  return (
    <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:2, minWidth:52 }}>
      <div style={{ position:'relative', width:40, height:54 }}>
        {eq
          ? <AvatarRender equippedItems={eq} slugMap={slugMap||{}} size={40} />
          : <div style={{ width:40, height:54, borderRadius:10, background:'rgba(255,255,255,0.04)', border:'1px solid rgba(255,255,255,0.08)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:18, color:'#334155' }}>{mark}</div>
        }
        {isMyTurn && (
          <div style={{ position:'absolute', top:-7, right:-8, fontSize:12, color:glowColor, filter:`drop-shadow(0 0 5px ${glowColor})` }}>▶</div>
        )}
      </div>
      <span style={{ fontSize:9, color:'#475569', maxWidth:52, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', textAlign:'center', fontWeight:700 }}>
        {player?.name || (player ? '…' : '?')}
      </span>
    </div>
  );
}

/* ── Tek kart bileşeni ─────────────────────────────────── */
function MemoryCard({ symbol, flipped, matched, owner, canClick, onClick, mismatch }) {
  const isX = owner === 'X';
  const isO = owner === 'O';
  const isStar = symbol === STAR_SYMBOL;

  const matchBg    = isX ? 'rgba(167,139,250,0.18)' : 'rgba(45,212,191,0.18)';
  const matchBorder= isX ? 'rgba(167,139,250,0.55)' : 'rgba(45,212,191,0.55)';

  let bg     = 'rgba(255,255,255,0.04)';
  let border = 'rgba(255,255,255,0.07)';
  let cursor = canClick ? 'pointer' : 'default';

  if (matched) { bg = matchBg; border = matchBorder; }
  else if (flipped && mismatch) { bg = 'rgba(239,68,68,0.1)'; border = 'rgba(239,68,68,0.35)'; }
  else if (flipped) { bg = 'rgba(255,255,255,0.09)'; border = 'rgba(255,255,255,0.22)'; }
  else if (canClick) { bg = 'rgba(255,255,255,0.06)'; border = 'rgba(255,255,255,0.14)'; }

  return (
    <button
      onClick={() => canClick && onClick()}
      style={{
        width:'100%', aspectRatio:'1', borderRadius:12, border:'none',
        borderWidth:1.5, borderStyle:'solid', borderColor: border,
        background: bg, cursor,
        display:'flex', alignItems:'center', justifyContent:'center',
        fontSize: flipped || matched ? 22 : 18,
        transition:'background 0.15s, border-color 0.15s',
        position:'relative',
        boxShadow: matched ? `0 0 10px ${matchBorder}` : 'none',
      }}
    >
      {(flipped || matched)
        ? <span style={{ filter: mismatch ? 'grayscale(0.6)' : 'none' }}>{symbol}</span>
        : <span style={{ color:'rgba(255,255,255,0.12)', fontSize:14, userSelect:'none' }}>?</span>
      }
      {matched && owner && (
        <div style={{
          position:'absolute', bottom:2, right:3,
          width:7, height:7, borderRadius:'50%',
          background: isX ? '#a78bfa' : '#2dd4bf',
        }} />
      )}
      {isStar && matched && (
        <div style={{ position:'absolute', top:2, left:3, fontSize:7, color:'#fbbf24', fontWeight:900 }}>1pt</div>
      )}
    </button>
  );
}

/* ══════════════════════════════════════════════════════════
   ANA BİLEŞEN
══════════════════════════════════════════════════════════ */
export default function Memory({
  gameState, myUid, myRole, onMove,
  onRequestRestart, onAcceptRestart, onDeclineRestart,
  playerX, playerO, slugMap, bet = 0, myCoins = 0,
}) {
  const {
    cards, flipped, matched, owner, turn, firstPick,
    scoreX, scoreO, winsX = 0, winsO = 0, winner, round, restartRequest, mismatch,
  } = gameState || {};

  const isMyTurn      = myRole && turn === myRole && !winner;
  const isDraw        = winner === 'draw';
  const hasWinner     = winner && !isDraw;
  const waitingForPlayer = !playerX || !playerO;

  const pendingReq    = restartRequest || null;
  const iRequested    = pendingReq?.from === myRole;
  const otherRequested= !!(pendingReq && myRole && !iRequested);

  const remaining = useMemo(() => {
    if (!matched) return 25;
    return matched.filter(m => !m).length;
  }, [matched]);

  const statusText = useMemo(() => {
    if (!playerX || !playerO)    return 'Rakip bekleniyor…';
    if (isDraw)                  return 'Berabere! 🤝';
    if (hasWinner)               return `${winner==='X' ? (playerX?.name||'X') : (playerO?.name||'O')} kazandı! 🎉`;
    if (firstPick !== null)      return isMyTurn ? 'İkinci kartı seç!' : 'Rakip seçiyor…';
    return isMyTurn ? 'Senin sıran!' : `${turn==='X' ? (playerX?.name||'X') : (playerO?.name||'O')} oynuyor…`;
  }, [cards, turn, winner, myRole, playerX, playerO, firstPick, isMyTurn]);

  if (!gameState) {
    return (
      <div style={{ flex:1, display:'flex', alignItems:'center', justifyContent:'center' }}>
        <span style={{ color:'#334155', fontSize:13 }}>Oyun yükleniyor…</span>
      </div>
    );
  }

  return (
    <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:10, padding:'12px 10px 20px', userSelect:'none' }}>

      {/* Bahis */}
      {bet > 0 && (
        <div style={{ padding:'4px 14px', borderRadius:20, background:'rgba(234,179,8,0.1)', border:'1px solid rgba(234,179,8,0.25)', fontSize:11, fontWeight:700, color:'#fbbf24' }}>
          🪙 {bet} bahis
        </div>
      )}

      {/* Avatarlar + skor */}
      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-around', width:'100%', maxWidth:300, gap:6 }}>
        <PlayerAvatar player={playerX} isMyTurn={!winner && turn==='X' && !waitingForPlayer} slugMap={slugMap} colorName="purple" mark="X" />

        <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:2 }}>
          <div style={{ display:'flex', gap:6, alignItems:'center' }}>
            <span style={{ fontSize:20, fontWeight:900, color: scoreX > scoreO ? '#a78bfa' : '#475569' }}>{scoreX}</span>
            <span style={{ fontSize:11, color:'#334155', fontWeight:700 }}>–</span>
            <span style={{ fontSize:20, fontWeight:900, color: scoreO > scoreX ? '#2dd4bf' : '#475569' }}>{scoreO}</span>
          </div>
          <span style={{ fontSize:8, color:'#334155', fontWeight:700, letterSpacing:'0.05em' }}>RAUNT {round||1} · GALİBİYET {winsX}–{winsO}</span>
          <span style={{ fontSize:9, color:'#1e293b' }}>{remaining} kart kaldı</span>
        </div>

        <PlayerAvatar player={playerO} isMyTurn={!winner && turn==='O' && !waitingForPlayer} slugMap={slugMap} colorName="teal" mark="O" />
      </div>

      {/* Durum */}
      <div style={{
        fontSize:12, fontWeight:700, minHeight:16, textAlign:'center',
        color: hasWinner ? '#fbbf24' : isDraw ? '#94a3b8' : isMyTurn ? '#4ade80' : '#475569',
      }}>
        {waitingForPlayer ? '⌛ Rakip bekleniyor…' : statusText}
      </div>

      {/* Bilgi satırı */}
      {!winner && !waitingForPlayer && (
        <div style={{ fontSize:9, color:'#1e293b', textAlign:'center', lineHeight:1.5 }}>
          Eşleşince tekrar oynarsın · Yıldız kartı anında 1 puan!
        </div>
      )}

      {/* Grid 5×5 */}
      <div className="mem-board" style={{
        display:'grid',
        gridTemplateColumns:'repeat(5,1fr)',
        gap:5,
        width:'100%',
        maxWidth:320,
      }}>
        {(cards || Array(25).fill('?')).map((sym, i) => {
          const isFlipped  = flipped?.[i] || false;
          const isMatched  = matched?.[i] || false;
          const cardOwner  = owner?.[i]   || null;
          const isMismatch = mismatch?.includes(i) || false;
          const canClick   = isMyTurn && !isFlipped && !isMatched && !mismatch && !waitingForPlayer && !winner;

          return (
            <MemoryCard
              key={i}
              symbol={sym}
              flipped={isFlipped}
              matched={isMatched}
              owner={cardOwner}
              canClick={canClick}
              mismatch={isMismatch}
              onClick={() => onMove(i)}
            />
          );
        })}
      </div>

      {/* Renk açıklaması */}
      {!waitingForPlayer && (
        <div style={{ display:'flex', gap:14, fontSize:9, color:'#334155' }}>
          <span><span style={{ color:'#a78bfa' }}>■</span> {playerX?.name || 'X'}</span>
          <span><span style={{ color:'#2dd4bf' }}>■</span> {playerO?.name || 'O'}</span>
        </div>
      )}

      {/* ── Tekrar Oyna ── */}
      {winner && myRole && !pendingReq && (
        <button onClick={onRequestRestart}
          style={{ marginTop:4, padding:'9px 24px', borderRadius:12, border:'none',
            background:'linear-gradient(135deg,#7c3aed,#a855f7)', color:'#fff',
            fontSize:13, fontWeight:700, cursor:'pointer', boxShadow:'0 4px 16px rgba(124,58,237,0.35)' }}>
          🔄 Tekrar Oyna
        </button>
      )}

      {/* Benim isteğim gönderildi */}
      {winner && iRequested && (
        <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:5, marginTop:2 }}>
          <div style={{ padding:'9px 16px', borderRadius:12, background:'rgba(124,58,237,0.1)', border:'1px solid rgba(124,58,237,0.25)', fontSize:11, color:'#a78bfa', fontWeight:700, textAlign:'center' }}>
            ⌛ Rakibin cevabı bekleniyor…
            {pendingReq.bet > 0 && <div style={{ fontSize:10, color:'#fbbf24', marginTop:2 }}>Bahis: 🪙 {pendingReq.bet}</div>}
          </div>
          <button onClick={onDeclineRestart}
            style={{ fontSize:10, color:'#475569', background:'none', border:'none', cursor:'pointer', textDecoration:'underline' }}>
            İptal et
          </button>
        </div>
      )}

      {/* Karşı tarafın isteği */}
      {winner && otherRequested && (
        <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:7, marginTop:2, padding:'12px 16px', borderRadius:14, background:'rgba(255,255,255,0.03)', border:'1px solid rgba(255,255,255,0.1)', width:'100%', maxWidth:260 }}>
          <p style={{ fontSize:12, fontWeight:700, color:'#e2e8f0', textAlign:'center' }}>
            {pendingReq.from==='X' ? (playerX?.name||'X') : (playerO?.name||'O')} tekrar oynamak istiyor!
          </p>
          {pendingReq.bet > 0 && <p style={{ fontSize:11, color:'#fbbf24', fontWeight:700 }}>🪙 {pendingReq.bet} bahis</p>}
          {pendingReq.bet > 0 && myCoins < pendingReq.bet && (
            <p style={{ fontSize:10, color:'#f87171' }}>Yetersiz altın (gereken: 🪙 {pendingReq.bet})</p>
          )}
          <div style={{ display:'flex', gap:7, width:'100%' }}>
            <button onClick={onAcceptRestart}
              disabled={pendingReq.bet > 0 && myCoins < pendingReq.bet}
              style={{ flex:1, padding:'8px 0', borderRadius:9, border:'none',
                background:(pendingReq.bet===0||myCoins>=pendingReq.bet) ? 'linear-gradient(135deg,#059669,#10b981)' : 'rgba(255,255,255,0.05)',
                color:(pendingReq.bet===0||myCoins>=pendingReq.bet) ? '#fff' : '#334155',
                fontSize:11, fontWeight:700, cursor:(pendingReq.bet===0||myCoins>=pendingReq.bet) ? 'pointer' : 'default' }}>
              ✓ Kabul
            </button>
            <button onClick={onDeclineRestart}
              style={{ flex:1, padding:'8px 0', borderRadius:9, border:'1px solid rgba(239,68,68,0.3)', background:'rgba(239,68,68,0.08)', color:'#f87171', fontSize:11, fontWeight:700, cursor:'pointer' }}>
              ✕ Red
            </button>
          </div>
        </div>
      )}
    </div>
  );
}