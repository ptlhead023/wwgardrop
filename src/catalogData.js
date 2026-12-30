// Saf veri dönüşümleri (Firebase'e bağlı değil)
const CDN = 'https://cdn.wolvesville.com';
const CDN2 = 'https://cdn2.wolvesville.com';
export const TYPES = ['SHIRT', 'HAIR', 'HAT', 'GLASSES', 'GRAVESTONE', 'FRONT', 'BACK', 'EYES', 'BADGE', 'MASK', 'MOUTH', 'LEGS'];
const RARITY = ['COMMON', 'RARE', 'EPIC', 'LEGENDARY'];
const GENDER = ['MALE', 'FEMALE'];

export function compactCatalog(j) {
  if (!Array.isArray(j.avatarItems?.[0])) throw new Error('Geçersiz item dosyası');
  return {
    // id, tür, nadirlik, gümüş, gül, cinsiyet, slug, gem, sıra
    a: j.avatarItems.map((x) => [x[0], x[8], x[1], x[2], x[3], x[9], x[11], x[4], x[14]]),
    b: (j.bodyPaints || []).map((x) => [x.id, x.name, x.rarity]),
    g: (j.backgrounds || []).map((x) => {
      const f = (...keys) => keys.map((k) => x[k]?.fileName).find(Boolean) || null;
      return [x.id, x.rarity,
        f('imageLargeDay', 'imageDay', 'imageStoreDay'), f('imageLargeNight', 'imageNight', 'imageStoreNight'),
        f('imageSmallDay'), f('imageSmallNight'), x.backgroundColorDay || null, x.backgroundColorNight || null];
    }),
  };
}

const price = (n) => (n > 0 ? n : 0); // dosyada -1 = satılmıyor
const color = (c) => (c && !c.startsWith('#') ? `#${c}` : c);

export function expandCatalog(c) {
  const bg = (f) => (f ? `${CDN}/backgrounds/${f}` : null);
  return {
    avatarItems: c.a.map(([id, type, rarity, gold, roses, gender, slug, gems, order]) => ({
      id, type: TYPES[type], rarity: RARITY[rarity], gender: GENDER[gender] || null,
      costInGold: price(gold), costInRoses: price(roses), costInGems: price(gems), order: order || 0,
      imageUrl: `${CDN}/avatarItems/${slug}.store.png`,
    })),
    bodyPaints: c.b.map(([id, name, rarity]) => ({ id, name, rarity, imageUrl: `${CDN2}/bodyPaints/${name}.store.png` })),
    backgrounds: c.g.map(([id, rarity, day, night, small, smallNight, colorDay, colorNight]) => ({
      id, rarity, imageDay: bg(day), imageNight: bg(night), imageDaySmall: bg(small), imageNightSmall: bg(smallNight),
      backgroundColorDay: color(colorDay), backgroundColorNight: color(colorNight),
    })),
  };
}

const SET_SLOTS = ['avatarClothesBodyId', 'avatarHairId', 'avatarHatId', 'avatarGlassesId', 'gravestoneId',
  'avatarFrontId', 'avatarBackId', 'avatarEyesId', 'avatarMaskId', 'avatarMouthId'];
const DEFAULT_GRAVE = 'yn6';

export function compactSets(raw) {
  const list = Array.isArray(raw) ? raw : raw?.sets;
  if (!Array.isArray(list)) throw new Error('Geçersiz set dosyası');
  const pick = (v) => v && Object.fromEntries(SET_SLOTS
    .filter((k) => v[k] && !(k === 'gravestoneId' && v[k] === DEFAULT_GRAVE))
    .map((k) => [k, v[k]]));
  const sets = list.map((s) => {
    const out = { rarity: s.rarity || 'COMMON' };
    if (s.avatarNeutral) out.neutral = pick(s.avatarNeutral);
    if (s.avatarMale) out.male = pick(s.avatarMale);
    if (s.avatarFemale) out.female = pick(s.avatarFemale);
    return out;
  }).filter((s) => s.neutral || s.male || s.female);
  if (!sets.length) throw new Error('Dosyada set bulunamadı');
  return sets;
}
