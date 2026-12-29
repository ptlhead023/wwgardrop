/**
 * games/Chess.jsx
 * ─────────────────────────────────────────────────────────────
 * Motor    : chess.js  (npm i chess.js)  — endüstri standardı
 * Taşlar   : Wikimedia Commons Cburnett SVG  (GFDL/GPL)
 * Animasyon: CSS transform ile taş kayma efekti
 *
 * Props (GameRoom.jsx ile birebir uyumlu — değişmedi):
 *   gameState        — Firestore'dan gelen oyun state
 *   myUid            — oynayan uid
 *   myRole           — 'X' (beyaz) | 'O' (siyah) | null
 *   onMove           — ({ from, to, promotion }) | ({ resign: true })
 *   onRequestRestart — () => void
 *   onAcceptRestart  — () => void
 *   onDeclineRestart — () => void
 *   onTimeout        — (role) => void
 *   playerX          — { uid, name, equippedItems }
 *   playerO          — { uid, name, equippedItems }
 *   bet              — number
 *   myCoins          — number
 */

import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Chess } from 'chess.js';   // npm i chess.js
import { serverNow } from './serverTime';

/* ═══════════════════════════════════════════════════════════
   CHESS.JS KÖPRÜ — GameRoom.jsx'in beklediği tüm export'lar
═══════════════════════════════════════════════════════════ */

const INITIAL_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

// Tekrar kontrolü için konum anahtarı (hamle sayaçları hariç FEN)
const positionKey = (fen) => fen.split(' ').slice(0, 4).join(' ');
// Rakip uygulamadan çıkmışsa süresi dolduktan bu kadar sonra galibiyet yazılır
const CLAIM_GRACE_MS = 5000;

export function createInitialChessState(timeLimitMs = 10 * 60 * 1000) {
  return {
    fen: INITIAL_FEN,
    turn: 'X',
    winner: null,
    winReason: null,
    scoreX: 0,
    scoreO: 0,
    round: 1,
    restartRequest: null,
    drawOffer: null,
    timeLimitMs,
    timeX: timeLimitMs,
    timeO: timeLimitMs,
    lastMoveAt: null,
    // Lichess mantığı: her iki taraf ilk hamlesini yapana kadar süre çalışmaz.
    // false → henüz her iki oyuncu da ilk hamlesini yapmadı
    // true  → 2. hamle (siyahın ilk hamlesi) yapıldıktan sonra süre gerçek anlamda çalışır
    gameStarted: false,
    moveCount: 0,
    lastMove: null,
    positions: [positionKey(INITIAL_FEN)],
  };
}

export function applyChessMove(state, moveObj) {
  if (!state || state.winner) return state;

  let engine;
  try { engine = new Chess(state.fen); } catch { return state; }

  // Sıra kontrolü
  if (engine.turn() !== (state.turn === 'X' ? 'w' : 'b')) return state;

  // Hamleyi dene (geçersizse chess.js exception fırlatır)
  let result;
  try {
    result = engine.move({ from: moveObj.from, to: moveObj.to, promotion: moveObj.promotion || 'q' });
  } catch { return state; }
  if (!result) return state;

  // Süre güncelle — Lichess mantığı:
  // moveCount 0 (beyazın ilk hamlesi) ve 1 (siyahın ilk hamlesi) süreyi tüketmez.
  // moveCount >= 2'den itibaren aktif oyuncunun süresi azaltılır.
  const currentMoveCount = state.moveCount ?? 0;
  let timeX = state.timeX, timeO = state.timeO;
  if (state.gameStarted && state.lastMoveAt) {
    const elapsed = serverNow() - new Date(state.lastMoveAt).getTime();
    if (state.turn === 'X') timeX = Math.max(0, timeX - elapsed);
    else                    timeO = Math.max(0, timeO - elapsed);
    // Süresi bitmiş oyuncunun hamlesi sayılmaz
    if ((state.turn === 'X' ? timeX : timeO) <= 0) {
      return { ...applyChessTimeout(state, state.turn), timeX, timeO };
    }
  }
  // gameStarted: siyah ilk hamlesini yaptığı anda (moveCount 1→2) true olur
  const newMoveCount = currentMoveCount + 1;
  const newGameStarted = newMoveCount >= 2;

  // Motor her hamlede FEN'den kurulduğu için geçmişi bilmez: konumları biz tutuyoruz.
  // Piyon hamlesi / taş alımı (halfmove = 0) sonrası eski konumlar tekrarlanamaz.
  const fenAfter = engine.fen();
  const key = positionKey(fenAfter);
  const history = fenAfter.split(' ')[4] === '0' ? [] : (state.positions || [positionKey(state.fen)]);
  const positions = [...history, key];
  const repeated = positions.filter(k => k === key).length >= 3;

  // Oyun sonu tespiti
  let winner = null, winReason = null;
  if      (engine.isCheckmate())           { winner = state.turn; winReason = 'checkmate'; }
  else if (engine.isStalemate())           { winner = 'draw';     winReason = 'stalemate'; }
  else if (engine.isInsufficientMaterial()){ winner = 'draw';     winReason = 'insufficient'; }
  else if (repeated)                     { winner = 'draw';     winReason = 'repetition'; }
  else if (engine.isDraw())               { winner = 'draw';     winReason = 'fifty_move'; }

  return {
    ...state,
    fen: fenAfter,
    positions,
    lastMove: { from: result.from, to: result.to },
    // Teklifi yalnızca rakibin hamlesi reddetmiş sayılır
    drawOffer: state.drawOffer?.from === state.turn ? state.drawOffer : null,
    turn: state.turn === 'X' ? 'O' : 'X',
    winner,
    winReason,
    scoreX: winner === 'X' ? state.scoreX + 1 : state.scoreX,
    scoreO: winner === 'O' ? state.scoreO + 1 : state.scoreO,
    timeX, timeO,
    lastMoveAt: new Date(serverNow()).toISOString(),
    moveCount: newMoveCount,
    gameStarted: newGameStarted,
  };
}

