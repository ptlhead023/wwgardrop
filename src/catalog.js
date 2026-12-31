import { Bytes, doc, getDoc, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import { db } from './firebase';
import { compactCatalog, expandCatalog, compactSets } from './catalogData';

const pipe = (blob, transform) => new Response(blob.stream().pipeThrough(transform));

export async function publishCatalog(file) {
  const j = JSON.parse(await file.text());
  const compact = compactCatalog(j);
  const bytes = new Uint8Array(await pipe(new Blob([JSON.stringify(compact)]), new CompressionStream('gzip')).arrayBuffer());
  if (bytes.length > 1000000) throw new Error('Sıkıştırılmış katalog 1 MB sınırını aşıyor');
  // "c3_" öneki: aynı dosya yeniden yüklense de eski biçimdeki cache yenilensin
  const version = `c3_${j.hash}_${j.lastUpdateTime}`;
  const batch = writeBatch(db);
  batch.set(doc(db, 'catalog', 'current'), { data: Bytes.fromUint8Array(bytes), version, updatedAt: serverTimestamp() });
  batch.set(doc(db, 'admin', 'config'), { itemsVersion: version }, { merge: true });
  await batch.commit();
  return { version, count: compact.a.length, size: bytes.length };
}

export async function fetchCatalog() {
  const snap = await getDoc(doc(db, 'catalog', 'current'));
  if (!snap.exists()) return null;
  const c = await pipe(new Blob([snap.data().data.toUint8Array()]), new DecompressionStream('gzip')).json();
  return expandCatalog(c);
}

/** Oyun setleri (itemSetsSortedForMe yanıtı). Kişisel alanlar atılır. */
export async function publishSets(file) {
  const sets = compactSets(JSON.parse(await file.text()));
  await setDoc(doc(db, 'catalog', 'sets'), { sets, updatedAt: serverTimestamp() });
  return sets.length;
}

export async function fetchSets() {
  const snap = await getDoc(doc(db, 'catalog', 'sets'));
  return snap.exists() ? snap.data().sets || [] : [];
}

// Item renkleri (tools/renk_cikar.py çıktısı): { itemId: "12 karakter" }
export async function publishColors(file) {
  const map = JSON.parse(await file.text());
  const ok = Object.entries(map).filter(([, v]) => /^[0-9a-z]{12}$/.test(v));
  if (!ok.length) throw new Error('Geçersiz renk dosyası');
  const SIZE = 8000; // Firestore belge sınırı 1 MB
  const parts = Math.ceil(ok.length / SIZE);
  for (let i = 0; i < parts; i++) {
    await setDoc(doc(db, 'catalog', i ? `colors_${i}` : 'colors'), {
      data: JSON.stringify(Object.fromEntries(ok.slice(i * SIZE, (i + 1) * SIZE))), parts, updatedAt: serverTimestamp(),
    });
  }
  return ok.length;
}

export async function fetchColors() {
  const first = await getDoc(doc(db, 'catalog', 'colors'));
  if (!first.exists()) return {};
  const rest = await Promise.all(Array.from({ length: (first.data().parts || 1) - 1 }, (_, i) => getDoc(doc(db, 'catalog', `colors_${i + 1}`))));
  return Object.assign({}, ...[first, ...rest].map((d) => JSON.parse(d.data()?.data || '{}')));
}
