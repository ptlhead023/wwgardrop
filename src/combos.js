import { userRef } from './userRef';
// Favori kombinler + Setlerim (users/{uid}.favCombos, itemSets, setSlots)
import { useEffect, useState } from 'react';
import { doc, onSnapshot, updateDoc } from 'firebase/firestore';
import { db } from './firebase';
import { FREE_SET_SLOTS, MAX_SET_SLOTS } from './utils';

export const MAX_FAV_COMBOS = 100;
export const comboKey = (items) => Object.keys(items).filter((k) => items[k]).sort().map((k) => `${k}:${items[k]}`).join('|');
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

const ADJ = ['Gece', 'Ay Işığı', 'Kızıl', 'Sisli', 'Gizemli', 'Altın', 'Gölge', 'Neşeli', 'Fırtına', 'Buz', 'Orman', 'Yıldız'];
const NOUN = ['Bekçisi', 'Gezgini', 'Kurdu', 'Kâhini', 'Avcısı', 'Prensi', 'Büyücüsü', 'Misafiri', 'Muhafızı', 'Yolcusu'];
const pick = (a) => a[Math.floor(Math.random() * a.length)];
export const comboName = () => `${pick(ADJ)} ${pick(NOUN)}`;

export function useCombos(user) {
  const [data, setData] = useState({ favs: [], sets: [], slots: FREE_SET_SLOTS });
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (!user) return;
    return onSnapshot(userRef(user.uid), (s) => {
      const d = s.data() || {};
      setData({ favs: d.favCombos || [], sets: d.itemSets || [], slots: Math.min(MAX_SET_SLOTS, d.setSlots || FREE_SET_SLOTS) });
    }, () => setMsg('Setler okunamadı'));
  }, [user]);

  const write = async (patch, ok = '') => {
    if (!user) return false;
    try { await updateDoc(userRef(user.uid), patch); setMsg(ok); return true; }
    catch { setMsg('Kaydedilemedi'); return false; }
  };

  const favKeys = new Set(data.favs.map((f) => comboKey(f.items)));
  const isFav = (items) => favKeys.has(comboKey(items));
  const toggleFav = (items, name) => {
    const key = comboKey(items);
    if (favKeys.has(key)) return write({ favCombos: data.favs.filter((f) => comboKey(f.items) !== key) });
    if (data.favs.length >= MAX_FAV_COMBOS) return setMsg(`En fazla ${MAX_FAV_COMBOS} favori kombin tutulabilir.`);
    return write({ favCombos: [{ id: newId(), name: name || comboName(), items }, ...data.favs] }, 'Favorilere eklendi ❤️');
  };
  const addSet = (items, name) => {
    if (data.sets.some((s) => comboKey(s.items) === comboKey(items))) return setMsg('Bu kombin zaten Setlerim’de.');
    if (data.sets.length >= data.slots) return setMsg('Set slotu dolu. Marketten 25 altına yeni slot alabilirsin.');
    return write({ itemSets: [...data.sets, { id: newId(), name: (name || `Set ${data.sets.length + 1}`).slice(0, 24), items }] }, 'Setlerim’e kaydedildi 💾');
  };
  const saveSets = (sets) => write({ itemSets: sets });

  return { ...data, msg, setMsg, isFav, toggleFav, addSet, saveSets };
}
