import { initializeApp, type FirebaseApp } from 'firebase/app';
import { FirebaseError } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithRedirect,
  getRedirectResult,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  setPersistence,
  browserLocalPersistence,
  type Auth,
  type User,
  type UserCredential,
} from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: 'AIzaSyDjVIYIhFpnvISjGJAsY8N_xk9tYGay824',
  authDomain: 'nexus-notes-6fbaf.firebaseapp.com',
  projectId: 'nexus-notes-6fbaf',
  storageBucket: 'nexus-notes-6fbaf.firebasestorage.app',
  messagingSenderId: '918612697080',
  appId: '1:918612697080:web:9d2c3a218e866bba9f400d',
  measurementId: 'G-PJGL1RXENB',
};

let app: FirebaseApp | undefined;
let auth: Auth | undefined;
let db: Firestore | undefined;

// getRedirectResult() can only be consumed once per redirect.
// React StrictMode mounts twice in dev, so we cache the promise globally.
let redirectResultPromise: Promise<UserCredential | null> | null = null;
let persistenceReady: Promise<void> | null = null;

try {
  app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getFirestore(app);
} catch (error) {
  console.error('Firebase initialization failed', error);
}

export { auth, db };

const isMockAuth = !auth || firebaseConfig.apiKey === 'TODO_KEYHERE';

export const formatAuthError = (error: unknown): string => {
  if (error instanceof FirebaseError) {
    switch (error.code) {
      case 'auth/unauthorized-domain':
        return 'This site is not authorized in Firebase. Add "localhost" under Authentication → Settings → Authorized domains.';
      case 'auth/operation-not-allowed':
        return 'Google sign-in is disabled in Firebase. Enable it under Authentication → Sign-in method.';
      case 'auth/popup-closed-by-user':
        return 'Sign-in was cancelled before it could finish.';
      case 'auth/network-request-failed':
        return 'Network error during sign-in. Check your internet connection and try again.';
      default:
        return error.message;
    }
  }
  if (error instanceof Error) return error.message;
  return 'Google sign-in failed. Please try again.';
};

const ensurePersistence = async () => {
  if (!auth || isMockAuth) return;
  if (!persistenceReady) {
    persistenceReady = setPersistence(auth, browserLocalPersistence);
  }
  await persistenceReady;
};

export const completeRedirectSignIn = async (): Promise<User | null> => {
  if (!auth || isMockAuth) return null;

  await ensurePersistence();

  if (!redirectResultPromise) {
    redirectResultPromise = getRedirectResult(auth).catch((error) => {
      redirectResultPromise = null;
      throw error;
    });
  }

  const result = await redirectResultPromise;
  return result?.user ?? null;
};

export const signInWithGoogle = async () => {
  if (isMockAuth) {
    console.warn('Firebase config is missing. Using mock authentication.');
    return {
      uid: 'mock_user_123',
      displayName: 'Nexus Scholar',
      email: 'scholar@nexus.edu',
      photoURL: 'https://api.dicebear.com/7.x/avataaars/svg?seed=Nexus',
    };
  }

  await ensurePersistence();

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  const result = await signInWithPopup(auth!, provider);
  return result.user;
};

export const signInEmail = async (email: string, pass: string) => {
  if (isMockAuth) {
    console.warn('Firebase config is missing. Using mock authentication.');
    return {
      uid: 'mock_user_123',
      displayName: email.split('@')[0],
      email: email,
      photoURL: 'https://api.dicebear.com/7.x/avataaars/svg?seed=Nexus',
    };
  }

  await ensurePersistence();
  const result = await signInWithEmailAndPassword(auth!, email, pass);
  return result.user;
};

export const signUpEmail = async (email: string, pass: string) => {
  if (isMockAuth) {
    console.warn('Firebase config is missing. Using mock authentication.');
    return {
      uid: 'mock_user_123',
      displayName: email.split('@')[0],
      email: email,
      photoURL: 'https://api.dicebear.com/7.x/avataaars/svg?seed=Nexus',
    };
  }

  await ensurePersistence();
  const result = await createUserWithEmailAndPassword(auth!, email, pass);
  return result.user;
};

export const logout = async () => {
  if (isMockAuth) {
    console.warn('Firebase config is missing. Mock logout.');
    return;
  }

  try {
    await signOut(auth!);
  } catch (error) {
    console.error('Error signing out', error);
    throw error;
  }
};
