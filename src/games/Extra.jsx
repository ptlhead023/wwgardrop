import { useState } from 'react';
import AvatarRender from '../AvatarRender';

const N = 8;
const SHIPS = [4, 3, 3, 2];
const HANDS = { rock: '✊ Taş', paper: '✋ Kağıt', scissors: '✌️ Makas' };
const BEATS = { rock: 'scissors', paper: 'rock', scissors: 'paper' };
const other = (r) => (r === 'X' ? 'O' : 'X');
const base = () => ({ turn: 'X', winner: null, scoreX: 0, scoreO: 0, round: 1, restartRequest: null });
const score = (s, w) => ({ ...s, winner: w, scoreX: s.scoreX + (w === 'X' ? 1 : 0), scoreO: s.scoreO + (w === 'O' ? 1 : 0) });
const fresh = (create) => (s) => ({ ...create(), scoreX: s.scoreX, scoreO: s.scoreO, round: s.round + 1 });

export const createRps = () => ({ ...base(), picks: {} });
export const restartRps = fresh(createRps);
export function applyRps(s, hand, role) {
  if (!s || s.winner || !HANDS[hand] || s.picks[role]) return s;
  const picks = { ...s.picks, [role]: hand };
  if (!picks.X || !picks.O) return { ...s, picks };
  const w = picks.X === picks.O ? 'draw' : BEATS[picks.X] === picks.O ? 'X' : 'O';
  return score({ ...s, picks }, w);
}

export const createShips = () => ({ ...base(), fleet: {}, shots: { X: [], O: [] } });
export const restartShips = fresh(createShips);
export function applyShips(s, move, role) {
  if (!s || s.winner) return s;
  if (move.fleet) return s.fleet[role] ? s : { ...s, fleet: { ...s.fleet, [role]: move.fleet } };
  const enemy = s.fleet[other(role)];
  if (!s.fleet[role] || !enemy || s.turn !== role || s.shots[role].includes(move.cell)) return s;
  const shots = { ...s.shots, [role]: [...s.shots[role], move.cell] };
  const next = { ...s, shots, turn: enemy.includes(move.cell) ? role : other(role) };
  return enemy.every((c) => shots[role].includes(c)) ? score(next, role) : next;
}

const btn = { padding: '10px 14px', margin: 4, borderRadius: 8, border: '1px solid #475569', background: '#1e293b', color: '#fff', cursor: 'pointer' };

function Frame({ gameState: s, myRole, playerX, playerO, slugMap, bet, onRequestRestart, onAcceptRestart, onDeclineRestart, children }) {
  const name = { X: playerX?.name || 'Oyuncu 1', O: playerO?.name || 'Oyuncu 2' };
  const req = s.restartRequest;
  return (
    <div style={{ textAlign: 'center', color: '#fff', padding: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 16 }}>
        {['X', 'O'].map((r, i) => (
          <div key={r} style={{ order: i * 2 }}>
            <AvatarRender equippedItems={(r === 'X' ? playerX : playerO)?.equippedItems || {}} slugMap={slugMap || {}} size={48} />
            <div>{name[r]}</div>
          </div>
        ))}
        <div style={{ order: 1 }}><b>{s.scoreX} - {s.scoreO}</b><div>Bahis: {bet || 0}</div></div>
      </div>
      {children}
      {s.winner && <div>{s.winner === 'draw' ? 'Berabere' : `${name[s.winner]} kazandı`}</div>}
      {s.winner && myRole && (!req
        ? <button style={btn} onClick={() => onRequestRestart()}>Tekrar oyna</button>
        : req.from === myRole ? <div>Rakip bekleniyor…</div>
        : <div>Yeni el isteği (bahis {req.bet || 0})<button style={btn} onClick={() => onAcceptRestart()}>Kabul</button><button style={btn} onClick={() => onDeclineRestart()}>Reddet</button></div>)}
    </div>
  );
}

export function Rps(props) {
  const { gameState: s, myRole, onMove } = props;
  if (!s?.picks) return null;
  return (
    <Frame {...props}>
      {s.winner
        ? <h3>{HANDS[s.picks.X]} — {HANDS[s.picks.O]}</h3>
        : s.picks[myRole] ? <p>Seçimin: {HANDS[s.picks[myRole]]}. Rakip bekleniyor…</p>
        : myRole && Object.entries(HANDS).map(([k, v]) => <button key={k} style={btn} onClick={() => onMove(k)}>{v}</button>)}
    </Frame>
  );
}

function Grid({ color, onPick }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${N}, 1fr)`, gap: 2, maxWidth: 300, margin: '8px auto' }}>
      {Array.from({ length: N * N }, (_, i) => <button key={i} onClick={() => onPick?.(i)} style={{ aspectRatio: '1', border: 0, borderRadius: 3, background: color(i) }} />)}
    </div>
  );
}

export function Battleship(props) {
  const { gameState: s, myRole, onMove } = props;
  const [ships, setShips] = useState([]);
  const [vertical, setVertical] = useState(false);
  if (!s?.shots) return null;
  const mine = s.fleet[myRole];
  const cells = ships.flat();
  const place = (i) => {
    const len = SHIPS[ships.length];
    if (!len || (vertical ? Math.floor(i / N) : i % N) + len > N) return;
    const ship = Array.from({ length: len }, (_, k) => i + k * (vertical ? N : 1));
    if (!ship.some((c) => cells.includes(c))) setShips([...ships, ship]);
  };
  const paint = (fleet, shots, reveal) => (i) => shots.includes(i) ? (fleet.includes(i) ? '#dc2626' : '#94a3b8') : reveal && fleet.includes(i) ? '#16a34a' : '#1d4ed8';
  const foe = other(myRole);
  return (
    <Frame {...props}>
      {!myRole ? <p>Maç sürüyor</p> : !mine ? (
        <>
          <p>{ships.length < SHIPS.length ? `${SHIPS[ships.length]} karelik gemiyi yerleştir` : 'Filo hazır'}</p>
          <Grid color={(i) => (cells.includes(i) ? '#16a34a' : '#1d4ed8')} onPick={place} />
          <button style={btn} onClick={() => setVertical(!vertical)}>{vertical ? 'Dikey' : 'Yatay'}</button>
          <button style={btn} onClick={() => setShips([])}>Temizle</button>
          {ships.length === SHIPS.length && <button style={btn} onClick={() => { onMove({ fleet: cells }); setShips([]); }}>Hazır</button>}
        </>
      ) : !s.fleet[foe] ? <p>Rakibin yerleştirmesi bekleniyor…</p> : (
        <>
          {!s.winner && <p>{s.turn === myRole ? 'Sıra sende' : 'Rakibin sırası'}</p>}
          <Grid color={paint(s.fleet[foe], s.shots[myRole], !!s.winner)} onPick={(i) => onMove({ cell: i })} />
          <p>Senin filon</p>
          <Grid color={paint(mine, s.shots[foe], true)} />
        </>
      )}
    </Frame>
  );
}