export function applyChessTimeout(state, timedOutRole) {
  if (!state || state.winner) return state;
  const opponent = timedOutRole === 'X' ? 'O' : 'X';
  // Rakibin yalnız şahı kaldıysa mat edemez: süre bitse de berabere
  const pieces = state.fen?.split(' ')[0] ?? '';
  const canMate = (opponent === 'X' ? /[PNBRQ]/ : /[pnbrq]/).test(pieces);
  const winner = canMate ? opponent : 'draw';
  return {
    ...state, winner, winReason: canMate ? 'timeout' : 'timeout_insufficient',
    [timedOutRole === 'X' ? 'timeX' : 'timeO']: 0,
    scoreX: winner === 'X' ? state.scoreX + 1 : state.scoreX,
    scoreO: winner === 'O' ? state.scoreO + 1 : state.scoreO,
  };
}

/** Teslim / anlaşmada sıradaki oyuncunun harcadığı süreyi saate işler */
export function stopChessClock(state) {
  if (!state.gameStarted || !state.lastMoveAt) return state;
  const key = state.turn === 'X' ? 'timeX' : 'timeO';
  const elapsed = serverNow() - new Date(state.lastMoveAt).getTime();
  return { ...state, [key]: Math.max(0, state[key] - Math.max(0, elapsed)) };
}

export function restartChess(state, newTimeLimitMs) {
  const tl = newTimeLimitMs ?? state.timeLimitMs ?? 10 * 60 * 1000;
  return {
    ...createInitialChessState(tl),
    scoreX: state.scoreX,
    scoreO: state.scoreO,
    round: (state.round || 1) + 1,
  };
}

/* ═══════════════════════════════════════════════════════════
   YARDIMCI FONKSİYONLAR (chess.js sarmalayıcılar)
═══════════════════════════════════════════════════════════ */

function fenToBoard(fen) {
  try {
    const e = new Chess(fen);
    const map = {};
    e.board().forEach(row => row.forEach(cell => { if (cell) map[cell.square] = { type: cell.type, color: cell.color }; }));
    return map;
  } catch { return {}; }
}

function getLegalTargets(fen, fromSq) {
  try { return new Chess(fen).moves({ square: fromSq, verbose: true }).map(m => m.to); }
  catch { return []; }
}

function isPromotionMove(fen, from, to) {
  try { return new Chess(fen).moves({ square: from, verbose: true }).some(m => m.to === to && m.promotion); }
  catch { return false; }
}

function getCheckSquare(fen) {
  try {
    const e = new Chess(fen);
    if (!e.inCheck()) return null;
    const turn = e.turn();
    const king = e.board().flat().find(c => c && c.type === 'k' && c.color === turn);
    return king?.square ?? null;
  } catch { return null; }
}

/* ═══════════════════════════════════════════════════════════
   YENİLEN TAŞLAR
═══════════════════════════════════════════════════════════ */

const PIECE_START_COUNT = { p: 8, n: 2, b: 2, r: 2, q: 1, k: 1 };
const PIECE_VALUES       = { q: 9, r: 5, b: 3, n: 3, p: 1, k: 0 };

function getCapturedPieces(fen) {
  try {
    const e = new Chess(fen);
    const board = e.board().flat().filter(Boolean);
    const onBoard = { w: {}, b: {} };
    board.forEach(c => { onBoard[c.color][c.type] = (onBoard[c.color][c.type] || 0) + 1; });
    const capturedW = {}, capturedB = {};
    ['p','n','b','r','q'].forEach(t => {
      const wMissing = PIECE_START_COUNT[t] - (onBoard.w[t] || 0);
      const bMissing = PIECE_START_COUNT[t] - (onBoard.b[t] || 0);
      if (wMissing > 0) capturedW[t] = wMissing;
      if (bMissing > 0) capturedB[t] = bMissing;
    });
    const scoreW = Object.entries(capturedW).reduce((s,[t,c]) => s + PIECE_VALUES[t]*c, 0);
    const scoreB = Object.entries(capturedB).reduce((s,[t,c]) => s + PIECE_VALUES[t]*c, 0);
    return { capturedByBlack: capturedW, capturedByWhite: capturedB, scoreW, scoreB };
  } catch { return { capturedByBlack:{}, capturedByWhite:{}, scoreW:0, scoreB:0 }; }
}

