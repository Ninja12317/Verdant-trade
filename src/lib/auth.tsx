import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useRouter } from '@tanstack/react-router'
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  GoogleAuthProvider,
  isSignInWithEmailLink,
  onAuthStateChanged,
  reauthenticateWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  sendSignInLinkToEmail,
  signInWithEmailAndPassword,
  signInWithEmailLink,
  signInWithPopup,
  signOut,
  updatePassword,
  updateProfile,
  type User as FirebaseUser,
} from 'firebase/auth'
import { auth } from './firebase'
import {
  ensureUserProfile,
  fail,
  getAllSettings,
  getUnreadNotificationCount,
  getUserDoc,
  listPairs,
  recordSession,
  seedMeSummary,
  type UserDoc,
} from './firestore-core'
import { clearAllUserCaches, invalidateUserCache, setInvalidateHook } from './workspace-cache'
import { warmMarketCache } from './live'
import { startMarketTicker } from './tick'
import { Field, Modal, useToast } from '../components/ui'

const EMAIL_LINK_STORAGE_KEY = 'emailForSignIn'

export function friendlyAuthError(err: unknown): string {
  const code = (err as { code?: string } | null)?.code ?? ''
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password.'
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in instead.'
    case 'auth/weak-password':
      return 'Password is too weak. Use at least 8 characters.'
    case 'auth/invalid-email':
      return 'Please enter a valid email address.'
    case 'auth/invalid-action-code':
      return 'This sign-in or verification link is invalid or has already been used.'
    case 'auth/expired-action-code':
      return 'This link has expired. Please request a new one.'
    case 'auth/quota-exceeded':
      return "Firebase Spark plan's daily email-link limit has been reached. Please sign in with Email & Password or Google instead."
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Google sign-in was cancelled before completing. Please try again.'
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method.'
    case 'auth/unauthorized-domain':
      return 'This domain is not in Firebase Authorized Domains. Add "localhost" in Firebase Console → Authentication → Settings.'
    case 'auth/operation-not-allowed':
      return 'This sign-in method is not enabled in Firebase Console → Authentication → Sign-in method.'
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.'
    case 'auth/requires-recent-login':
      return 'Please sign out and sign in again before changing your password.'
    default:
      return err instanceof Error ? err.message : 'Authentication failed. Please try again.'
  }
}

export type AuthUserSummary = Omit<UserDoc, 'twoFactorSecret' | 'kycData'> & {
  unread: number
  emailConfigured: boolean
}

