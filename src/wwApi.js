/**
 * Wolvesville API ayarı — tek merkez.
 * Admin panelinden değiştirilen değerler admin/config dokümanında tutulur
 * (wwApiKey, wwApiBaseUrl). Boşsa aşağıdaki varsayılanlar kullanılır.
 */
export const DEFAULT_WW_API_BASE = 'https://api.wolvesville.com';
export const DEFAULT_WW_API_KEY =
  import.meta.env.VITE_WW_API_KEY || 'SkwmB22hkrioXrfrr18FyDKS2fURYBKXhY0ZoacrPmKOyMaZdnm2a0WVmq2AKzO2';

let current = { key: DEFAULT_WW_API_KEY, base: DEFAULT_WW_API_BASE };

/** "Bot xxx" şeklinde yapıştırılan anahtarı temizler */
export const cleanApiKey = (k) => (k || '').trim().replace(/^Bot\s+/i, '');
export const cleanBaseUrl = (u) => (u || '').trim().replace(/\/+$/, '');

/** App.jsx, admin/config her değiştiğinde çağırır */
export function setWwApiConfig(cfg) {
  current = {
    key:  cleanApiKey(cfg?.wwApiKey)      || DEFAULT_WW_API_KEY,
    base: cleanBaseUrl(cfg?.wwApiBaseUrl) || DEFAULT_WW_API_BASE,
  };
}

export function wwFetch(path, options = {}, override = null) {
  const { key, base } = override || current;
  return fetch(`${base}${path}`, {
    ...options,
    headers: { Authorization: `Bot ${key}`, Accept: 'application/json', ...options.headers },
  });
}
