const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function base32Encode(buf: Uint8Array): string {
  let bits = 0
  let val = 0
  let out = ''
  for (const b of buf) {
    val = (val << 8) | b
    bits += 8
    while (bits >= 5) {
      out += B32[(val >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31]
  return out
}

export function base32Decode(s: string): Uint8Array {
  let bits = 0
  let val = 0
  const out: number[] = []
  for (const c of s.replace(/=+$/, '').toUpperCase()) {
    const i = B32.indexOf(c)
    if (i < 0) continue
    val = (val << 5) | i
    bits += 5
    if (bits >= 8) {
      out.push((val >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return new Uint8Array(out)
}

function rotl(n: number, s: number): number {
  return (n << s) | (n >>> (32 - s))
}

function sha1(msg: Uint8Array): Uint8Array {
  const ml = msg.length
  const total = (((ml + 9 + 63) / 64) | 0) * 64
  const buf = new Uint8Array(total)
  buf.set(msg)
  buf[ml] = 0x80
  const dv = new DataView(buf.buffer)
  dv.setUint32(total - 8, Math.floor((ml * 8) / 2 ** 32), false)
  dv.setUint32(total - 4, (ml * 8) >>> 0, false)

  let h0 = 0x67452301
  let h1 = 0xefcdab89
  let h2 = 0x98badcfe
  let h3 = 0x10325476
  let h4 = 0xc3d2e1f0
  const w = new Uint32Array(80)

  for (let i = 0; i < total; i += 64) {
    for (let j = 0; j < 16; j++) w[j] = dv.getUint32(i + j * 4, false)
    for (let j = 16; j < 80; j++) w[j] = rotl(w[j - 3] ^ w[j - 8] ^ w[j - 14] ^ w[j - 16], 1)
    let a = h0, b = h1, c = h2, d = h3, e = h4
    for (let j = 0; j < 80; j++) {
      let f: number, k: number
      if (j < 20) {
        f = (b & c) | (~b & d)
        k = 0x5a827999
      } else if (j < 40) {
        f = b ^ c ^ d
        k = 0x6ed9eba1
      } else if (j < 60) {
        f = (b & c) | (b & d) | (c & d)
        k = 0x8f1bbcdc
      } else {
        f = b ^ c ^ d
        k = 0xca62c1d6
      }
      const temp = (rotl(a, 5) + f + e + k + w[j]) >>> 0
      e = d
      d = c
      c = rotl(b, 30) >>> 0
      b = a
      a = temp
    }
    h0 = (h0 + a) >>> 0
    h1 = (h1 + b) >>> 0
    h2 = (h2 + c) >>> 0
    h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0
  }

  const out = new Uint8Array(20)
  const outDv = new DataView(out.buffer)
  outDv.setUint32(0, h0, false)
  outDv.setUint32(4, h1, false)
  outDv.setUint32(8, h2, false)
  outDv.setUint32(12, h3, false)
  outDv.setUint32(16, h4, false)
  return out
}

function hmacSha1(key: Uint8Array, data: Uint8Array): Uint8Array {
  const k = key.length > 64 ? sha1(key) : key
  const ipad = new Uint8Array(64).fill(0x36)
  const opad = new Uint8Array(64).fill(0x5c)
  for (let i = 0; i < k.length; i++) {
    ipad[i] ^= k[i]
    opad[i] ^= k[i]
  }
  const inner = new Uint8Array(64 + data.length)
  inner.set(ipad)
  inner.set(data, 64)
  const ih = sha1(inner)
  const outer = new Uint8Array(64 + 20)
  outer.set(opad)
  outer.set(ih, 64)
  return sha1(outer)
}

export function totp(secret: string, step = Math.floor(Date.now() / 30000)): string {
  const buf = new Uint8Array(8)
  const dv = new DataView(buf.buffer)
  dv.setUint32(0, Math.floor(step / 2 ** 32), false)
  dv.setUint32(4, step >>> 0, false)
  const h = hmacSha1(base32Decode(secret), buf)
  const o = h[h.length - 1] & 15
  const code = (((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6
  return String(code).padStart(6, '0')
}

export function verifyTotp(secret: string, code: string): boolean {
  const s = Math.floor(Date.now() / 30000)
  return [s - 1, s, s + 1].some((x) => totp(secret, x) === code)
}

export function randomBase32Secret(bytes = 20): string {
  const buf = new Uint8Array(bytes)
  crypto.getRandomValues(buf)
  return base32Encode(buf)
}
