import { getApp, getApps, initializeApp } from 'firebase/app'
import { getAuth } from 'firebase/auth'
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore'

const env = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : ({} as Record<string, string | undefined>)

const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY || 'AIzaSyB-9OBtbd2liTZcDqbtSNv1sm1U34J47rc',
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || 'verdant-trade.firebaseapp.com',
  projectId: env.VITE_FIREBASE_PROJECT_ID || 'verdant-trade',
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || 'verdant-trade.firebasestorage.app',
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || '962401123167',
  appId: env.VITE_FIREBASE_APP_ID || '1:962401123167:web:ab055fd651a60cbb1714ea',
}

export const app = getApps().length ? getApp() : initializeApp(firebaseConfig)
export const auth = getAuth(app)

function createFirestore() {
  if (typeof window === 'undefined') return getFirestore(app)
  try {
    return initializeFirestore(app, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    })
  } catch {
    return getFirestore(app)
  }
}

export const db = createFirestore()
