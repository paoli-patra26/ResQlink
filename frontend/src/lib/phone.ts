/** Indian phone: optional +91 / 0 prefix and a 10-digit mobile starting 6-9, or a landline with its STD code (e.g. 080 2345 6789). */
export function validIndianPhone(v: string) {
  const digits = v.replace(/[\s().-]/g, '');
  if (/^(\+?91|0)?[6-9]\d{9}$/.test(digits)) return true;
  return /^0\d{9,10}$/.test(digits);
}
