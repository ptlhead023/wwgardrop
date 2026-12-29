/**
 * games/TicTacToe.jsx
 * Props:
 *   gameState        — Firestore'dan gelen oyun state
 *   myUid            — oynayan uid
 *   myRole           — 'X' | 'O' | null
 *   onMove           — (cellIndex) => void
 *   onRequestRestart — () => void  (tekrar oyna isteği gönder)
 *   onAcceptRestart  — () => void  (isteği kabul et)
 *   onDeclineRestart — () => void  (isteği reddet)
 *   playerX          — { uid, name, equippedItems }
 *   playerO          — { uid, name, equippedItems }
 *   slugMap          — avatar render için
 *   bet              — mevcut raundun bahis miktarı
 *   myCoins          — kendi altın miktarım
 */
import { useMemo } from 'react';
import AvatarRender from '../AvatarRender';

const WIN_LINES = [
  [0,1,2],[3,4,5],[6,7,8],
  [0,3,6],[1,4,7],[2,5,8],
  [0,4,8],[2,4,6],
];

function calcWinner(board) {
  for (const [a,b,c] of WIN_LINES) {
    if (board[a] && board[a] === board[b] && board[a] === board[c])
      return { winner: board[a], line: [a,b,c] };
  }
  if (board.every(Boolean)) return { winner: 'draw', line: [] };
  return null;
}

export function createInitialTicTacToeState() {
  return {
    board: Array(9).fill(null),
    turn: 'X',
    winner: null,
    winLine: [],
    scoreX: 0,
    scoreO: 0,
    round: 1,
    restartRequest: null, // { from: 'X'|'O', bet: number }
  };
}

export function applyTicTacToeMove(state, cellIndex, role) {
  if (!state || state.board[cellIndex] || state.winner) return state;
  if (state.turn !== role) return state;
  const newBoard = [...state.board];
  newBoard[cellIndex] = role;
  const result = calcWinner(newBoard);
  return {
    ...state,
    board: newBoard,
    turn: role === 'X' ? 'O' : 'X',
    winner: result?.winner ?? null,
    winLine: result?.line ?? [],
    scoreX: result?.winner === 'X' ? state.scoreX + 1 : state.scoreX,
    scoreO: result?.winner === 'O' ? state.scoreO + 1 : state.scoreO,
  };
}

export function restartTicTacToe(state) {
  return {
    ...state,
    board: Array(9).fill(null),
    turn: 'X',
    winner: null,
    winLine: [],
    round: (state.round || 1) + 1,
    restartRequest: null,
  };
}

