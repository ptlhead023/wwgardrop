import { doc } from 'firebase/firestore';
import { db } from './firebase';

export const userCol = (id) => (String(id).startsWith('guest_') ? 'guests' : 'users');
export const userRef = (id) => doc(db, userCol(id), id);
