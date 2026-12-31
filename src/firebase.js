import { initializeApp } from 'firebase/app';
import { signInAnonymously, getAuth, GoogleAuthProvider } from 'firebase/auth';
import { initializeFirestore, CACHE_SIZE_UNLIMITED } from 'firebase/firestore';

export const firebaseConfig = {
  apiKey:            import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain:        import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId:         import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket:     import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId:             import.meta.env.VITE_FIREBASE_APP_ID,
};

const app = initializeApp(firebaseConfig);

export const auth     = getAuth(app);

// Her ziyaretçinin bir kimliği olsun (Console'da Anonymous açık olmalı)
export async function ensureAuth() {
  try {
    await auth.authStateReady();
    if (!auth.currentUser) await signInAnonymously(auth);
  } catch (e) { console.warn('anonim giriş kapalı:', e.code); }
}
export const provider = new GoogleAuthProvider();

// experimentalAutoDetectLongPolling yerine experimentalForceLongPolling kullan
// Bu, "Unexpected state (ID: ca9)" assertion hatasını giderir.
export const db = initializeFirestore(app, {
  experimentalForceLongPolling: true,
  cacheSizeBytes: CACHE_SIZE_UNLIMITED,
});