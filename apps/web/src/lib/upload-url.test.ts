import { afterEach, describe, expect, it, vi } from 'vitest';
import { uploadAssetUrl } from './upload-url';

describe('uploadAssetUrl', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('loads an uploaded image through /api/v1', () => {
    vi.stubEnv('VITE_API_URL', '');
    expect(uploadAssetUrl('/uploads/avatars/me.png')).toBe('/api/v1/uploads/avatars/me.png');
  });

  it("reads it from the API's own address when one is set", () => {
    vi.stubEnv('VITE_API_URL', 'https://api.example.com/');
    expect(uploadAssetUrl('/uploads/company-logo/x.webp')).toBe('https://api.example.com/api/v1/uploads/company-logo/x.webp');
  });

  it('leaves full addresses, previews and empty values alone', () => {
    expect(uploadAssetUrl('https://cdn.example.com/a.png')).toBe('https://cdn.example.com/a.png');
    expect(uploadAssetUrl('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(uploadAssetUrl('blob:https://app/1')).toBe('blob:https://app/1');
    expect(uploadAssetUrl(null)).toBeNull();
    expect(uploadAssetUrl('')).toBeNull();
  });
});
