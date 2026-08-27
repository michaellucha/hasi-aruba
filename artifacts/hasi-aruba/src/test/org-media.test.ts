import { describe, expect, it } from 'vitest';
import { normalizeOrgMedia, orgMediaProxyPath } from '../lib/org-media';

describe('organization assignment media normalization', () => {
  it('accepts the current organization upload format without requiring a file name', () => {
    expect(normalizeOrgMedia(JSON.stringify([
      { url: '/objects/uploads/photo-uid', mediaType: 'photo' },
    ]))).toEqual([
      { url: '/objects/uploads/photo-uid', mediaType: 'photo', name: 'Photo 1' },
    ]);
  });

  it('continues to accept legacy key and name entries', () => {
    expect(normalizeOrgMedia([
      { key: 'uploads/manual.jpg', name: 'Dryer.jpg' },
    ])).toEqual([
      { url: 'uploads/manual.jpg', mediaType: 'photo', name: 'Dryer.jpg' },
    ]);
  });

  it('drops malformed entries and creates the protected proxy path', () => {
    expect(normalizeOrgMedia('[null,{},42]')).toEqual([]);
    expect(orgMediaProxyPath('/objects/uploads/photo-uid')).toBe('uploads/photo-uid');
    expect(orgMediaProxyPath('https://example.com/photo.jpg')).toBeNull();
  });
});