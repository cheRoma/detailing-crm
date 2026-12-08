export type MediaKind = 'IMAGE' | 'VIDEO';
export type SniffedMime =
  | 'image/jpeg'
  | 'image/png'
  | 'image/webp'
  | 'image/heic'
  | 'video/mp4'
  | 'video/quicktime';

export interface SniffResult {
  mime: SniffedMime;
  kind: MediaKind;
}

/** ISO-BMFF brands. HEIC photos and MP4/MOV clips share the `ftyp` box; only the brand differs. */
const HEIC_BRANDS = ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'];
const MP4_BRANDS = ['isom', 'iso2', 'mp41', 'mp42', 'avc1', 'dash', 'mmp4'];

export function sniffMediaMime(buf: Buffer): SniffResult | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', kind: 'IMAGE' };
  }

  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG)) return { mime: 'image/png', kind: 'IMAGE' };

  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { mime: 'image/webp', kind: 'IMAGE' };
  }

  if (buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii');
    if (HEIC_BRANDS.includes(brand)) return { mime: 'image/heic', kind: 'IMAGE' };
    if (MP4_BRANDS.includes(brand)) return { mime: 'video/mp4', kind: 'VIDEO' };
    if (brand === 'qt  ') return { mime: 'video/quicktime', kind: 'VIDEO' }; // iPhone .mov
  }

  return null;
}
