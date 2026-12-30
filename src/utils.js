import { wwFetch } from './wwApi';

const CDN2_BASE = 'https://cdn2.wolvesville.com';
const CDN_BASE  = 'https://cdn.wolvesville.com';
// ── URL helpers ───────────────────────────────────────────────

export const slugFromImageUrl = (imageUrl) => {
  if (!imageUrl) return null;
  return imageUrl.split('/').pop().replace(/\.store\.png$/, '');
};

export const getRenderUrl    = (slug) => slug ? `${CDN2_BASE}/avatarItems/${slug}.avatar-large@3x.png` : null;
export const getThumbnailUrl = (slug) => slug ? `${CDN_BASE}/avatarItems/${slug}.store.png`            : null;

// part: 'body' | 'head' | 'mouth'
// bpSlug: 'skin-2', 'musical', 'moonlight-1' vb.
export const getSkinUrl = (part, bpSlug) =>
  bpSlug ? `${CDN2_BASE}/bodyPaints/${part}-${bpSlug}.avatar-large@3x.png` : null;

export const normalize3x = (n) => n * (2 / 3);

// ── Map builders ──────────────────────────────────────────────

export const buildSlugMap = (apiItems) => {
  const map = {};
  for (const item of apiItems) {
    const slug = slugFromImageUrl(item.imageUrl);
    if (item.id && slug) map[item.id] = slug;
  }
  return map;
};

export const buildBodyPaintSlugMap = (bpItems) => {
  const map = {};
  for (const item of bpItems) {
    const slug = slugFromImageUrl(item.imageUrl);
    if (item.id && slug) map[item.id] = slug;
  }
  return map;
};

export const buildBodyPaintIdMap = (bpItems) => {
  const map = {};
  for (const item of bpItems) {
    const slug = slugFromImageUrl(item.imageUrl);
    if (item.id && slug) map[slug] = item.id;
  }
  return map;
};

export const groupItemsByType = (apiItems) => {
  const groups = {};
  for (const item of apiItems) {
    const t = item.type || 'UNKNOWN';
    if (!groups[t]) groups[t] = [];
    groups[t].push(item);
  }
  return groups;
};

// ── WW Avatar Kodu ────────────────────────────────────────────

/**
 * Doğrulanmış API field mapping (test_skincode.py sonuçlarından):
 * GET /avatars/{CODE} →
 * {
 *   items: {
 *     shirtId:      → avatarClothesBodyId
 *     eyesId:       → avatarEyesId
 *     hairId:       → avatarHairId
 *     hatId:        → avatarHatId          (varsa)
 *     glassesId:    → avatarGlassesId      (varsa)
 *     frontId:      → avatarFrontId        (varsa)
 *     backId:       → avatarBackId         (varsa)
 *     maskId:       → avatarMaskId         (varsa)
 *     mouthId:      → avatarMouthId        (varsa)
 *     gravestoneId: → gravestoneId         (varsa)
 *     badgeId:      → badgeId              (varsa)
 *     bodyPaintId:  → bpSlugMap lookup → bodyPaintSlug + skinColor
 *   }
 * }
 *
 * NOT: UC3SN7 testinde sadece shirtId, eyesId, hairId, gravestoneId, bodyPaintId döndü.
 * Olmayan fieldlar undefined olur → null'a normalize ediyoruz.
 */
export async function resolveAvatarCode(code, bodyPaintSlugMap = {}) {
  const trimmed = code.trim().toUpperCase();
  const r = await wwFetch(`/avatars/${encodeURIComponent(trimmed)}`);

  if (r.status === 404) throw new Error(`"${trimmed}" kodu bulunamadı`);
  if (r.status === 429) throw new Error('API rate limit — biraz bekleyin');
  if (!r.ok)            throw new Error(`API hatası (${r.status})`);

  const data  = await r.json();
  const items = data.items || {};

  // bodyPaintId → slug → skinColor
  const bpId    = items.bodyPaintId ?? null;
  const bpSlug  = (bpId && bodyPaintSlugMap[bpId]) ? bodyPaintSlugMap[bpId] : 'skin-2';
  const skinNum = /^skin-(\d+)$/.test(bpSlug)
    ? parseInt(bpSlug.replace('skin-', ''), 10)
    : 2;

  return {
    // Meta
    _wwCode:             trimmed,
    // Skin
    skinColor:           skinNum,
    bodyPaintSlug:       bpSlug,
    // Items — hepsi null olabilir
    avatarClothesBodyId: items.shirtId      ?? null,
    avatarEyesId:        items.eyesId       ?? null,
    avatarHairId:        items.hairId       ?? null,
    avatarHatId:         items.hatId        ?? null,
    avatarGlassesId:     items.glassesId    ?? null,
    avatarFrontId:       items.frontId      ?? null,
    avatarBackId:        items.backId       ?? null,
    avatarMaskId:        items.maskId       ?? null,
    avatarMouthId:       items.mouthId      ?? null,
    gravestoneId:        items.gravestoneId ?? null,
    badgeId:             items.badgeId      ?? null,
  };
}

