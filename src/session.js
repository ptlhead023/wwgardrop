/**
 * Hesap ve oturum mantığı.
 *
 * Her hesap users/{id} dokümanıdır. Aynı dokümana birden fazla yoldan girilebilir:
 *   - Google : id == Google uid  VEYA  doc.googleUid == Google uid (sonradan bağlanan)
 *   - WW     : doc.ww.nick + doc.ww.pin
 *   - Misafir: cihazda saklanan guest_xxx id'si
 */
import { initializeApp, getApps, deleteApp } from 'firebase/app';
import { getAuth, signInWithPopup, signOut, inMemoryPersistence, setPersistence } from 'firebase/auth';
import {
  doc, getDoc, setDoc, updateDoc, serverTimestamp, collection, query, where, getDocs,
  limit, arrayUnion, increment, deleteField,
} from 'firebase/firestore';
import { db, provider, firebaseConfig } from './firebase';

const SESSION_KEY  = 'ww_session';
const GUEST_ID_KEY = 'ww_guest_id';
export const LAST_NAME_KEY = 'ww_last_name';
export const GUEST_REGION = 2;

const read  = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* depolama kapalı */ } };
const drop  = (k) => { try { localStorage.removeItem(k); } catch { /* depolama kapalı */ } };

export function getSession() {
  try { return JSON.parse(read(SESSION_KEY) || 'null'); } catch { return null; }
}
export function saveSession(id, method) { write(SESSION_KEY, JSON.stringify({ id, method })); }
export function clearSession() { drop(SESSION_KEY); }
export function forgetGuest() { drop(GUEST_ID_KEY); }
export function rememberName(name) { if (name) write(LAST_NAME_KEY, name); }
export function getLastName() { return read(LAST_NAME_KEY); }

// ── Cihaz / IP ────────────────────────────────────────────────
async function fetchIP(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(3000), cache: 'no-store' });
    return (await r.json()).ip || null;
  } catch { return null; }
}

function detectDevice() {
  const ua = navigator.userAgent || '';
  const os =
    /Android ([\d.]+)/.test(ua) ? `Android ${ua.match(/Android ([\d.]+)/)[1]}` :
    /iPhone|iPad|iPod/.test(ua) ? 'iOS' :
    /Windows/.test(ua) ? 'Windows' :
    /Mac OS X/.test(ua) ? (navigator.maxTouchPoints > 1 ? 'iPadOS' : 'macOS') :
    /Linux/.test(ua) ? 'Linux' : 'Bilinmiyor';
  const browser =
    /Edg\//.test(ua) ? 'Edge' :
    /OPR\//.test(ua) ? 'Opera' :
    /SamsungBrowser/.test(ua) ? 'Samsung Internet' :
    /Firefox|FxiOS/.test(ua) ? 'Firefox' :
    /Chrome|CriOS/.test(ua) ? 'Chrome' :
    /Safari/.test(ua) ? 'Safari' : 'Bilinmiyor';
  const type =
    /iPad|Tablet/.test(ua) || os === 'iPadOS' || (/Android/.test(ua) && !/Mobile/.test(ua)) ? 'Tablet' :
    /Mobi|iPhone|Android/.test(ua) ? 'Telefon' : 'Bilgisayar';
  // Android Chrome'da model UA içinde "Android 14; SM-S918B)" biçiminde olabilir ("K" = gizlenmiş)
  const model = ua.match(/Android [\d.]+; ([^;)]+?)(?: Build|\))/)?.[1];
  return {
    type, os, browser,
    model: model && model !== 'K' ? model : null,
    screen: `${window.screen.width}x${window.screen.height} @${window.devicePixelRatio || 1}x`,
    language: navigator.language || null,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
    userAgent: ua,
  };
}

export async function getClientInfo() {
  const [ipv4, any] = await Promise.all([
    fetchIP('https://api.ipify.org?format=json'),
    fetchIP('https://api64.ipify.org?format=json'),
  ]);
  return { ipv4, ipv6: any?.includes(':') ? any : null, device: detectDevice() };
}

/** Her uygulama açılışında son giriş + cihaz/IP kaydı */
export async function touchLogin(id) {
  const { ipv4, ipv6, device } = await getClientInfo();
  const ips = [ipv4, ipv6].filter(Boolean);
  await setDoc(doc(db, 'users', id), { lastLoginAt: serverTimestamp() }, { merge: true });
  // IP ve cihaz bilgisi yalnız adminlerin okuyabildiği yerde
  await setDoc(doc(db, 'userPrivate', id), {
    device,
    ...(ipv4 && { ipv4 }),
    ...(ipv6 && { ipv6 }),
    ...(ips.length && { ipHistory: arrayUnion(...ips) }),
  }, { merge: true });
}