const PIECE_ORDER = ['q','r','b','n','p'];
function CapturedPieces({ pieces, color, scoreDiff }) {
  const items = [];
  PIECE_ORDER.forEach(t => {
    const cnt = pieces[t] || 0;
    for (let i = 0; i < cnt; i++) {
      items.push(
        <img key={`${t}-${i}`} src={PIECE_URLS[color+t]} alt={t}
          style={{ width:15, height:15, opacity:0.9, filter:'drop-shadow(0 1px 2px rgba(0,0,0,0.8))' }} />
      );
    }
  });
  if (!items.length && scoreDiff <= 0) return null;
  return (
    <div style={{ display:'flex', alignItems:'center', gap:1, flexWrap:'wrap', minHeight:16 }}>
      {items}
      {scoreDiff > 0 && (
        <span style={{ fontSize:10, fontWeight:800, color:'#94a3b8', marginLeft:3 }}>+{scoreDiff}</span>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   TAŞ GÖRSELLERİ — Wikimedia Commons Cburnett (GFDL/GPL)
═══════════════════════════════════════════════════════════ */

const PIECE_URLS = {
  wk: 'https://upload.wikimedia.org/wikipedia/commons/4/42/Chess_klt45.svg',
  wq: 'https://upload.wikimedia.org/wikipedia/commons/1/15/Chess_qlt45.svg',
  wr: 'https://upload.wikimedia.org/wikipedia/commons/7/72/Chess_rlt45.svg',
  wb: 'https://upload.wikimedia.org/wikipedia/commons/b/b1/Chess_blt45.svg',
  wn: 'https://upload.wikimedia.org/wikipedia/commons/7/70/Chess_nlt45.svg',
  wp: 'https://upload.wikimedia.org/wikipedia/commons/4/45/Chess_plt45.svg',
  bk: 'https://upload.wikimedia.org/wikipedia/commons/f/f0/Chess_kdt45.svg',
  bq: 'https://upload.wikimedia.org/wikipedia/commons/4/47/Chess_qdt45.svg',
  br: 'https://upload.wikimedia.org/wikipedia/commons/f/ff/Chess_rdt45.svg',
  bb: 'https://upload.wikimedia.org/wikipedia/commons/9/98/Chess_bdt45.svg',
  bn: 'https://upload.wikimedia.org/wikipedia/commons/e/ef/Chess_ndt45.svg',
  bp: 'https://upload.wikimedia.org/wikipedia/commons/c/c7/Chess_pdt45.svg',
};

/* ═══════════════════════════════════════════════════════════
   ANİMASYONLU TAŞ — SVG <image> + CSS transform kayma
═══════════════════════════════════════════════════════════ */

function AnimatedPiece({ piece, x, y, size, fromX, fromY, shouldAnimate }) {
  const elRef = useRef(null);
  const url = PIECE_URLS[piece.color + piece.type];

  useEffect(() => {
    if (!shouldAnimate || !elRef.current) return;
    const dx = fromX - x, dy = fromY - y;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    const el = elRef.current;
    el.style.transition = 'none';
    el.style.transform  = `translate(${dx}px,${dy}px)`;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      el.style.transition = 'transform 0.18s cubic-bezier(0.25,0.46,0.45,0.94)';
      el.style.transform  = 'translate(0,0)';
    }));
  }, [x, y]); // eslint-disable-line

  if (!url) return null;

  const pad = size * 0.03;
  const imgSize = size * 0.94;

  return (
    <g style={{ pointerEvents: 'none' }}>
      <ellipse
        cx={x + size * 0.5} cy={y + size * 0.88}
        rx={size * 0.28}    ry={size * 0.07}
        fill="rgba(0,0,0,0.35)" style={{ filter: 'blur(2px)' }}
      />
      <foreignObject x={x + pad} y={y + pad} width={imgSize} height={imgSize} style={{ overflow:'visible' }}>
        <img
          ref={elRef}
          src={url}
          alt=""
          width={imgSize}
          height={imgSize}
          style={{
            display:'block',
            width: imgSize,
            height: imgSize,
            filter: piece.color === 'b'
              ? 'drop-shadow(0 1px 2px rgba(0,0,0,0.9))'
              : 'drop-shadow(0 1px 3px rgba(0,0,0,0.7))',
            pointerEvents:'none',
            userSelect:'none',
          }}
        />
      </foreignObject>
    </g>
  );
}

/* ═══════════════════════════════════════════════════════════
   TERFİ MODALİ
═══════════════════════════════════════════════════════════ */

function PromotionModal({ color, onSelect }) {
  const pieces = ['q','r','b','n'];
  const labels = { q:'Vezir', r:'Kale', b:'Fil', n:'At' };
  return (
    <div style={{
      position:'absolute', inset:0, zIndex:100,
      background:'rgba(0,0,0,0.78)', backdropFilter:'blur(5px)',
      display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:14,
      borderRadius:6,
    }}>
      <p style={{ color:'#e2e8f0', fontSize:13, fontWeight:700, margin:0 }}>Terfi — Taş seç</p>
      <div style={{ display:'flex', gap:10 }}>
        {pieces.map(p => (
          <button key={p} onClick={() => onSelect(p)} style={{
            width:68, height:68, background:'rgba(255,255,255,0.08)',
            border:'2px solid rgba(255,255,255,0.2)', borderRadius:14, cursor:'pointer',
            display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:4,
            transition:'background 0.15s, border-color 0.15s, transform 0.12s',
          }}
            onMouseEnter={e => { e.currentTarget.style.background='rgba(165,180,252,0.22)'; e.currentTarget.style.borderColor='#a5b4fc'; e.currentTarget.style.transform='scale(1.07)'; }}
            onMouseLeave={e => { e.currentTarget.style.background='rgba(255,255,255,0.08)'; e.currentTarget.style.borderColor='rgba(255,255,255,0.2)'; e.currentTarget.style.transform='scale(1)'; }}
          >
            <img src={PIECE_URLS[color+p]} alt={labels[p]} style={{ width:42, height:42, filter:'drop-shadow(0 1px 3px rgba(0,0,0,0.8))' }} />
            <span style={{ fontSize:9, color:'#94a3b8', fontWeight:700 }}>{labels[p]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   SVG TAHTA
═══════════════════════════════════════════════════════════ */

const CLR_LIGHT = '#f0d9b5';
const CLR_DARK  = '#b58863';
const FILES_ARR = ['a','b','c','d','e','f','g','h'];
const RANKS_ARR = ['1','2','3','4','5','6','7','8'];

function sqToCoord(sq, flip, SQ) {
  const fi = FILES_ARR.indexOf(sq[0]);
  const ri = RANKS_ARR.indexOf(sq[1]);
  return { x: (flip ? 7 - fi : fi) * SQ, y: (flip ? ri : 7 - ri) * SQ };
}

function ChessBoard({ fen, prevFen, orientation, selectedSq, legalTargets, lastMove,
  onSquareClick, myTurn, pendingPromotion, onPromotionSelect }) {

  const board     = useMemo(() => fenToBoard(fen),     [fen]);
  const prevBoard = useMemo(() => fenToBoard(prevFen || fen), [prevFen, fen]);
  const checkSq   = useMemo(() => getCheckSquare(fen), [fen]);

  const flip = orientation === 'black';
  const SZ   = 320, SQ = SZ / 8;
  const fileOrd = flip ? [7,6,5,4,3,2,1,0] : [0,1,2,3,4,5,6,7];
  const rankOrd = flip ? [0,1,2,3,4,5,6,7] : [7,6,5,4,3,2,1,0];
  const myColor = orientation === 'black' ? 'b' : 'w';

  // Animasyon: yeni konumdaki taşın önceki konumu
  const prevCoordOf = useCallback((sq) => {
    if (prevBoard[sq]) return null; // aynı karede → animasyon yok
    if (lastMove?.to === sq && lastMove?.from)
      return sqToCoord(lastMove.from, flip, SQ);
    return null;
  }, [prevBoard, lastMove, flip, SQ]);

  return (
    <div className="chess-w" style={{ position:'relative', width:'100%', maxWidth:SZ, margin:'0 auto' }}>
      <svg
        width={SZ} height={SZ} viewBox={`0 0 ${SZ} ${SZ}`}
        style={{
          display:'block', width:'100%', height:'auto',
          borderRadius:4,
          boxShadow:'0 8px 48px rgba(0,0,0,0.7), 0 2px 8px rgba(0,0,0,0.4)',
          touchAction:'none',
        }}
      >
        <rect x={0} y={0} width={SZ} height={SZ} fill="none" stroke="rgba(0,0,0,0.4)" strokeWidth={2} rx={4} />

        {/* Kareler */}
        {rankOrd.map((r, ri) => fileOrd.map((f, fi) => {
          const s      = FILES_ARR[f] + RANKS_ARR[r];
          const isLight = (f + r) % 2 === 1;
          const piece   = board[s];
          const isSel   = selectedSq === s;
          const isLastF = lastMove?.from === s, isLastT = lastMove?.to === s;
          const isLegal = legalTargets.includes(s);
          const isCap   = isLegal && !!piece;
          const isChk   = checkSq === s;
          const x = fi * SQ, y = ri * SQ;

          let fill = isLight ? CLR_LIGHT : CLR_DARK;
          if (isLastF || isLastT) fill = isLight ? '#cdd16f' : '#aaa23a';
          if (isSel)  fill = isLight ? '#7fc97f' : '#5dae5d';
          if (isChk)  fill = isLight ? '#ff7878' : '#cc4444';

          return (
            <g key={s} onClick={() => onSquareClick(s)} style={{ cursor: myTurn ? 'pointer' : 'default' }}>
              <rect x={x} y={y} width={SQ} height={SQ} fill={fill} />
              {fi === 0 && (
                <text x={x+2.5} y={y+11} fontSize={9} fontWeight={700}
                  fill={isLight ? CLR_DARK : CLR_LIGHT}
                  style={{ userSelect:'none', fontFamily:'monospace' }}>
                  {RANKS_ARR[r]}
                </text>
              )}
              {ri === 7 && (
                <text x={x+SQ-10} y={y+SQ-2.5} fontSize={9} fontWeight={700}
                  fill={isLight ? CLR_DARK : CLR_LIGHT}
                  style={{ userSelect:'none', fontFamily:'monospace' }}>
                  {FILES_ARR[f]}
                </text>
              )}
              {isLegal && !isCap && (
                <circle cx={x+SQ/2} cy={y+SQ/2} r={SQ*0.16} fill="rgba(0,0,0,0.18)" />
              )}
              {isCap && (
                <circle cx={x+SQ/2} cy={y+SQ/2} r={SQ*0.48}
                  fill="none" stroke="rgba(0,0,0,0.22)" strokeWidth={SQ*0.1} />
              )}
            </g>
          );
        }))}

        {/* Taşlar — ayrı pass (z-order) */}
        {rankOrd.map((r, ri) => fileOrd.map((f, fi) => {
          const s     = FILES_ARR[f] + RANKS_ARR[r];
          const piece = board[s];
          if (!piece) return null;
          const x = fi * SQ, y = ri * SQ;
          const prev = prevCoordOf(s);

          return (
            <g key={`p-${s}`}
              onClick={() => onSquareClick(s)}
              style={{ cursor: myTurn && piece.color === myColor ? 'grab' : 'default' }}
            >
              <AnimatedPiece
                piece={piece} x={x} y={y} size={SQ}
                fromX={prev?.x ?? x} fromY={prev?.y ?? y}
                shouldAnimate={!!prev}
              />
            </g>
          );
        }))}
      </svg>

      {pendingPromotion && (
        <PromotionModal color={pendingPromotion.color} onSelect={onPromotionSelect} />
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   SAYAÇ
═══════════════════════════════════════════════════════════ */

function fmtTime(ms) {
  if (!ms || ms <= 0) return '0:00';
  const s = Math.floor(ms / 1000), m = Math.floor(s / 60);
  return `${m}:${(s % 60).toString().padStart(2,'0')}`;
}

function Clock({ timeMs, timeLimitMs, isRunning, label, accentColor }) {
  const display = timeMs ?? 0;
  const urgent = display < 30000;
  // Progress bar: kalan süre / başlangıç süresi
  const pct = Math.max(0, Math.min(1, display / Math.max(timeLimitMs || display || 1, 1)));

  return (
    <div style={{
      padding:'5px 12px', borderRadius:10, minWidth:80,
      background: isRunning ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.03)',
      border: `1.5px solid ${isRunning ? (urgent ? '#ef4444' : accentColor+'88') : 'rgba(255,255,255,0.07)'}`,
      display:'flex', flexDirection:'column', alignItems:'center', gap:2,
      transition:'border-color 0.3s',
    }}>
      <span style={{ fontSize:9, color:'#475569', fontWeight:700, letterSpacing:'0.05em' }}>{label}</span>
      <span style={{
        fontSize:19, fontWeight:900, fontVariantNumeric:'tabular-nums',
        color: urgent && isRunning ? '#f87171' : isRunning ? '#e2e8f0' : '#475569',
        transition:'color 0.3s',
      }}>
        {fmtTime(display)}
      </span>
      <div style={{ width:'100%', height:3, borderRadius:2, background:'rgba(255,255,255,0.06)' }}>
        <div style={{
          width:`${pct*100}%`, height:'100%', borderRadius:2,
          background: urgent ? '#ef4444' : accentColor,
          transition:'width 0.2s linear, background 0.3s',
        }} />
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   ANA BİLEŞEN
═══════════════════════════════════════════════════════════ */

export default function ChessGame({
  gameState, myUid, myRole, onMove,
  onRequestRestart, onAcceptRestart, onDeclineRestart, onTimeout,
  onOfferDraw, onRespondDraw,
  playerX, playerO, bet = 0, myCoins = 0,
}) {
  const [selectedSq,       setSelectedSq]       = useState(null);
  const [legalTargets,     setLegalTargets]      = useState([]);
  const [pendingPromotion, setPendingPromotion]  = useState(null);
  const [prevFen,          setPrevFen]           = useState(null);
  const prevFenRef      = useRef(null);

  const {
    fen, turn, winner, winReason,
    scoreX=0, scoreO=0, round=1,
    restartRequest, drawOffer, timeLimitMs, timeX, timeO, lastMoveAt,
    gameStarted = false, moveCount = 0, lastMove = null,
  } = gameState || {};

  const isMyTurn        = !!(myRole && turn === myRole && !winner);
  const isDraw          = winner === 'draw';
  const hasWinner       = !!(winner && !isDraw);
  const waitingForPlayer = !playerX || !playerO;
  const orientation     = myRole === 'O' ? 'black' : 'white';
  const myColor         = myRole === 'O' ? 'b' : 'w';
  const pendingReq      = restartRequest || null;
  const iRequested      = pendingReq?.from === myRole;
  const otherRequested  = !!(pendingReq && myRole && !iRequested);
  const iOfferedDraw    = drawOffer?.from === myRole;
  const opponentOfferedDraw = !!(drawOffer && myRole && drawOffer.from !== myRole);

  // FEN değişince animasyon için önceki FEN'i sakla
  useEffect(() => {
    if (fen && fen !== prevFenRef.current) {
      setPrevFen(prevFenRef.current);
      prevFenRef.current = fen;
    }
  }, [fen]);

  // Canlı süre: state'ten hesaplanır, saat çalışırken 200ms'de bir yenilenir
  const clockRunning = !winner && !waitingForPlayer && gameStarted;
  const [now, setNow] = useState(() => serverNow());
  useEffect(() => {
    if (!clockRunning) return;
    const id = setInterval(() => setNow(serverNow()), 200);
    return () => clearInterval(id);
  }, [clockRunning]);

  const elapsed = clockRunning && lastMoveAt ? Math.max(0, now - new Date(lastMoveAt).getTime()) : 0;
  const timeXLive = Math.max(0, (timeX ?? 0) - (turn === 'X' ? elapsed : 0));
  const timeOLive = Math.max(0, (timeO ?? 0) - (turn === 'O' ? elapsed : 0));
  const turnTime  = turn === 'X' ? timeXLive : timeOLive;

  const onTimeoutRef = useRef(onTimeout);
  useEffect(() => { onTimeoutRef.current = onTimeout; });

  // Kendi süren bittiyse hemen bildir
  const myFlagFell = clockRunning && myRole === turn && turnTime <= 0;
  useEffect(() => {
    if (!myFlagFell) return;
    onTimeoutRef.current?.(myRole);
    // Yazma başarısız olursa tekrar dene (aynı sonuç iki kez yazılmaz)
    const id = setInterval(() => onTimeoutRef.current?.(myRole), 3000);
    return () => clearInterval(id);
  }, [myFlagFell, myRole]); // eslint-disable-line react-hooks/exhaustive-deps

  // Rakip çevrimdışıysa saati kimse durdurmaz: bekleyen taraf da bildirir.
  useEffect(() => {
    if (!clockRunning || !myRole || myRole === turn) return;
    const remaining = (turn === 'X' ? timeX : timeO) ?? 0;
    const spent = lastMoveAt ? Math.max(0, serverNow() - new Date(lastMoveAt).getTime()) : 0;
    let retry;
    const id = setTimeout(() => {
      onTimeoutRef.current?.(turn);
      retry = setInterval(() => onTimeoutRef.current?.(turn), CLAIM_GRACE_MS);
    }, Math.max(0, remaining - spent) + CLAIM_GRACE_MS);
    return () => { clearTimeout(id); clearInterval(retry); };
  }, [clockRunning, myRole, turn, timeX, timeO, lastMoveAt]);

  // Hamle geldiğinde ya da oyun bittiğinde seçim ve terfi penceresi kapanır
  useEffect(() => {
    setSelectedSq(null); setLegalTargets([]); setPendingPromotion(null);
  }, [fen, winner]);

  const handlePromotionSelect = useCallback((piece) => {
    if (!pendingPromotion) return;
    const mv = { from: pendingPromotion.from, to: pendingPromotion.to, promotion: piece };
    setPendingPromotion(null); setSelectedSq(null); setLegalTargets([]);
    onMove(mv);
  }, [pendingPromotion, onMove]);

  const handleSquareClick = useCallback((square) => {
    if (!isMyTurn || !fen || winner) return;

    if (selectedSq === square) { setSelectedSq(null); setLegalTargets([]); return; }

    if (selectedSq && legalTargets.includes(square)) {
      if (isPromotionMove(fen, selectedSq, square)) {
        setPendingPromotion({ from: selectedSq, to: square, color: myColor });
        return;
      }
      const mv = { from: selectedSq, to: square };
      setSelectedSq(null); setLegalTargets([]);
      onMove(mv);
      return;
    }

    const piece = fenToBoard(fen)[square];
    if (!piece || piece.color !== myColor) { setSelectedSq(null); setLegalTargets([]); return; }
    setSelectedSq(square);
    setLegalTargets(getLegalTargets(fen, square));
  }, [isMyTurn, fen, winner, selectedSq, legalTargets, myColor, onMove]);

  const statusText = useMemo(() => {
    if (!playerX || !playerO) return 'Rakip bekleniyor…';
    if (!gameStarted) {
      // Lichess mantığı: moveCount 0 → beyaz hamle bekliyor, 1 → siyah bekliyor
      if (moveCount === 0) return '⏳ Beyaz ilk hamlesini yapana kadar süreler çalışmaz';
      if (moveCount === 1) return '⏳ Siyah ilk hamlesini yapsın, sonra süreler başlar';
    }
    if (isDraw) {
      const r = { stalemate:'Pat', fifty_move:'50 hamle', insufficient:'Yetersiz materyal', repetition:'Tekrar', agreement:'Anlaşma', timeout_insufficient:'Süre doldu, mat için taş yok' };
      return `Berabere! (${r[winReason]||'Berabere'}) 🤝`;
    }
    if (hasWinner) {
      const wn = winner==='X' ? (playerX?.name||'Beyaz') : (playerO?.name||'Siyah');
      const r  = { checkmate:'Şah mat', timeout:'Süre doldu', resign:'Teslim' };
      return `${wn} kazandı! ${r[winReason]?`(${r[winReason]})`:''}🎉`;
    }
    if (getCheckSquare(fen || INITIAL_FEN)) return isMyTurn ? '⚠️ Şah altındasın!' : '⚠️ Şah!';
    return isMyTurn ? '♟️ Senin sıran!'
      : `${turn==='X'?(playerX?.name||'Beyaz'):(playerO?.name||'Siyah')} oynuyor…`;
  }, [fen, turn, winner, winReason, playerX, playerO, isMyTurn, isDraw, hasWinner, gameStarted, moveCount]);

  const captured = useMemo(() => getCapturedPieces(fen || INITIAL_FEN), [fen]);

  if (!gameState) return (
    <div style={{ flex:1, display:'flex', alignItems:'center', justifyContent:'center' }}>
      <span style={{ color:'#334155', fontSize:13 }}>Oyun yükleniyor…</span>
    </div>
  );

  const topRole = orientation==='white' ? 'O' : 'X';
  const botRole = orientation==='white' ? 'X' : 'O';
  const topP    = topRole==='X' ? playerX : playerO;
  const botP    = botRole==='X' ? playerX : playerO;
  const topTL   = topRole==='X' ? timeXLive : timeOLive;
  const botTL   = botRole==='X' ? timeXLive : timeOLive;
  const topRun  = !winner && !waitingForPlayer && gameStarted && turn===topRole;
  const botRun  = !winner && !waitingForPlayer && gameStarted && turn===botRole;

  const renderPlayerRow = ({ player, timeMs, isRunning, role }) => {
    // Bu oyuncunun rengi: X=beyaz(w), O=siyah(b)
    const pieceColor = role === 'X' ? 'w' : 'b';
    // Rakip tarafından alınan bu oyuncunun taşları
    const capturedMine = pieceColor === 'w' ? captured.capturedByBlack : captured.capturedByWhite;
    // Bu oyuncunun aldığı taşlar (rakibin kayıpları)
    const capturedByMe = pieceColor === 'w' ? captured.capturedByWhite : captured.capturedByBlack;
    const myScore  = pieceColor === 'w' ? captured.scoreB : captured.scoreW;
    const oppScore = pieceColor === 'w' ? captured.scoreW : captured.scoreB;
    const diff     = myScore - oppScore;
    return (
      <div className="chess-w" style={{ display:'flex', flexDirection:'column', width:'100%', maxWidth:320, gap:3 }}>
        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:8 }}>
          <div style={{ display:'flex', alignItems:'center', gap:8, flex:1, minWidth:0 }}>
            <div style={{
              width:28, height:28, borderRadius:'50%',
              background: role==='X' ? 'rgba(255,255,255,0.9)' : '#181830',
              border:`2px solid ${isRunning?'#a5b4fc':'rgba(255,255,255,0.1)'}`,
              display:'flex', alignItems:'center', justifyContent:'center',
              flexShrink:0, overflow:'hidden',
              boxShadow: isRunning ? '0 0 8px rgba(165,180,252,0.5)' : 'none',
              transition:'border-color 0.3s, box-shadow 0.3s',
            }}>
              <img src={PIECE_URLS[role==='X'?'wk':'bk']} alt="" style={{ width:22, height:22 }} />
            </div>
            <span style={{
              fontSize:12, fontWeight:700,
              color: isRunning ? '#e2e8f0' : '#475569',
              overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap',
              transition:'color 0.3s',
            }}>
              {player?.name || '?'}
            </span>
            {isRunning && <span style={{ fontSize:11, color:'#4ade80', fontWeight:800, flexShrink:0 }}>●</span>}
          </div>
          <Clock timeMs={timeMs} timeLimitMs={timeLimitMs} isRunning={isRunning}
            label={role==='X'?'Beyaz':'Siyah'}
            accentColor={role==='X'?'#e2e8f0':'#94a3b8'}
          />
        </div>
        {/* Yenilen taşlar: rakip tarafından alınan rakibin taşları bu oyuncunun altında */}
        <CapturedPieces
          pieces={capturedByMe}
          color={pieceColor === 'w' ? 'b' : 'w'}
          scoreDiff={diff > 0 ? diff : 0}
        />
      </div>
    );
  };

  return (
    <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:10, padding:'12px 10px', userSelect:'none' }}>

      {bet > 0 && (
        <div style={{
          padding:'4px 14px', borderRadius:20,
          background:'rgba(234,179,8,0.12)', border:'1px solid rgba(234,179,8,0.3)',
          fontSize:12, fontWeight:700, color:'#fbbf24',
        }}>
          🪙 {bet} bahis
        </div>
      )}

      <div style={{ display:'flex', alignItems:'center', gap:10 }}>
        <span style={{ fontSize:18, fontWeight:900, color:scoreX>scoreO?'#e2e8f0':'#475569' }}>{scoreX}</span>
        <span style={{ fontSize:10, color:'#334155', fontWeight:700 }}>RAUNT {round}</span>
        <span style={{ fontSize:18, fontWeight:900, color:scoreO>scoreX?'#e2e8f0':'#475569' }}>{scoreO}</span>
      </div>

      {renderPlayerRow({ player: topP, timeMs: topTL, isRunning: topRun, role: topRole })}

      <div className="chess-w" style={{
        width:'100%', maxWidth:320,
        opacity: waitingForPlayer ? 0.5 : 1,
        pointerEvents: (isMyTurn && !waitingForPlayer) ? 'auto' : 'none',
        transition:'opacity 0.3s',
      }}>
        <ChessBoard
          fen={fen || INITIAL_FEN}
          prevFen={prevFen}
          orientation={orientation}
          selectedSq={selectedSq}
          legalTargets={legalTargets}
          lastMove={lastMove}
          onSquareClick={handleSquareClick}
          myTurn={isMyTurn && !waitingForPlayer}
          pendingPromotion={pendingPromotion}
          onPromotionSelect={handlePromotionSelect}
        />
      </div>

      {renderPlayerRow({ player: botP, timeMs: botTL, isRunning: botRun, role: botRole })}

      <div style={{
        fontSize:13, fontWeight:700, textAlign:'center', minHeight:18,
        color: hasWinner?'#fbbf24' : isDraw?'#94a3b8' : isMyTurn?'#4ade80':'#475569',
        transition:'color 0.3s',
      }}>
        {waitingForPlayer ? '⌛ Rakip bekleniyor…' : statusText}
      </div>

      {!winner && myRole && !waitingForPlayer && (
        <div style={{ display:'flex', gap:8, alignItems:'center' }}>
          <button
            onClick={() => { if (window.confirm('Teslim olmak istediğinize emin misiniz?')) onMove({ resign:true }); }}
            style={{
              padding:'6px 18px', borderRadius:10,
              border:'1px solid rgba(239,68,68,0.3)',
              background:'rgba(239,68,68,0.06)', color:'#f87171',
              fontSize:11, fontWeight:700, cursor:'pointer', transition:'background 0.2s',
            }}>
            🏳️ Teslim Ol
          </button>
          {onOfferDraw && !iOfferedDraw && !opponentOfferedDraw && (
            <button
              onClick={() => { if (window.confirm('Beraberlik teklif etmek istiyor musunuz?')) onOfferDraw?.(); }}
              style={{
                padding:'6px 18px', borderRadius:10,
                border:'1px solid rgba(148,163,184,0.25)',
                background:'rgba(148,163,184,0.06)', color:'#94a3b8',
                fontSize:11, fontWeight:700, cursor:'pointer', transition:'background 0.2s',
              }}>
              🤝 Beraberlik Teklif Et
            </button>
          )}
          {iOfferedDraw && (
            <span style={{
              padding:'6px 14px', borderRadius:10,
              border:'1px solid rgba(148,163,184,0.2)',
              background:'rgba(148,163,184,0.05)',
              fontSize:11, fontWeight:700, color:'#475569',
            }}>
              ⌛ Teklif gönderildi…
            </span>
          )}
        </div>
      )}

      {/* Rakibin beraberlik teklifi */}
      {!winner && opponentOfferedDraw && onRespondDraw && (
        <div style={{
          display:'flex', flexDirection:'column', alignItems:'center', gap:8,
          padding:'14px 18px', borderRadius:16,
          background:'rgba(255,255,255,0.04)', border:'1px solid rgba(255,255,255,0.12)',
          width:'100%', maxWidth:300,
        }}>
          <p style={{ fontSize:13, fontWeight:700, color:'#e2e8f0', textAlign:'center', margin:0 }}>
            {drawOffer?.from === 'X' ? (playerX?.name||'Beyaz') : (playerO?.name||'Siyah')} beraberlik teklif ediyor 🤝
          </p>
          <div style={{ display:'flex', gap:8, width:'100%' }}>
            <button onClick={() => onRespondDraw?.(true)} style={{
              flex:1, padding:'9px 0', borderRadius:10, border:'none',
              background:'linear-gradient(135deg,#059669,#10b981)', color:'#fff',
              fontSize:12, fontWeight:700, cursor:'pointer',
            }}>
              ✓ Kabul Et
            </button>
            <button onClick={() => onRespondDraw?.(false)} style={{
              flex:1, padding:'9px 0', borderRadius:10,
              border:'1px solid rgba(239,68,68,0.3)',
              background:'rgba(239,68,68,0.08)', color:'#f87171',
              fontSize:12, fontWeight:700, cursor:'pointer',
            }}>
              ✕ Reddet
            </button>
          </div>
        </div>
      )}

      {winner && myRole && !pendingReq && (
        <button onClick={onRequestRestart} style={{
          marginTop:4, padding:'10px 28px', borderRadius:12, border:'none',
          background:'linear-gradient(135deg,#4f46e5,#7c3aed)', color:'#fff',
          fontSize:13, fontWeight:700, cursor:'pointer',
          boxShadow:'0 4px 16px rgba(79,70,229,0.35)',
        }}>
          🔄 Tekrar Oyna
        </button>
      )}

      {winner && iRequested && (
        <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:6, marginTop:4 }}>
          <div style={{
            padding:'10px 18px', borderRadius:12,
            background:'rgba(79,70,229,0.12)', border:'1px solid rgba(79,70,229,0.3)',
            fontSize:12, color:'#a5b4fc', fontWeight:700, textAlign:'center',
          }}>
            ⌛ Rakibin cevabı bekleniyor…
            {pendingReq?.bet>0 && <div style={{ fontSize:11, color:'#fbbf24', marginTop:3 }}>Bahis: 🪙 {pendingReq.bet}</div>}
            {pendingReq?.timeLimitMs && <div style={{ fontSize:11, color:'#94a3b8', marginTop:2 }}>⏱ {fmtTime(pendingReq.timeLimitMs)}</div>}
          </div>
          <button onClick={onDeclineRestart} style={{ fontSize:11, color:'#475569', background:'none', border:'none', cursor:'pointer', textDecoration:'underline' }}>
            İptal et
          </button>
        </div>
      )}

      {winner && otherRequested && (
        <div style={{
          display:'flex', flexDirection:'column', alignItems:'center', gap:8,
          marginTop:4, padding:'14px 18px', borderRadius:16,
          background:'rgba(255,255,255,0.04)', border:'1px solid rgba(255,255,255,0.12)',
          width:'100%', maxWidth:300,
        }}>
          <p style={{ fontSize:13, fontWeight:700, color:'#e2e8f0', textAlign:'center' }}>
            {pendingReq.from==='X'?(playerX?.name||'Beyaz'):(playerO?.name||'Siyah')} tekrar oynamak istiyor!
          </p>
          {pendingReq?.bet>0 && <p style={{ fontSize:12, color:'#fbbf24', fontWeight:700 }}>🪙 {pendingReq.bet} bahis</p>}
          {pendingReq?.timeLimitMs && <p style={{ fontSize:12, color:'#94a3b8' }}>⏱ {fmtTime(pendingReq.timeLimitMs)}</p>}
          {pendingReq?.bet>0 && myCoins<pendingReq.bet && (
            <p style={{ fontSize:11, color:'#f87171' }}>Yetersiz altın (gereken: 🪙 {pendingReq.bet})</p>
          )}
          <div style={{ display:'flex', gap:8, width:'100%' }}>
            <button onClick={onAcceptRestart}
              disabled={pendingReq?.bet>0 && myCoins<pendingReq.bet}
              style={{
                flex:1, padding:'9px 0', borderRadius:10, border:'none',
                background:(!pendingReq?.bet||myCoins>=pendingReq.bet)?'linear-gradient(135deg,#059669,#10b981)':'rgba(255,255,255,0.05)',
                color:(!pendingReq?.bet||myCoins>=pendingReq.bet)?'#fff':'#334155',
                fontSize:12, fontWeight:700,
                cursor:(!pendingReq?.bet||myCoins>=pendingReq.bet)?'pointer':'default',
              }}>
              ✓ Kabul
            </button>
            <button onClick={onDeclineRestart} style={{
              flex:1, padding:'9px 0', borderRadius:10,
              border:'1px solid rgba(239,68,68,0.3)',
              background:'rgba(239,68,68,0.08)', color:'#f87171',
              fontSize:12, fontWeight:700, cursor:'pointer',
            }}>
              ✕ Red
            </button>
          </div>
        </div>
      )}
    </div>
  );
}