export const isValidAddress = (network: string, a: string) => network === 'TRC20' ? /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(a) : /^0x[0-9a-fA-F]{40}$/.test(a)

// Indian payment identifiers
export const isValidUpi = (s: string) => /^[a-zA-Z0-9.\-_]{2,64}@[a-zA-Z][a-zA-Z0-9]{1,63}$/.test(s)
export const isValidIfsc = (s: string) => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(s)
export const isValidAccountNumber = (s: string) => /^\d{9,18}$/.test(s)
/** UPI UTRs are 12 digits; bank transfer references (IMPS/NEFT/RTGS) are 12–22 alphanumerics. */
export const isValidUtr = (s: string) => /^[A-Za-z0-9]{12,22}$/.test(s)
export const INR_METHODS = ['upi', 'bank'] as const
export type InrMethod = (typeof INR_METHODS)[number]