// ── Yeni hesap şablonu ────────────────────────────────────────
export function newUserData(extra) {
  return {
    displayName: null, coins: 1000, friendSlots: 3, friends: [],
    isAnonymous: false, isBanned: false, isAdmin: false, fingerprint: null,
    ipv4: null, ipv6: null,
    createdAt: serverTimestamp(), lastLoginAt: serverTimestamp(),
    ww: null, wardrobes: [], wardrobeSlots: 2, wardrobeHidden: false,
    favorites: {}, favoriteSlots: 5,
    equippedItems: {
      bodyPaintSlug: 'skin-2', skinColor: 2,
      avatarClothesBodyId: null, avatarEyesId: null, avatarHairId: null,
      avatarHatId: null, avatarGlassesId: null, avatarFrontId: null,
      avatarBackId: null, avatarMaskId: null, avatarMouthId: null,
      gravestoneId: null, badgeId: null,
    },
    ...extra,
  };
}

// ── Google ────────────────────────────────────────────────────
async function findByGoogleUid(uid) {
  const snap = await getDocs(query(collection(db, 'users'), where('googleUid', '==', uid), limit(1)));
  return snap.empty ? null : snap.docs[0].id;
}

/** Google kullanıcısının hangi hesaba ait olduğunu bulur, yoksa oluşturur. */
export async function openGoogleSession(fbUser, cfg) {
  const linkedId = await findByGoogleUid(fbUser.uid);
  if (linkedId) return linkedId;

  const ref = doc(db, 'users', fbUser.uid);
  if (!(await getDoc(ref)).exists()) {
    if (cfg?.registrationEnabled === false) throw new Error('Yeni kayıtlar şu an kapalı.');
    await setDoc(ref, newUserData({ authType: 'google', googleEmail: fbUser.email || null }));
  }
  return fbUser.uid;
}

/**
 * Mevcut hesaba Google bağlar. Aktif oturumu bozmamak için ayrı bir
 * Firebase örneğinde popup açar.
 */
export async function linkGoogle(userId) {
  const app = getApps().find(a => a.name === 'link') || initializeApp(firebaseConfig, 'link');
  const linkAuth = getAuth(app);
  try {
    // Popup'ın tıklama anında açılması için persistence'ı beklemiyoruz
    setPersistence(linkAuth, inMemoryPersistence).catch(() => {});
    const { user: g } = await signInWithPopup(linkAuth, provider);

    const otherLinked = await findByGoogleUid(g.uid);
    if (otherLinked && otherLinked !== userId) throw new Error('Bu Google hesabı başka bir profile bağlı.');
    if (g.uid !== userId && (await getDoc(doc(db, 'users', g.uid))).exists()) {
      throw new Error('Bu Google hesabının zaten ayrı bir profili var. O profile Google ile girip WW hesabını oradan bağlayabilirsin.');
    }

    const snap = await getDoc(doc(db, 'users', userId));
    const wasGuest = snap.data()?.authType === 'guest';
    await updateDoc(doc(db, 'users', userId), {
      googleUid: g.uid,
      googleEmail: g.email || null,
      ...(wasGuest && { authType: 'google', convertedFromGuest: true }),
    });
    await signOut(linkAuth);
  } finally {
    deleteApp(app).catch(() => {});
  }
}

export async function unlinkGoogle(userId) {
  await updateDoc(doc(db, 'users', userId), { googleUid: deleteField(), googleEmail: null });
}

// ── Misafir ───────────────────────────────────────────────────
function randomId() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

/** Sadece isimle giriş. Aynı cihaz aynı misafir kaydını kullanır. */
export async function loginAsGuest(name, cfg) {
  let id = read(GUEST_ID_KEY);
  let existing = null;
  if (id) {
    const snap = await getDoc(doc(db, 'users', id));
    // Sonradan Google/WW bağlanmış kayıt artık misafir değildir
    if (snap.exists() && snap.data().authType === 'guest') existing = snap.data();
    else id = null;
  }

  if (!existing) {
    if (cfg?.registrationEnabled === false) throw new Error('Yeni kayıtlar şu an kapalı.');
    id = `guest_${randomId()}`;
    await setDoc(doc(db, 'users', id), newUserData({
      displayName: name, authType: 'guest', regions: [GUEST_REGION],
      guestNames: [name], guestLoginCount: 1,
    }));
    write(GUEST_ID_KEY, id);
  } else {
    await updateDoc(doc(db, 'users', id), {
      displayName: name,
      guestNames: arrayUnion(name),
      guestLoginCount: increment(1),
    });
  }

  saveSession(id, 'guest');
  rememberName(name);
  return id;
}
