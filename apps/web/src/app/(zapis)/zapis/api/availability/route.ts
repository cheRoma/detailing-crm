import { NextRequest, NextResponse } from 'next/server';
import { publicGetRaw, ZAPIS_SLUG } from '@/lib/public-api';

/** Free slots of an INSTANT service, through the API's own per-visitor limit. The API's status passes through. */
export async function GET(req: NextRequest) {
  const serviceId = req.nextUrl.searchParams.get('serviceId') ?? '';
  try {
    const res = await publicGetRaw(`/public/${ZAPIS_SLUG}/online-availability?serviceId=${encodeURIComponent(serviceId)}`);
    return NextResponse.json(await res.json().catch(() => ({})), { status: res.status });
  } catch {
    return NextResponse.json({ message: 'Не удалось получить расписание' }, { status: 502 });
  }
}
