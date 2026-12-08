import { NextRequest, NextResponse } from 'next/server';
import { publicGetRaw, STUDIO_SLUG } from '@/lib/public-api';

/**
 * Proxies one storefront photo's bytes through this project's own origin. `showcaseServices` hands
 * the Mini App a raw storage key (`imageKey`, mapped to this route's URL in `page.tsx`), never a
 * URL to the bucket itself — MinIO sits on a private docker hostname (`minio:9000`) that a visitor's
 * browser can never resolve, and would be mixed content on an https page even if it could. The API
 * container CAN reach it, so the actual read happens over there (`GET /public/:slug/image`) and this
 * route just relays the bytes and content-type back same-origin.
 *
 * Same key shape the API itself enforces (`SHOWCASE_KEY_RE` in public-showcase.controller.ts) —
 * checked again here, defense in depth, so a malformed key 404s before this route even calls out.
 */
const SHOWCASE_KEY_RE = /^showcase\/[A-Za-z0-9._-]+$/;

export async function GET(req: NextRequest) {
  const key = req.nextUrl.searchParams.get('key') ?? '';
  if (!SHOWCASE_KEY_RE.test(key)) {
    return NextResponse.json({ message: 'Image not found' }, { status: 404 });
  }

  try {
    const upstream = await publicGetRaw(`/public/${STUDIO_SLUG}/image?key=${encodeURIComponent(key)}`);
    if (!upstream.ok) {
      return NextResponse.json({ message: 'Image not found' }, { status: 404 });
    }
    const body = await upstream.arrayBuffer();
    return new NextResponse(body, {
      status: 200,
      headers: {
        'Content-Type': upstream.headers.get('content-type') ?? 'application/octet-stream',
        // The API already stamps this; repeated here since this route (not the API) is the one a
        // browser actually talks to and caches against.
        'Cache-Control': 'public, max-age=86400, immutable',
      },
    });
  } catch {
    return NextResponse.json({ message: 'Image not found' }, { status: 404 });
  }
}
