import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

export function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return salt + ':' + scryptSync(password, salt, 64).toString('hex')
}

export function verifyPassword(password, hash) {
  const salt = hash.split(':')[0]
  return timingSafeEqual(Buffer.from(hashPassword(password, salt)), Buffer.from(hash))
}
