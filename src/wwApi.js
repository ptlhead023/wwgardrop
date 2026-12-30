/**
 * Wolvesville API ayarı — tek merkez.
 * Admin panelinden değiştirilen değerler admin/config dokümanında tutulur
 * (wwApiKey, wwApiBaseUrl). Anahtar koda yazılmaz.
 */
export const DEFAULT_WW_API_BASE = 'https://api.wolvesville.com';
let current = { key: '', base: DEFAULT_WW_API_BASE };

/** Admin panelinden anahtar girilmiş mi? */
export const hasWwKey = () => !!current.key;
export const NO_KEY_MESSAGE = 'Bu özellik şu an kapalı: WW API anahtarı tanımlı değil.';

/** "Bot xxx" şeklinde yapıştırılan anahtarı temizler */
export const cleanApiKey = (k) => (k || '').trim().replace(/^Bot\s+/i, '');
export const cleanBaseUrl = (u) => (u || '').trim().replace(/\/+$/, '');

/** App.jsx, admin/config her değiştiğinde çağırır */
export function setWwApiConfig(cfg) {
  current = {
    key:  cleanApiKey(cfg?.wwApiKey),
    base: cleanBaseUrl(cfg?.wwApiBaseUrl) || DEFAULT_WW_API_BASE,
  };
}

export function wwFetch(path, options = {}, override = null) {
  const { key, base } = override || current;
  if (!key) return Promise.reject(new Error(NO_KEY_MESSAGE));
  return fetch(`${base}${path}`, {
    ...options,
    headers: { Authorization: `Bot ${key}`, Accept: 'application/json', ...options.headers },
  });
}
