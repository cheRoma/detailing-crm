import { NextRequest, NextResponse } from 'next/server';
import { publicGet, STUDIO_SLUG } from '@/lib/public-api';

/**
 * Proxy only: the Mini App's browser calls THIS origin (`/m/api/availability`), never the API
 * directly — the API is not public and `API_URL` only ever lives on the server.
 */
export async function GET(req: NextRequest) {
  const serviceId = req.nextUrl.searchParams.get('serviceId') ?? '';
  try {
    const data = await publicGet(`/public/${STUDIO_SLUG}/availability?serviceId=${encodeURIComponent(serviceId)}`);
    return NextResponse.json(data);
  } catch {
    // `publicGet` throws on any non-2xx upstream response and has no way to hand back the original
    // status/body (unlike `publicPost`, which returns the raw `Response` for exactly this reason) —
    // left uncaught, this surfaced as Next's generic unhandled-exception page instead of JSON the
    // Mini App's `fetch` could read. A clean 502 is honest about what happened: this route's own
    // upstream call failed, not the client's request.
    return NextResponse.json({ message: 'Не удалось получить расписание' }, { status: 502 });
  }
}