/* ── Avatar küçük gösterim ── */
function PlayerAvatar({ player, isMyTurn, slugMap, color, mark }) {
  const eq = player?.equippedItems
    ? { ...player.equippedItems, gravestoneId: null }
    : null;

  return (
    <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:3, minWidth:64 }}>
      <div style={{ position:'relative', width:48, height:64 }}>
        {eq
          ? <AvatarRender equippedItems={eq} slugMap={slugMap||{}} size={48} />
          : <div style={{ width:48, height:64, borderRadius:12, background:'rgba(255,255,255,0.05)', border:'1px solid rgba(255,255,255,0.1)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:24, color:'#334155' }}>{mark}</div>
        }
        {isMyTurn && (
          <div style={{ position:'absolute', top:-8, right:-10, fontSize:14,
            color:'#4ade80', filter:'drop-shadow(0 0 5px rgba(74,222,128,0.9))' }}>▶</div>
        )}
      </div>
      <span style={{ fontSize:9, color:'#475569', maxWidth:64, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', textAlign:'center', fontWeight:700 }}>
        {player?.name || (player ? '...' : '?')}
      </span>
      <span style={{ fontSize:10, color, fontWeight:900 }}>{mark}</span>
    </div>
  );
}

export default function TicTacToe({
  gameState, myUid, myRole, onMove,
  onRequestRestart, onAcceptRestart, onDeclineRestart,
  playerX, playerO, slugMap, bet = 0, myCoins = 0,
}) {
  const { board, turn, winner, winLine, scoreX, scoreO, round, restartRequest } = gameState || {};

  const isMyTurn      = myRole && turn === myRole && !winner;
  const isDraw        = winner === 'draw';
  const hasWinner     = winner && !isDraw;
  const waitingForPlayer = !playerX || !playerO;

  const pendingReq     = restartRequest || null;
  const iRequested     = pendingReq?.from === myRole;
  const otherRequested = !!(pendingReq && myRole && !iRequested);
  const canAffordNext  = pendingReq ? myCoins >= (pendingReq.bet || 0) : true;

  const statusText = useMemo(() => {
    if (!playerX || !playerO) return 'Rakip bekleniyor…';
    if (isDraw) return 'Berabere! 🤝';
    if (hasWinner) return `${winner==='X' ? (playerX?.name||'X') : (playerO?.name||'O')} kazandı! 🎉`;
    return isMyTurn ? 'Senin sıran!' : `${turn==='X' ? (playerX?.name||'X') : (playerO?.name||'O')} oynuyor…`;
  }, [board, turn, winner, myRole, playerX, playerO]);

  if (!gameState) {
    return (
      <div style={{ flex:1, display:'flex', alignItems:'center', justifyContent:'center' }}>
        <span style={{ color:'#334155', fontSize:13 }}>Oyun yükleniyor…</span>
      </div>
    );
  }

  return (
    <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:12, padding:'14px 12px', userSelect:'none' }}>

      {/* Bahis göstergesi */}
      {bet > 0 && (
        <div style={{ padding:'5px 16px', borderRadius:20, background:'rgba(234,179,8,0.12)', border:'1px solid rgba(234,179,8,0.3)', fontSize:12, fontWeight:700, color:'#fbbf24' }}>
          🪙 {bet} bahis
        </div>
      )}

      {/* Avatarlar + skor */}
      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-around', width:'100%', maxWidth:280, gap:8 }}>
        <PlayerAvatar player={playerX} isMyTurn={!winner && turn==='X' && !waitingForPlayer} slugMap={slugMap} color="#f87171" mark="✕" />

        <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:2 }}>
          <div style={{ display:'flex', gap:6, alignItems:'center' }}>
            <span style={{ fontSize:22, fontWeight:900, color: scoreX > scoreO ? '#f87171' : '#475569' }}>{scoreX}</span>
            <span style={{ fontSize:12, color:'#334155', fontWeight:700 }}>–</span>
            <span style={{ fontSize:22, fontWeight:900, color: scoreO > scoreX ? '#60a5fa' : '#475569' }}>{scoreO}</span>
          </div>
          <span style={{ fontSize:9, color:'#334155', fontWeight:700, letterSpacing:'0.05em' }}>RAUNT {round||1}</span>
        </div>

        <PlayerAvatar player={playerO} isMyTurn={!winner && turn==='O' && !waitingForPlayer} slugMap={slugMap} color="#60a5fa" mark="○" />
      </div>

      {/* Durum */}
      <div style={{ fontSize:13, fontWeight:700, minHeight:18, textAlign:'center',
        color: hasWinner ? '#fbbf24' : isDraw ? '#94a3b8' : isMyTurn ? '#4ade80' : '#475569' }}>
        {waitingForPlayer ? '⌛ Rakip bekleniyor…' : statusText}
      </div>

      {/* Board */}
      <div className="xox-board" style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:6, width:216 }}>
        {(board || Array(9).fill(null)).map((cell, i) => {
          const isWinCell = winLine?.includes(i);
          const canClick  = isMyTurn && !cell && !winner && !waitingForPlayer;
          return (
            <button key={i} onClick={() => canClick && onMove(i)}
              style={{
                width:68, height:68, borderRadius:14, border:'none',
                cursor: canClick ? 'pointer' : 'default',
                background: isWinCell ? 'rgba(251,191,36,0.15)' : cell ? 'rgba(255,255,255,0.05)' : canClick ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.025)',
                borderWidth:2, borderStyle:'solid',
                borderColor: isWinCell ? 'rgba(251,191,36,0.6)' : cell==='X' ? 'rgba(248,113,113,0.45)' : cell==='O' ? 'rgba(96,165,250,0.45)' : canClick ? 'rgba(255,255,255,0.15)' : 'rgba(255,255,255,0.06)',
                fontSize:30, fontWeight:900, color: cell==='X' ? '#f87171' : '#60a5fa',
                display:'flex', alignItems:'center', justifyContent:'center',
                transition:'background 0.1s, border-color 0.1s',
              }}>
              {cell === 'X' ? '✕' : cell === 'O' ? '○' : ''}
            </button>
          );
        })}
      </div>

      {/* ── Tekrar oyna bölümü ── */}
      {winner && myRole && !pendingReq && (
        <button onClick={onRequestRestart}
          style={{ marginTop:4, padding:'10px 28px', borderRadius:12, border:'none',
            background:'linear-gradient(135deg,#7c3aed,#a855f7)', color:'#fff',
            fontSize:13, fontWeight:700, cursor:'pointer', boxShadow:'0 4px 16px rgba(124,58,237,0.35)' }}>
          🔄 Tekrar Oyna
        </button>
      )}

      {/* Benim isteğim gönderildi */}
      {winner && iRequested && (
        <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:6, marginTop:4 }}>
          <div style={{ padding:'10px 18px', borderRadius:12, background:'rgba(124,58,237,0.12)', border:'1px solid rgba(124,58,237,0.3)', fontSize:12, color:'#a78bfa', fontWeight:700, textAlign:'center' }}>
            ⌛ Rakibin cevabı bekleniyor…
            {pendingReq.bet > 0 && <div style={{ fontSize:11, color:'#fbbf24', marginTop:3 }}>Bahis: 🪙 {pendingReq.bet}</div>}
          </div>
          <button onClick={onDeclineRestart}
            style={{ fontSize:11, color:'#475569', background:'none', border:'none', cursor:'pointer', textDecoration:'underline' }}>
            İptal et
          </button>
        </div>
      )}

      {/* Karşı tarafın isteği */}
      {winner && otherRequested && (
        <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:8, marginTop:4, padding:'14px 18px', borderRadius:16, background:'rgba(255,255,255,0.04)', border:'1px solid rgba(255,255,255,0.12)', width:'100%', maxWidth:260 }}>
          <p style={{ fontSize:13, fontWeight:700, color:'#e2e8f0', textAlign:'center' }}>
            {pendingReq.from==='X' ? (playerX?.name||'X') : (playerO?.name||'O')} tekrar oynamak istiyor!
          </p>
          {pendingReq.bet > 0 && (
            <p style={{ fontSize:12, color:'#fbbf24', fontWeight:700 }}>🪙 {pendingReq.bet} bahis</p>
          )}
          {pendingReq.bet > 0 && myCoins < pendingReq.bet && (
            <p style={{ fontSize:11, color:'#f87171' }}>Yetersiz altın (gereken: 🪙 {pendingReq.bet})</p>
          )}
          <div style={{ display:'flex', gap:8, width:'100%' }}>
            <button onClick={onAcceptRestart}
              disabled={pendingReq.bet > 0 && myCoins < pendingReq.bet}
              style={{ flex:1, padding:'9px 0', borderRadius:10, border:'none',
                background:(pendingReq.bet===0||myCoins>=pendingReq.bet) ? 'linear-gradient(135deg,#059669,#10b981)' : 'rgba(255,255,255,0.05)',
                color:(pendingReq.bet===0||myCoins>=pendingReq.bet) ? '#fff' : '#334155',
                fontSize:12, fontWeight:700, cursor:(pendingReq.bet===0||myCoins>=pendingReq.bet) ? 'pointer' : 'default' }}>
              ✓ Kabul
            </button>
            <button onClick={onDeclineRestart}
              style={{ flex:1, padding:'9px 0', borderRadius:10, border:'1px solid rgba(239,68,68,0.3)', background:'rgba(239,68,68,0.08)', color:'#f87171', fontSize:12, fontWeight:700, cursor:'pointer' }}>
              ✕ Red
            </button>
          </div>
        </div>
      )}
    </div>
  );
}