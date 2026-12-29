/** Cihaz saatleri farklı olabilir: satranç saati sunucu saatine göre hesaplanır. */
import { doc, setDoc, getDocFromServer, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';

let offset = 0;
export const serverNow = () => Date.now() + offset;

export async function syncServerTime(roomId, uid) {
  try {
    const ref = doc(db, 'game_rooms', roomId, 'presence', uid);
    const t0 = Date.now();
    await setDoc(ref, { syncAt: serverTimestamp() }, { merge: true });
    const t1 = Date.now();
    const server = (await getDocFromServer(ref)).data()?.syncAt?.toMillis?.();
    if (server) offset = server - (t0 + t1) / 2;
  } catch { /* cihaz saati kullanılır */ }
}