type AuthContextValue = {
  firebaseUser: FirebaseUser | null
  profile: AuthUserSummary | null
  loading: boolean
  signInEmailPassword: (email: string, password: string) => Promise<AuthUserSummary>
  signUpEmailPassword: (opts: {
    name: string
    email: string
    password: string
    referral?: string
  }) => Promise<{ verificationSent: boolean }>
  sendPasswordReset: (email: string) => Promise<void>
  sendPasswordlessLink: (email: string) => Promise<void>
  signInGoogle: (referral?: string) => Promise<AuthUserSummary>
  resendVerificationEmail: () => Promise<void>
  reloadEmailVerification: () => Promise<boolean>
  changeUserPassword: (currentPassword: string, newPassword: string) => Promise<void>
  logoutUser: () => Promise<void>
  refreshUser: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter()
  const toast = useToast()
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null)
  const [profile, setProfile] = useState<AuthUserSummary | null>(null)
  const [loading, setLoading] = useState(true)

  const [emailLinkUrl, setEmailLinkUrl] = useState<string | null>(null)
  const [confirmEmail, setConfirmEmail] = useState('')
  const [completingLink, setCompletingLink] = useState(false)
  const deferAuthSyncRef = useRef(false)
  const lastAuthSigRef = useRef<string | null | undefined>(undefined)

  useEffect(() => {
    setInvalidateHook(() => {
      void router.invalidate().catch(() => {})
    })
    return () => setInvalidateHook(null)
  }, [router])

  const syncProfile = useCallback(async (fb: FirebaseUser | null) => {
    if (!fb) {
      clearAllUserCaches()
      setProfile(null)
      return null
    }
    const [docData, unread] = await Promise.all([
      ensureUserProfile(fb),
      getUnreadNotificationCount(fb.uid).catch(() => 0),
    ])
    if (docData.status !== 'active') {
      await signOut(auth)
      clearAllUserCaches()
      setProfile(null)
      return null
    }
    void recordSession(fb.uid)
    const summary = seedMeSummary(fb, docData, unread)
    setProfile(summary)
    return summary
  }, [])

  const finishEmailLink = useCallback(
    async (emailInput: string, href: string) => {
      setCompletingLink(true)
      try {
        const res = await signInWithEmailLink(auth, emailInput.trim(), href)
        window.localStorage.removeItem(EMAIL_LINK_STORAGE_KEY)
        window.history.replaceState({}, '', window.location.pathname)
        setEmailLinkUrl(null)
        setConfirmEmail('')
        const summary = await syncProfile(res.user)
        await router.invalidate()
        toast('ok', 'Signed in via email link')
        if (summary?.role === 'admin') void router.navigate({ to: '/admin' })
        else void router.navigate({ to: '/dashboard' })
      } catch (err) {
        toast('err', friendlyAuthError(err))
      } finally {
        setCompletingLink(false)
      }
    },
    [router, syncProfile, toast],
  )

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fb) => {
      setFirebaseUser(fb)
      const nextSig = fb ? `${fb.uid}:${fb.emailVerified}` : null
      if (deferAuthSyncRef.current) return
      try {
        await syncProfile(fb)
        if (fb) {
          void Promise.allSettled([getAllSettings(), listPairs(false)])
          warmMarketCache()
        }
      } catch {
        if (!fb) setProfile(null)
      } finally {
        setLoading(false)
        if (lastAuthSigRef.current !== undefined && lastAuthSigRef.current !== nextSig) {
          await router.invalidate().catch(() => {})
        }
        lastAuthSigRef.current = nextSig
      }
    })
    return () => unsub()
  }, [router, syncProfile])

  // Handle returning Passwordless Email Link sign-ins on page load.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const href = window.location.href
    if (!isSignInWithEmailLink(auth, href)) return
    const saved = window.localStorage.getItem(EMAIL_LINK_STORAGE_KEY)
    if (saved) {
      void finishEmailLink(saved, href)
    } else {
      setEmailLinkUrl(href)
    }
  }, [finishEmailLink])

  // Client-side 60s market tick for open limit orders, bots, and deposit expiry while signed in.
  useEffect(() => {
    if (!firebaseUser?.uid) return
    return startMarketTicker(firebaseUser.uid, () => {
      invalidateUserCache(firebaseUser.uid, ['portfolio', 'tx:', 'history'])
    })
  }, [firebaseUser?.uid])

  const signInEmailPassword = async (email: string, password: string) => {
    deferAuthSyncRef.current = true
    try {
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password)
      const [docData, unread] = await Promise.all([
        ensureUserProfile(cred.user),
        getUnreadNotificationCount(cred.user.uid).catch(() => 0),
      ])
      if (docData.status !== 'active') {
        await signOut(auth)
        clearAllUserCaches()
        fail('This account is suspended. Contact support.', 403)
      }
      void recordSession(cred.user.uid)
      const summary = seedMeSummary(cred.user, docData, unread)
      lastAuthSigRef.current = `${cred.user.uid}:${cred.user.emailVerified}`
      setFirebaseUser(cred.user)
      setProfile(summary)
      setLoading(false)
      warmMarketCache()
      return summary
    } catch (err) {
      if (err instanceof Error && !(err as { code?: string }).code) throw err
      throw new Error(friendlyAuthError(err))
    } finally {
      deferAuthSyncRef.current = false
    }
  }

  const signUpEmailPassword = async (opts: {
    name: string
    email: string
    password: string
    referral?: string
  }) => {
    deferAuthSyncRef.current = true
    try {
      const cred = await createUserWithEmailAndPassword(auth, opts.email.trim(), opts.password)
      await updateProfile(cred.user, { displayName: opts.name.trim() }).catch(() => {})
      const docData = await ensureUserProfile(cred.user, {
        name: opts.name,
        referralCode: opts.referral,
        strictReferral: false,
      })
      void recordSession(cred.user.uid)
      let verificationSent = false
      try {
        await sendEmailVerification(cred.user)
        verificationSent = true
      } catch {
        verificationSent = false
      }
      const summary = seedMeSummary(cred.user, docData, 0)
      lastAuthSigRef.current = `${cred.user.uid}:${cred.user.emailVerified}`
      setFirebaseUser(cred.user)
      setProfile(summary)
      setLoading(false)
      warmMarketCache()
      return { verificationSent }
    } catch (err) {
      if (err instanceof Error && !(err as { code?: string }).code) throw err
      throw new Error(friendlyAuthError(err))
    } finally {
      deferAuthSyncRef.current = false
    }
  }

  const sendPasswordReset = async (email: string) => {
    try {
      await sendPasswordResetEmail(auth, email.trim())
    } catch (err) {
      throw new Error(friendlyAuthError(err))
    }
  }

  const sendPasswordlessLink = async (email: string) => {
    const clean = email.trim()
    try {
      await sendSignInLinkToEmail(auth, clean, {
        url: window.location.origin,
        handleCodeInApp: true,
      })
      window.localStorage.setItem(EMAIL_LINK_STORAGE_KEY, clean)
    } catch (err) {
      throw new Error(friendlyAuthError(err))
    }
  }

  const signInGoogle = async (referral?: string) => {
    deferAuthSyncRef.current = true
    try {
      const provider = new GoogleAuthProvider()
      provider.setCustomParameters({ prompt: 'select_account' })
      const res = await signInWithPopup(auth, provider)
      const [docData, unread] = await Promise.all([
        ensureUserProfile(res.user, { referralCode: referral }),
        getUnreadNotificationCount(res.user.uid).catch(() => 0),
      ])
      if (docData.status !== 'active') {
        await signOut(auth)
        clearAllUserCaches()
        fail('This account is suspended. Contact support.', 403)
      }
      void recordSession(res.user.uid)
      const summary = seedMeSummary(res.user, docData, unread)
      lastAuthSigRef.current = `${res.user.uid}:${res.user.emailVerified}`
      setFirebaseUser(res.user)
      setProfile(summary)
      setLoading(false)
      warmMarketCache()
      return summary
    } catch (err) {
      if (err instanceof Error && !(err as { code?: string }).code) throw err
      throw new Error(friendlyAuthError(err))
    } finally {
      deferAuthSyncRef.current = false
    }
  }

  const resendVerificationEmail = async () => {
    const fb = auth.currentUser
    if (!fb) throw new Error('Please sign in first.')
    try {
      await sendEmailVerification(fb)
    } catch (err) {
      throw new Error(friendlyAuthError(err))
    }
  }

  const reloadEmailVerification = async () => {
    const fb = auth.currentUser
    if (!fb) throw new Error('Please sign in first.')
    await fb.reload()
    const docData = await getUserDoc(fb.uid)
    if (fb.emailVerified && docData && !docData.emailVerified) {
      invalidateUserCache(fb.uid, ['user'])
      await ensureUserProfile(fb, { force: true })
    }
    invalidateUserCache(fb.uid, ['user'])
    await syncProfile(fb)
    await router.invalidate()
    return fb.emailVerified
  }

  const changeUserPassword = async (currentPassword: string, newPassword: string) => {
    const fb = auth.currentUser
    if (!fb || !fb.email) throw new Error('Please sign in first.')
    const hasPasswordProvider = fb.providerData.some((p) => p.providerId === 'password')
    if (!hasPasswordProvider) {
      throw new Error('This account signed in with Google or an email link and does not have a password set.')
    }
    try {
      const cred = EmailAuthProvider.credential(fb.email, currentPassword)
      await reauthenticateWithCredential(fb, cred)
      await updatePassword(fb, newPassword)
    } catch (err) {
      throw new Error(friendlyAuthError(err))
    }
  }

  const logoutUser = async () => {
    await signOut(auth)
    clearAllUserCaches()
    lastAuthSigRef.current = null
    setProfile(null)
  }

  const refreshUser = async () => {
    if (auth.currentUser) invalidateUserCache(auth.currentUser.uid, ['user'])
    await syncProfile(auth.currentUser)
    await router.invalidate()
  }

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        loading,
        signInEmailPassword,
        signUpEmailPassword,
        sendPasswordReset,
        sendPasswordlessLink,
        signInGoogle,
        resendVerificationEmail,
        reloadEmailVerification,
        changeUserPassword,
        logoutUser,
        refreshUser,
      }}
    >
      {children}
      <Modal open={Boolean(emailLinkUrl)} onClose={() => setEmailLinkUrl(null)} title="Confirm your email">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (emailLinkUrl && confirmEmail.trim()) {
              void finishEmailLink(confirmEmail, emailLinkUrl)
            }
          }}
        >
          <p className="text-sm text-ink-300">
            This sign-in link was opened in a different browser or device. Enter your email address to complete sign-in.
          </p>
          <Field label="Email address">
            <input
              className="input"
              type="email"
              required
              autoFocus
              value={confirmEmail}
              onChange={(e) => setConfirmEmail(e.target.value)}
              placeholder="you@example.com"
            />
          </Field>
          <button className="btn btn-primary w-full" disabled={completingLink || !confirmEmail.trim()}>
            {completingLink ? 'Signing in…' : 'Complete sign-in'}
          </button>
        </form>
      </Modal>
    </AuthContext.Provider>
  )
}