// ── Lokal Paylaşım Kodu ───────────────────────────────────────
// WW'nin kendi kodu client'tan üretilemiyor (kapalı API).
// Bizim sistemimiz: hash → Base62 → localStorage'a tam veri kaydı.
// Lokal kod 6 haneli. WW kodu da 6 haneli.
// Import sırasında: önce localStorage bak, sonra WW API dene.

const BASE62   = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const CODE_KEY = 'ww_avatar_codes';

function toBase62(num, len = 6) {
  let s = '';
  for (let i = 0; i < len; i++) { s = BASE62[num % 62] + s; num = Math.floor(num / 62); }
  return s;
}

function fnv32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h;
}

function getSaved() {
  try { return JSON.parse(localStorage.getItem(CODE_KEY) || '{}'); } catch { return {}; }
}
function putSaved(obj) { localStorage.setItem(CODE_KEY, JSON.stringify(obj)); }

/**
 * POST /avatars/sharedAvatar → gerçek WW kodu (6 haneli)
 * API deterministik: aynı items → her seferinde aynı kod
 */
export async function generateShareCode(equipped, bpSlugToIdMap = {}) {
  const { _wwCode, skinColor, bodyPaintSlug, ...rest } = equipped;
  
  const payload = {};
  if (rest.avatarClothesBodyId) payload.shirtId      = rest.avatarClothesBodyId;
  if (rest.avatarEyesId)        payload.eyesId       = rest.avatarEyesId;
  if (rest.avatarHairId)        payload.hairId       = rest.avatarHairId;
  if (rest.avatarHatId)         payload.hatId        = rest.avatarHatId;
  if (rest.avatarGlassesId)     payload.glassesId    = rest.avatarGlassesId;
  if (rest.avatarFrontId)       payload.frontId      = rest.avatarFrontId;
  if (rest.avatarBackId)        payload.backId       = rest.avatarBackId;
  if (rest.avatarMaskId)        payload.maskId       = rest.avatarMaskId;
  if (rest.avatarMouthId)       payload.mouthId      = rest.avatarMouthId;
  if (rest.gravestoneId)        payload.gravestoneId = rest.gravestoneId;
  if (rest.badgeId)             payload.badgeId      = rest.badgeId;

  if (bodyPaintSlug) {
    const bpId = bpSlugToIdMap[bodyPaintSlug];
    if (bpId) payload.bodyPaintId = bpId;
  }

  // API zorunluluğu: shirt VEYA bodyPaint gerekli (test ile doğrulandı)
  if (!payload.shirtId && !payload.bodyPaintId) {
    throw new Error('Kod üretmek için kıyafet veya deri tonu seçili olmalı');
  }

  // Flat payload — items wrapper YOK (test ile doğrulandı)
  const r = await wwFetch('/avatars/sharedAvatar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!r.ok) {
    let detail = '';
    try { const j = await r.json(); detail = j.message || ''; } catch {}
    throw new Error(`Kod üretilemedi: ${detail || r.status}`);
  }
  const data = await r.json();
  return data.id;
}

export function decodeLocalCode(code) {
  return getSaved()[code.toUpperCase()]?.equipped ?? null;
}

export function listSavedCodes() {
  return Object.entries(getSaved())
    .map(([code, d]) => ({ code, ...d }))
    .sort((a, b) => b.createdAt - a.createdAt);
}

export function deleteSavedCode(code) {
  const saved = getSaved();
  delete saved[code.toUpperCase()];
  putSaved(saved);
}

// ── Sabitler ──────────────────────────────────────────────────

// Varsayılan WW avatar kodu — Sıfırla butonunda bu kod yüklenir
export const DEFAULT_WW_CODE = 'SWLCET';

export const SKIN_COLORS    = [1, 2, 3, 4, 5, 6, 7, 8];
export const SKIN_COLOR_HEX = {
  1: '#FDDBB4', 2: '#F5C28A', 3: '#E8A96A', 4: '#C8834A',
  5: '#A0612E', 6: '#7A4420', 7: '#5C2F10', 8: '#3B1A06',
};

