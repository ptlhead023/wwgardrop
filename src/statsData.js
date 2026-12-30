// Saf istatistik hesapları
const DEFAULTS = new Set(['upd', 'tHC', 'yn6']); // herkeste olan varsayılan itemler sayılmaz

const itemIds = (equipped) => Object.entries(equipped || {})
  .filter(([k, v]) => k.endsWith('Id') && typeof v === 'string').map(([, v]) => v);

export function collectStats(user) {
  const fav = Object.values(user.favorites || {}).flat();
  const worn = [
    ...itemIds(user.equippedItems),
    ...(user.wardrobes || []).flatMap((w) => itemIds(w.equippedItems)),
    ...(user.itemSets || []).flatMap((s) => itemIds(s.items)),
  ].filter((id) => !DEFAULTS.has(id));
  const uniq = (a) => [...new Set(a)].sort();
  return { fav: uniq(fav), worn: uniq(worn) };
}

export function countStats(docs, myUid) {
  const fav = new Map();
  const worn = new Map();
  const add = (map, ids) => (ids || []).forEach((id) => map.set(id, (map.get(id) || 0) + 1));
  for (const d of docs) {
    if (d.id === myUid) continue;
    add(fav, d.fav);
    add(worn, d.worn);
  }
  return { fav, worn };
}
