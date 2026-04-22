/**
 * ItemCache.js
 * IndexedDB tabanlı item cache sistemi.
 * Versiyon: admin/config.itemsVersion ile senkronize edilir.
 * DB adı: 'ww-items', version: 2
 */

const DB_NAME    = 'ww-items';
const DB_VERSION = 2;

const API_BASE = 'https://api.wolvesville.com';
const API_KEY  = 'SkwmB22hkrioXrfrr18FyDKS2fURYBKXhY0ZoacrPmKOyMaZdnm2a0WVmq2AKzO2';
const HEADERS  = { Authorization: `Bot ${API_KEY}`, Accept: 'application/json' };

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('avatarItems'))
        db.createObjectStore('avatarItems', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('bodyPaints'))
        db.createObjectStore('bodyPaints', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('backgrounds'))
        db.createObjectStore('backgrounds', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta'))
        db.createObjectStore('meta', { keyPath: 'key' });
    };
    req.onsuccess = (e) => resolve(e.target.result);
    req.onerror   = (e) => reject(e.target.error);
  });
}

async function idbGetAll(storeName) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx  = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = (e) => resolve(e.target.result);
    req.onerror   = (e) => reject(e.target.error);
  });
}

async function idbPutBulk(storeName, records) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx    = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    store.clear();
    for (const rec of records) store.put(rec);
    tx.oncomplete = resolve;
    tx.onerror    = (e) => reject(e.target.error);
  });
}

async function idbGetMeta(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction('meta', 'readonly').objectStore('meta').get(key);
    req.onsuccess = (e) => resolve(e.target.result?.value ?? null);
    req.onerror   = (e) => reject(e.target.error);
  });
}

async function idbSetMeta(key, value) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put({ key, value });
    tx.oncomplete = resolve;
    tx.onerror    = (e) => reject(e.target.error);
  });
}

async function fetchFromAPI(endpoint) {
  const r = await fetch(`${API_BASE}${endpoint}`, { headers: HEADERS });
  if (!r.ok) throw new Error(`API ${r.status}: ${endpoint}`);
  return r.json();
}

/**
 * Ana yükleme fonksiyonu.
 * remoteVersion: Firestore'dan gelen admin/config.itemsVersion string'i.
 * Eğer localVersion === remoteVersion ise IndexedDB'den yükler, API çağrısı yapmaz.
 * Farklıysa WW API'den çeker, IndexedDB'ye yazar, versiyonu günceller.
 */
export async function loadItems(onProgress = () => {}, remoteVersion = null) {
  try {
    const localVersion = await idbGetMeta('itemsVersion');

    const cacheValid = localVersion && (
      remoteVersion === null || localVersion === remoteVersion
    );

    if (cacheValid) {
      onProgress(50, 'Cache okunuyor…');
      const [avatarItems, bodyPaints, backgrounds] = await Promise.all([
        idbGetAll('avatarItems'),
        idbGetAll('bodyPaints'),
        idbGetAll('backgrounds'),
      ]);
      if (avatarItems.length > 0) {
        onProgress(100, 'Hazır');
        return { avatarItems, bodyPaints, backgrounds, fromCache: true };
      }
    }

    onProgress(10, 'Avatar itemleri indiriliyor…');
    const avatarItems = await fetchFromAPI('/items/avatarItems');

    onProgress(50, 'Body paint verileri indiriliyor…');
    const bodyPaints  = await fetchFromAPI('/items/bodyPaints');

    onProgress(70, 'Background verileri indiriliyor…');
    const backgrounds = await fetchFromAPI('/items/backgrounds');

    onProgress(85, 'Cache\'e kaydediliyor…');
    await Promise.all([
      idbPutBulk('avatarItems',  avatarItems),
      idbPutBulk('bodyPaints',   bodyPaints),
      idbPutBulk('backgrounds',  backgrounds),
      idbSetMeta('itemsVersion', remoteVersion ?? 'local'),
      idbSetMeta('itemCount',    avatarItems.length),
      idbSetMeta('bpCount',      bodyPaints.length),
      idbSetMeta('bgCount',      backgrounds.length),
    ]);

    onProgress(100, 'Hazır');
    return { avatarItems, bodyPaints, backgrounds, fromCache: false };

  } catch (err) {
    try {
      const [avatarItems, bodyPaints, backgrounds] = await Promise.all([
        idbGetAll('avatarItems'),
        idbGetAll('bodyPaints'),
        idbGetAll('backgrounds'),
      ]);
      if (avatarItems.length > 0) {
        onProgress(100, 'Eski cache kullanılıyor');
        return { avatarItems, bodyPaints, backgrounds, fromCache: true };
      }
    } catch {}
    throw err;
  }
}

/**
 * Cache'i zorla yenile (versiyonu sıfırlar, API'den çeker)
 */
export async function forceRefresh(onProgress = () => {}, remoteVersion = null) {
  await idbSetMeta('itemsVersion', null);
  return loadItems(onProgress, remoteVersion);
}

/**
 * Local cache versiyonunu döner
 */
export async function getLocalVersion() {
  try { return await idbGetMeta('itemsVersion'); }
  catch { return null; }
}

export async function getCacheMeta() {
  try {
    const [itemsVersion, itemCount, bpCount] = await Promise.all([
      idbGetMeta('itemsVersion'),
      idbGetMeta('itemCount'),
      idbGetMeta('bpCount'),
    ]);
    return { itemsVersion, itemCount, bpCount };
  } catch {
    return { itemsVersion: null, itemCount: 0, bpCount: 0 };
  }
}

export function paginateItems(items, offset, limit = 40) {
  return items.slice(offset, offset + limit);
}