export const DEFAULT_EQUIPPED = {
  skinColor:           2,
  bodyPaintSlug:       'skin-2',
  avatarClothesBodyId: 'upd',
  avatarEyesId:        'tHC',
  avatarHairId:        null,
  avatarHatId:         null,
  avatarGlassesId:     null,
  avatarFrontId:       null,
  avatarBackId:        null,
  avatarMaskId:        null,
  avatarMouthId:       null,
  gravestoneId:        'yn6',
  badgeId:             null,
};

// ── Başlangıç görünümü: rastgele common kıyafet, saç, göz ────
let STARTER_ITEMS = [];
export const setStarterPools = (items) => {
  STARTER_ITEMS = (items || []).filter((x) => x.rarity === 'COMMON' && ['SHIRT', 'HAIR', 'EYES'].includes(x.type));
};
export function randomStarter() {
  const gender = Math.random() < 0.5 ? 'MALE' : 'FEMALE';
  const pick = (type) => {
    const all = STARTER_ITEMS.filter((x) => x.type === type);
    const same = all.filter((x) => !x.gender || x.gender === gender);
    const pool = same.length ? same : all;
    return pool.length ? pool[Math.floor(Math.random() * pool.length)].id : null;
  };
  return {
    ...DEFAULT_EQUIPPED,
    avatarClothesBodyId: pick('SHIRT') || DEFAULT_EQUIPPED.avatarClothesBodyId,
    avatarEyesId: pick('EYES') || DEFAULT_EQUIPPED.avatarEyesId,
    avatarHairId: pick('HAIR'),
    avatarLegsId: null,
  };
}

// SLOTS — sıralı slot tanımları
// graveSlot ayrı tutuldu: mezar seçilince önizleme modu değişiyor
export const SLOTS = [
  { key: 'avatarBackId',        type: 'BACK',    emoji: '🌄', label: 'Arka'    },
  { key: 'avatarClothesBodyId', type: 'SHIRT',   emoji: '👕', label: 'Kıyafet' },
  { key: 'avatarHairId',        type: 'HAIR',    emoji: '💇', label: 'Saç'     },
  { key: 'avatarEyesId',        type: 'EYES',    emoji: '👁',  label: 'Gözler'  },
  { key: 'avatarMouthId',       type: 'MOUTH',   emoji: '👄', label: 'Ağız'    },
  { key: 'avatarGlassesId',     type: 'GLASSES', emoji: '🕶', label: 'Gözlük' },
  { key: 'avatarMaskId',        type: 'MASK',    emoji: '🎭', label: 'Maske'   },
  { key: 'avatarHatId',         type: 'HAT',     emoji: '🧢', label: 'Şapka'   },
  { key: 'avatarFrontId',       type: 'FRONT',   emoji: '✨', label: 'Ön'      },
];

// Mezar ayrı — seçince graveOnly modu
export const GRAVE_SLOT = { key: 'gravestoneId', type: 'GRAVESTONE', emoji: '🪦', label: 'Mezar' };

export const BADGE_SLOT = { key: 'badgeId', type: 'BADGE', emoji: '🎖', label: 'Rozet' };
export const LEGS_SLOT  = { key: 'avatarLegsId', type: 'LEGS', emoji: '🦵', label: 'Bacak' };
export const ALL_SLOTS  = [...SLOTS, BADGE_SLOT, LEGS_SLOT, GRAVE_SLOT];

// ── Setler ────────────────────────────────────────────────────
export const FREE_SET_SLOTS = 5;
export const MAX_SET_SLOTS  = 100;
const SET_KEYS = [...SLOTS.map((s) => s.key), LEGS_SLOT.key];
const KEEP_IF_MISSING = ['avatarClothesBodyId', 'avatarEyesId']; // boş bırakılamayan slotlar

/** Seti giydirir: deri ve rozet aynı kalır, mezar yalnızca sette varsa değişir. */
export function applySet(equipped, items) {
  const next = { ...equipped };
  for (const k of SET_KEYS) {
    if (items[k]) next[k] = items[k];
    else if (!KEEP_IF_MISSING.includes(k)) next[k] = null;
  }
  if (items.gravestoneId) next.gravestoneId = items.gravestoneId;
  return next;
}

/** Üzerdeki itemlerden set üretir */
export const takeSet = (equipped) =>
  Object.fromEntries([...SET_KEYS, 'gravestoneId'].filter((k) => equipped[k]).map((k) => [k, equipped[k]]));

export const RARITY_COLOR = {
  COMMON:    '#64748b',
  RARE:      '#3b82f6',
  EPIC:      '#a855f7',
  LEGENDARY: '#f59e0b',
};