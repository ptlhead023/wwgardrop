// İtem renkleri: görselden 12 renk oranı çıkarır, saklar (tools/renk_cikar.py ile aynı kurallar)
import { getThumbnailUrl } from './utils';
import { slugOf } from './itemFilters';
import { fetchColors } from './catalog';
import { arrayUnion, collection, doc, getDocs, setDoc } from 'firebase/firestore';
import { db } from './firebase';

export const COLORS = [
  ['Kırmızı', '#ef4444'], ['Turuncu', '#f97316'], ['Sarı', '#facc15'], ['Yeşil', '#22c55e'],
  ['Turkuaz', '#14b8a6'], ['Mavi', '#3b82f6'], ['Mor', '#8b5cf6'], ['Pembe', '#ec4899'],
  ['Kahve', '#8b5a2b'], ['Siyah', '#111111'], ['Beyaz', '#f8fafc'], ['Gri', '#94a3b8'],
];
const KEY = 'ww_colors_v1';

export function classify(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const v = max / 255, s = max ? d / max : 0;
  if (v < 0.22) return 9;
  if (s < 0.16) return v > 0.8 ? 10 : 11;
  let h = max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  if (h >= 10 && h < 45 && v < 0.65) return 8;
  if (h < 12 || h >= 345) return 0;
  if (h < 40) return 1;
  if (h < 68) return 2;
  if (h < 160) return 3;
  if (h < 195) return 4;
  if (h < 250) return 5;
  if (h < 290) return 6;
  return 7;
}

let cache = null;
const load = () => {
  if (cache) return cache;
  try { cache = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { cache = {}; }
  return cache;
};
// Ortak hafıza: colorIndex/{renk} → { v: ["itemId:renkKodu"] }
const onServer = new Set();
const pending = new Map();
let server = null, timer = null, shareError = false;
export const sharingBroken = () => shareError;

export function loadServerColors() {
  server ||= (async () => {
    const map = load();
    const file = {};
    // public/renkler.json (varsa) ve Admin'den yüklenen renkler
    await Promise.all([
      fetch(`${import.meta.env.BASE_URL}renkler.json`).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
      fetchColors().catch(() => ({})),
    ]).then((list) => Object.assign(file, ...list));
    Object.assign(map, file);
    try {
      (await getDocs(collection(db, 'colorIndex'))).forEach((s) => (s.data().v || []).forEach((e) => {
        const at = e.lastIndexOf(':');
        map[e.slice(0, at)] = e.slice(at + 1);
        onServer.add(e.slice(0, at));
      }));
      // bu tarayıcıda daha önce öğrenilip paylaşılmamış olanlar
      for (const [id, code] of Object.entries(map)) if (!onServer.has(id) && !(id in file)) pending.set(id, code);
      scheduleFlush();
    } catch { shareError = true; }
  })();
  return server;
}

function scheduleFlush() {
  if (!timer && pending.size) timer = setTimeout(flush, 4000);
}

async function flush() {
  timer = null;
  const batch = [...pending].slice(0, 300);
  const byColor = {};
  for (const [id, code] of batch) {
    const n = [...code].map((ch) => parseInt(ch, 36));
    const top = Math.max(...n);
    n.forEach((v, i) => { if (v >= 5 || v === top) (byColor[i] ||= []).push(`${id}:${code}`); });
  }
  try {
    await Promise.all(Object.entries(byColor).map(([i, list]) => setDoc(doc(db, 'colorIndex', i), { v: arrayUnion(...list) }, { merge: true })));
    batch.forEach(([id]) => { pending.delete(id); onServer.add(id); });
    shareError = false;
    scheduleFlush();
  } catch { shareError = true; }
}

export const isIdle = () => !active && !queue.length;
export const dominant = (id) => {
  const code = load()[id];
  if (!code) return null;
  // siyah çizgiler her görselde var: renkli tonlar öncelikli
  const n = [...code].map((ch, i) => parseInt(ch, 36) * (i === 9 || i === 11 ? 0.4 : 1));
  return n.indexOf(Math.max(...n));
};

export const hasColor = (id) => id in load();
/** 0..1: parçanın seçili (ağırlıklı) renklere ne kadar uyduğu */
export function colorScore(id, weights) {
  const code = load()[id];
  if (!code) return 0;
  let sum = 0;
  for (const [i, w] of Object.entries(weights)) sum += (parseInt(code[i], 36) / 35) * (w / 3);
  return Math.min(1, sum);
}

// Önce CORS'lu aracı servis (hızlı yol), olmazsa doğrudan
async function analyze(url) {
  return (await readPixels(proxied(url))) || readPixels(`${url}?cc=1`);
}
const proxied = (url) => `https://wsrv.nl/?url=${encodeURIComponent(url.replace(/^https?:\/\//, ''))}&w=40&h=40&output=png`;

function readPixels(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve(null), 4000);
    const done = (v) => { clearTimeout(timer); resolve(v); };
    img.onerror = () => done(null);
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 40;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, 40, 40);
        const px = ctx.getImageData(0, 0, 40, 40).data;
        const n = new Array(12).fill(0);
        let total = 0;
        for (let i = 0; i < px.length; i += 4) {
          if (px[i + 3] < 128) continue;
          n[classify(px[i], px[i + 1], px[i + 2])]++;
          total++;
        }
        done(total ? n.map((x) => Math.round((x / total) * 35).toString(36)).join('') : null);
      } catch { done(null); } // CORS izni yoksa okunamaz
    };
    img.src = src; // normal yüklemeyle aynı tarayıcı önbelleğini paylaşmasın
  });
}

const queue = [];
let active = 0, okCount = 0, failCount = 0;
const queued = new Set();
function pump() {
  while (active < 12 && queue.length) {
    const x = queue.shift();
    active++;
    analyze(getThumbnailUrl(slugOf(x))).then((code) => {
      if (code) { load()[x.id] = code; okCount++; pending.set(x.id, code); scheduleFlush(); } else failCount++;
      active--; queued.delete(x.id);
      if (!active || okCount % 25 === 0) { try { localStorage.setItem(KEY, JSON.stringify(load())); } catch { /* bellekte kalır */ } }
      pump();
    });
  }
}

/** Renkleri arka planda çıkarır; en fazla budget ms bekler. Hiç okunamıyorsa false. */
export async function ensureColors(items, budget = 1200) {
  const fresh = items.filter((x) => !(x.id in load()) && !queued.has(x.id));
  fresh.forEach((x) => queued.add(x.id));
  queue.unshift(...fresh); // en son istenen önce
  pump();
  const end = Date.now() + budget;
  while ((queue.length || active) && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
  return okCount > 0 || failCount < 12;
}
