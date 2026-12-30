import { collection, doc, getDocs, query, serverTimestamp, updateDoc, where } from 'firebase/firestore';
import { db } from '../firebase';
import { changeGameState, settleGameBet } from './match';

const STALE_MS = 60 * 60 * 1000;

export async function sweepRooms(uid) {
  for (const name of ['rooms', 'game_rooms']) {
    const snap = await getDocs(query(collection(db, name), where('isActive', '==', true)));
    for (const d of snap.docs) {
      const room = d.data();
      const last = (room.lastActivity || room.createdAt)?.toMillis?.();
      try {
        if (last && Date.now() - last > STALE_MS) {
          if (name === 'game_rooms') {
            await changeGameState(d.id, (gs) => (gs && !gs.winner ? { ...gs, winner: 'draw' } : null));
            await settleGameBet(d.id, null, { close: true });
          }
          await updateDoc(doc(db, name, d.id), { isActive: false });
        } else if (room.ownerId === uid || room.participantId === uid) {
          await updateDoc(doc(db, name, d.id), { lastActivity: serverTimestamp() });
        }
      } catch (e) {
        console.warn(e);
      }
    }
  }
}
