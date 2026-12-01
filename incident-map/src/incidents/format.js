const dateFmt = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const dateTimeFmt = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

export function formatDate(iso) {
  if (!iso) return 'Date not recorded';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 'Date not recorded' : dateFmt.format(d);
}

export function formatDateTime(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : `${dateTimeFmt.format(d)} IST`;
}

export function formatRadius(m) {
  if (!m) return null;
  return m >= 1000 ? `about ${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km` : `about ${Math.round(m / 50) * 50} m`;
}
