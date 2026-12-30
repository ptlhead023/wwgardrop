import { userRef } from '../userRef';
/**
 * Oyun sonu ve bahis işlemleri. Hepsi transaction ile çalışır: iki cihaz aynı
 * anda tetiklese bile sonuç bir kez yazılır, bahis bir kez dağıtılır.
 */
import { doc, collection, addDoc, serverTimestamp, runTransaction } from 'firebase/firestore';
import { db } from '../firebase';

const GAME_LABEL = { tictactoe: 'XOX', memory: 'Hafıza', chess: 'Satranç', rps: 'Taş Kağıt Makas', battleship: 'Amiral Battı' };

export function systemMessage(roomId, text) {
  return addDoc(collection(db, 'game_rooms', roomId, 'messages'), {
    uid: 'system', displayName: 'Sistem', text, createdAt: serverTimestamp(),
  }).catch(() => {});
}

/** gameState'i güncel veriden değiştirir. change() null dönerse hiçbir şey yazılmaz. */
export function changeGameState(roomId, change) {
  const roomRef = doc(db, 'game_rooms', roomId);
  return runTransaction(db, async tx => {
    const snap = await tx.get(roomRef);
    if (!snap.exists() || !snap.data().isActive) return null;
    const next = change(snap.data().gameState, snap.data());
    if (!next) return null;
    tx.update(roomRef, { gameState: next, lastActivity: serverTimestamp() });
    return next;
  });
}

/**
 * Masadaki bahsi dağıtır. Oyun bittiyse sonucu gameState.winner belirler;
 * bitmeden biri ayrıldıysa (quitterRole) diğeri kazanır.
 * Bahisler raunt başında kesildiği için: kazanan bet*2, beraberlikte herkes bet alır.
 */
export async function settleGameBet(roomId, quitterRole = null, { close = false } = {}) {
  const roomRef = doc(db, 'game_rooms', roomId);
  const result = await runTransaction(db, async tx => {
    const snap = await tx.get(roomRef);
    const room = snap.data();
    const bet = room?.currentBet || 0;
    // close: araya katılım / yeni raunt giremesin diye oda aynı işlemde kapanır
    const shut = () => { if (close && room) tx.update(roomRef, { isActive: false }); return null; };
    if (bet <= 0 || !room.ownerId || !room.participantId) return shut();

    const finished = room.gameState?.winner || null;
    const winner = finished || (quitterRole === 'X' ? 'O' : quitterRole === 'O' ? 'X' : null);
    if (!winner) return shut();

    const ownerRef = userRef(room.ownerId);
    const partRef = userRef(room.participantId);
    const ownerSnap = await tx.get(ownerRef);
    const partSnap = await tx.get(partRef);

    const ownerDelta = winner === 'draw' ? bet : winner === 'X' ? bet * 2 : 0;
    const partDelta = winner === 'draw' ? bet : winner === 'O' ? bet * 2 : 0;
    if (ownerDelta && ownerSnap.exists()) tx.update(ownerRef, { coins: (ownerSnap.data().coins ?? 0) + ownerDelta });
    if (partDelta && partSnap.exists()) tx.update(partRef, { coins: (partSnap.data().coins ?? 0) + partDelta });
    tx.update(roomRef, close ? { currentBet: 0, isActive: false } : { currentBet: 0 });

    return { room, bet, winner, quit: !finished, ownerDelta, partDelta };
  });
  if (!result) return;

  const { room, bet, winner, quit, ownerDelta, partDelta } = result;
  const ownerName = room.ownerName || 'X';
  const partName = room.participantName || 'O';

  let text, ownerMsg, partMsg;
  if (winner === 'draw') {
    text = 'Berabere! Bahisler iade edildi 🤝';
    ownerMsg = partMsg = 'Berabere — bahis iade edildi';
  } else {
    const ownerWins = winner === 'X';
    const winName = ownerWins ? ownerName : partName;
    text = quit ? `${winName} kazandı (rakip çıktı) — 🪙 +${bet}` : `${winName} kazandı — 🪙 +${bet}`;
    const winMsg = quit ? `${ownerWins ? partName : ownerName} oyundan çıktı — kazandın! 🎉` : `Kazandın! +🪙${bet} 🎉`;
    const loseMsg = quit ? 'Oyundan çıktın — bahis kaybedildi' : `${winName} kazandı — 🪙${bet} kaybedildi`;
    ownerMsg = ownerWins ? winMsg : loseMsg;
    partMsg = ownerWins ? loseMsg : winMsg;
  }
  systemMessage(roomId, `🪙 ${text}`);

  const notify = (userId, message, delta, won) => addDoc(collection(db, 'notifications'), {
    type: 'bet_result', read: false, createdAt: serverTimestamp(), userId,
    data: { message, bet, delta: delta - bet, won, gameName: GAME_LABEL[room.gameType] || 'Oyun', roomName: room.roomName || '' },
  }).catch(() => {});
  notify(room.ownerId, ownerMsg, ownerDelta, winner === 'draw' ? null : winner === 'X');
  notify(room.participantId, partMsg, partDelta, winner === 'draw' ? null : winner === 'O');
}
