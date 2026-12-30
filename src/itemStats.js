// İsimsiz item istatistikleri. Her kullanıcı kendi itemStats/{uid} kaydını günceller;
// ekranda yalnızca toplam sayılar gösterilir.
import { useEffect, useState } from 'react';
import { collection, doc, getDocs, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import { collectStats, countStats } from './statsData';

const TTL = 5 * 60 * 1000;
let cache = null; // { at, promise }

export function useItemStatsSync(userDoc) {
  const uid = userDoc?.id;
  const signature = uid ? JSON.stringify(collectStats(userDoc)) : null;
  useEffect(() => {
    if (!uid || !signature) return;
    const key = `ww_stats_${uid}`;
    try { if (localStorage.getItem(key) === signature) return; } catch { /* yoksay */ }
    const t = setTimeout(async () => {
      try {
        await setDoc(doc(db, 'itemStats', uid), { ...JSON.parse(signature), updatedAt: serverTimestamp() });
        localStorage.setItem(key, signature);
        cache = null;
      } catch { /* yetki yoksa istatistik tutulmaz */ }
    }, 4000);
    return () => clearTimeout(t);
  }, [uid, signature]);
}

/** null: yükleniyor, { error: true }: alınamadı, aksi halde { fav: Map, worn: Map } (kendin hariç) */
export function useItemStats(myUid) {
  const [stats, setStats] = useState(null);
  useEffect(() => {
    let alive = true;
    if (!cache || Date.now() - cache.at > TTL) {
      cache = { at: Date.now(), promise: getDocs(collection(db, 'itemStats')) };
    }
    cache.promise
      .then((snap) => alive && setStats(countStats(snap.docs.map((d) => ({ id: d.id, ...d.data() })), myUid)))
      .catch(() => { cache = null; if (alive) setStats({ error: true }); });
    return () => { alive = false; };
  }, [myUid]);
  return stats;
}
