import { collection, deleteDoc, doc, getDocs, limit, orderBy, query, updateDoc, where } from 'firebase/firestore'
import { signOut } from 'firebase/auth'
import { z } from 'zod'
import { auth, db } from '../lib/firebase'
import {
  audit,
  fail,
  getMeFromFirestore,
  getSetting,
  getUserDoc,
  notify,
  requireActiveUser,
} from '../lib/firestore-core'
import { randomBase32Secret, verifyTotp } from '../lib/totp'
import { clearAllUserCaches, invalidateUserCache, readThroughTab, setCachedUnread } from '../lib/workspace-cache'

export const getMe = () => getMeFromFirestore()

export const logout = async () => {
  await signOut(auth)
  clearAllUserCaches()
  return { ok: true }
}

export const setup2fa = async () => {
  const u = await requireActiveUser()
  const secret = randomBase32Secret(20)
  await updateDoc(doc(db, 'users', u.uid), {
    twoFactorSecret: secret,
    updatedAt: new Date().toISOString(),
  })
  invalidateUserCache(u.uid, ['user'])
  const name = await getSetting<string>('platform_name')
  return {
    secret,
    uri: `otpauth://totp/${encodeURIComponent(name)}:${encodeURIComponent(u.email)}?secret=${secret}&issuer=${encodeURIComponent(name)}`,
  }
}

export const confirm2fa = async ({ data }: { data: { code: string } }) => {
  const u0 = await requireActiveUser()
  const parsed = z.object({ code: z.string().length(6) }).parse(data)
  const u = (await getUserDoc(u0.uid)) ?? u0
  if (!u.twoFactorSecret || !verifyTotp(u.twoFactorSecret, parsed.code)) {
    fail('Code does not match. Check your authenticator app time.')
  }
  await updateDoc(doc(db, 'users', u.uid), {
    twoFactorEnabled: true,
    updatedAt: new Date().toISOString(),
  })
  await notify(
    u.uid,
    'security',
    'Two-factor authentication enabled',
    'Authenticator-based 2FA is now required at login and for withdrawals.',
  )
  await audit(u.uid, 'auth.2fa_enabled', 'user', u.uid)
  invalidateUserCache(u.uid, ['user', 'notifications'])
  return { ok: true }
}

export const disable2fa = async ({ data }: { data: { code: string } }) => {
  const u0 = await requireActiveUser()
  const parsed = z.object({ code: z.string().length(6) }).parse(data)
  const u = (await getUserDoc(u0.uid)) ?? u0
  if (!u.twoFactorSecret || !verifyTotp(u.twoFactorSecret, parsed.code)) fail('Invalid code')
  await updateDoc(doc(db, 'users', u.uid), {
    twoFactorEnabled: false,
    twoFactorSecret: null,
    updatedAt: new Date().toISOString(),
  })
  await notify(u.uid, 'security', 'Two-factor authentication disabled', 'Authenticator 2FA was turned off on your account.')
  invalidateUserCache(u.uid, ['user', 'notifications'])
  return { ok: true }
}

export const updateProfile = async ({ data }: { data: { name: string } }) => {
  const u = await requireActiveUser()
  const parsed = z.object({ name: z.string().trim().min(2).max(60) }).parse(data)
  await updateDoc(doc(db, 'users', u.uid), {
    name: parsed.name,
    updatedAt: new Date().toISOString(),
  })
  invalidateUserCache(u.uid, ['user'])
  return { ok: true }
}

export const submitKyc = async ({
  data,
}: {
  data: {
    fullName: string
    dob: string
    country: string
    docType: 'passport' | 'national_id' | 'drivers_license'
    docNumber: string
    address: string
  }
}) => {
  const u = await requireActiveUser()
  const parsed = z
    .object({
      fullName: z.string().trim().min(3).max(80),
      dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      country: z.string().trim().min(2).max(60),
      docType: z.enum(['passport', 'national_id', 'drivers_license']),
      docNumber: z.string().trim().min(4).max(40),
      address: z.string().trim().min(5).max(200),
    })
    .parse(data)

  if (u.kycStatus === 'approved') fail('KYC already approved')
  const now = new Date().toISOString()
  await updateDoc(doc(db, 'users', u.uid), {
    kycStatus: 'pending',
    kycData: {
      ...parsed,
      docNumber: `••••${parsed.docNumber.slice(-4)}`,
      submittedAt: now,
    },
    updatedAt: now,
  })
  await updateDoc(doc(db, 'referralSignups', u.uid), { kyc: 'pending' }).catch(() => {})
  await notify(
    u.uid,
    'kyc',
    'KYC submitted',
    'Your identity documents are under review. Most reviews complete within 24 hours.',
  )
  await audit(u.uid, 'kyc.submit', 'user', u.uid)
  invalidateUserCache(u.uid, ['user', 'notifications'])
  return { ok: true }
}

export const listSessions = async () => {
  const u = await requireActiveUser()
  return readThroughTab(
    u.uid,
    'sessions',
    60_000,
    async () => {
      const snap = await getDocs(query(collection(db, 'users', u.uid, 'sessions'), orderBy('createdAt', 'desc'), limit(20)))
      return snap.docs
        .map(
          (d) =>
            d.data() as {
              id: string
              ip: string | null
              userAgent: string | null
              createdAt: string
              expiresAt: string
            },
        )
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    },
    { swr: true },
  )
}

export const revokeOtherSessions = async () => {
  const u = await requireActiveUser()
  const snap = await getDocs(query(collection(db, 'users', u.uid, 'sessions'), limit(50)))
  await Promise.all(snap.docs.filter((d) => d.id !== 'current').map((d) => deleteDoc(d.ref)))
  invalidateUserCache(u.uid, ['sessions'])
  return { ok: true }
}

export const getNotifications = async () => {
  const u = await requireActiveUser()
  return readThroughTab(
    u.uid,
    'notifications',
    30_000,
    async () => {
      const snap = await getDocs(
        query(collection(db, 'users', u.uid, 'notifications'), orderBy('createdAt', 'desc'), limit(50)),
      )
      return snap.docs
        .map(
          (d) =>
            d.data() as {
              id: string
              kind: string
              title: string
              body: string
              read: boolean
              emailQueued: boolean
              createdAt: string
            },
        )
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .slice(0, 50)
    },
    { swr: true },
  )
}

export const markAllRead = async () => {
  const u = await requireActiveUser()
  const snap = await getDocs(query(collection(db, 'users', u.uid, 'notifications'), where('read', '==', false), limit(50)))
  await Promise.all(snap.docs.map((d) => updateDoc(d.ref, { read: true })))
  setCachedUnread(u.uid, 0)
  invalidateUserCache(u.uid, ['notifications', 'user'])
  return { ok: true }
}
