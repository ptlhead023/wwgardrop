// İtem filtreleme, sıralama ve "aynı seri" eşleştirmesi (saf fonksiyonlar)
export const DEFAULT_FILTERS = { search: '', rarity: 'ALL', gender: 'ALL', cost: 'ALL', sort: 'RARITY_DESC', onlyFavs: false };

const RANK = { COMMON: 0, RARE: 1, EPIC: 2, LEGENDARY: 3 };
const COST_FIELD = { GOLD: 'costInGold', GEMS: 'costInGems', ROSES: 'costInRoses' };

export const slugOf = (item) => item.imageUrl?.split('/').pop().replace(/\.store\.png$/, '') || '';

const SERIES_RE = /-(?:hair|hat|clothes|shirt|glasses|front|back|eyes|mask|mouth|gravestone|grave|badge|legs)/;
/** "bp51-nox-hat-female" → "bp51-nox". Serisi anlaşılamayanlar null. */
export function seriesKey(item) {
  const slug = slugOf(item);
  const m = slug.match(SERIES_RE);
  if (!m || m.index === 0) return null;
  const key = slug.slice(0, m.index);
  return key === 'clothes' ? null : key;
}

// Fiyata göre sıralamada seçili para birimi; "Tümü"de altın, sonra gem, sonra gül
const priceOf = (x, cost) => (COST_FIELD[cost] ? x[COST_FIELD[cost]] : x.costInGold || x.costInGems || x.costInRoses) || 0;

export function filterItems(items, f, favIds = [], stats = null) {
  const words = f.search.toLowerCase().split(/\s+/).filter(Boolean);
  const favs = new Set(favIds);
  const counts = f.sort === 'POP_FAV' ? stats?.fav || new Map() : f.sort === 'POP_WORN' ? stats?.worn || new Map() : null;
  const list = items.filter((x) => {
    if (counts && !counts.get(x.id)) return false;
    if (f.onlyFavs && !favs.has(x.id)) return false;
    if (f.rarity !== 'ALL' && x.rarity !== f.rarity) return false;
    if (f.gender === 'NONE' && x.gender) return false;
    if ((f.gender === 'MALE' || f.gender === 'FEMALE') && x.gender && x.gender !== f.gender) return false;
    if (COST_FIELD[f.cost] && !(x[COST_FIELD[f.cost]] > 0)) return false;
    if (f.cost === 'NONE' && (x.costInGold > 0 || x.costInGems > 0 || x.costInRoses > 0)) return false;
    if (words.length) {
      const text = `${slugOf(x)} ${x.id}`.toLowerCase();
      if (!words.every((w) => text.includes(w))) return false;
    }
    return true;
  });
  const byName = (a, b) => slugOf(a).localeCompare(slugOf(b));
  const byPrice = (dir) => (a, b) => {
    const pa = priceOf(a, f.cost), pb = priceOf(b, f.cost);
    if (!pa !== !pb) return pa ? -1 : 1; // fiyatsızlar her zaman sonda
    return (pa - pb) * dir || byName(a, b);
  };
  const sorts = {
    RARITY_DESC: (a, b) => RANK[b.rarity] - RANK[a.rarity] || b.order - a.order,
    RARITY_ASC: (a, b) => RANK[a.rarity] - RANK[b.rarity] || b.order - a.order,
    NEWEST: (a, b) => b.order - a.order,
    OLDEST: (a, b) => a.order - b.order,
    COST_DESC: byPrice(-1),
    COST_ASC: byPrice(1),
    NAME_ASC: byName,
  };
  if (counts) return list.sort((a, b) => counts.get(b.id) - counts.get(a.id) || sorts.RARITY_DESC(a, b));
  return list.sort(sorts[f.sort] || sorts.RARITY_DESC);
}
