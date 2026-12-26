export function catchAllSegments(req, prefix) {
  const raw = req.query?.path;
  if (Array.isArray(raw) && raw.length) {
    return raw.map(String).flatMap(value => value.split('/')).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.length) return raw.split('/').filter(Boolean);

  const pathname = String(req.url || '').split('?')[0];
  const marker = '/' + prefix + '/';
  const at = pathname.lastIndexOf(marker);
  if (at < 0) return [];
  return pathname.slice(at + marker.length).split('/').filter(Boolean).map(segment => {
    try { return decodeURIComponent(segment); } catch { return segment; }
  });
}
