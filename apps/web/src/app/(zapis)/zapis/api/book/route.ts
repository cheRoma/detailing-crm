import { NextRequest, NextResponse } from 'next/server';
import { publicPostJson, ZAPIS_SLUG } from '@/lib/public-api';

/** The booking itself. Status and coded body (409 SLOT_TAKEN with `alternatives`) pass through untouched. */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ message: 'Пустой запрос' }, { status: 400 });
  try {
    const res = await publicPostJson(`/public/${ZAPIS_SLUG}/online-bookings`, body);
    return NextResponse.json(await res.json().catch(() => ({})), { status: res.status });
  } catch {
    return NextResponse.json({ message: 'Нет связи со студией' }, { status: 502 });
  }
}
