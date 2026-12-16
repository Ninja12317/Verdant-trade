import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { base32Encode, totp, verifyTotp } from '../lib/totp'

export { base32Encode, totp, verifyTotp }

export const hashPassword = (pw: string) => {
  const salt = randomBytes(16).toString('hex')
  return `${salt}:${scryptSync(pw, salt, 64).toString('hex')}`
}

export const verifyPassword = (pw: string, stored: string) => {
  const [salt, h] = stored.split(':')
  if (!salt || !h) return false
  return timingSafeEqual(Buffer.from(h, 'hex'), scryptSync(pw, salt, 64))
}
