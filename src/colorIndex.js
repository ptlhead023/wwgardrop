// İtem renkleri: görselden 12 renk oranı çıkarır, saklar (tools/renk_cikar.py ile aynı kurallar)
import { getThumbnailUrl } from './utils';
import { slugOf } from './itemFilters';
import { fetchColors } from './catalog';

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
let server = null;
export function loadServerColors() {
  server ||= fetchColors().then((map) => Object.assign(load(), map)).catch(() => {});
  return server;
}

export const hasColor = (id) => id in load();
/** 0..1: parçanın seçili (ağırlıklı) renklere ne kadar uyduğu */
export function colorScore(id, weights) {
  const code = load()[id];
  if (!code) return 0;
  let sum = 0;
  for (const [i, w] of Object.entries(weights)) sum += (parseInt(code[i], 36) / 35) * (w / 3);
  return Math.min(1, sum);
}

let viaProxy = false;
const proxied = (url) => `https://wsrv.nl/?url=${encodeURIComponent(url.replace(/^https?:\/\//, ''))}&w=40&h=40&output=png`;
async function analyze(url) {
  if (!viaProxy) {
    const direct = await readPixels(`${url}?cc=1`);
    if (direct) return direct;
  }
  const code = await readPixels(proxied(url));
  if (code) viaProxy = true;
  return code;
}

function readPixels(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve(null), 8000);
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

/** Eksik renkleri çıkarır. Hiçbiri okunamadıysa false döner. */
export async function ensureColors(items) {
  const map = load();
  const todo = items.filter((x) => !(x.id in map));
  if (!todo.length) return true;
  let ok = 0, i = 0;
  const worker = async () => {
    while (i < todo.length) {
      if (i >= 16 && !ok) return; // hiç okunamıyorsa boşuna deneme
      const x = todo[i++];
      const code = await analyze(getThumbnailUrl(slugOf(x)));
      if (code) { map[x.id] = code; ok++; }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  try { localStorage.setItem(KEY, JSON.stringify(map)); } catch { /* yer yoksa bellekte kalır */ }
  return ok > 0;
}
