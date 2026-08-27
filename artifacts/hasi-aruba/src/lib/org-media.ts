export interface OrgMediaAttachment {
  url: string;
  mediaType: 'photo' | 'video';
  name: string;
}

function inferredMediaType(url: string): OrgMediaAttachment['mediaType'] {
  return /\.(mp4|mov|webm|m4v)(?:$|[?#])/i.test(url) ? 'video' : 'photo';
}

export function normalizeOrgMedia(value: unknown): OrgMediaAttachment[] {
  let entries: unknown = value;
  if (typeof entries === 'string') {
    try {
      entries = JSON.parse(entries);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(entries)) return [];

  return entries.flatMap((entry, index) => {
    if (typeof entry === 'string' && entry.trim()) {
      const url = entry.trim();
      const mediaType = inferredMediaType(url);
      return [{ url, mediaType, name: `${mediaType === 'video' ? 'Video' : 'Photo'} ${index + 1}` }];
    }
    if (!entry || typeof entry !== 'object') return [];

    const record = entry as Record<string, unknown>;
    const rawUrl = typeof record.url === 'string'
      ? record.url
      : typeof record.key === 'string'
        ? record.key
        : null;
    if (!rawUrl?.trim()) return [];

    const url = rawUrl.trim();
    const mediaType = record.mediaType === 'video' || record.mediaType === 'photo'
      ? record.mediaType
      : inferredMediaType(url);
    const name = typeof record.name === 'string' && record.name.trim()
      ? record.name.trim()
      : `${mediaType === 'video' ? 'Video' : 'Photo'} ${index + 1}`;
    return [{ url, mediaType, name }];
  });
}

export function orgMediaProxyPath(url: string): string | null {
  if (/^https?:\/\//i.test(url)) return null;
  return url.replace(/^\/?objects\//, '').replace(/^\/+/, '');
}