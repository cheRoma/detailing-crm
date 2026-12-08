import { NextRequest, NextResponse } from 'next/server';
import { apiGetRaw } from '@/lib/api';

/**
 * Байты фотографии сотрудника — через СВОЙ origin.
 *
 * Подписанную ссылку браузеру отдавать нельзя: она указывает на `S3_ENDPOINT`, а в проде это
 * `http://minio:9000` — приватное имя docker-сети, которого в браузере не существует, и mixed
 * content на https-странице, даже если бы существовало. Это не рассуждение: тест показал, что
 * `<img>` рисуется, а `naturalWidth` остаётся нулём.
 *
 * Читает байты API (`GET /photos/:id/raw`) — он владеет хранилищем и знает про оба драйвера; здесь
 * только перенос через границу и проверка сессии по куке. Тот же приём, что у витрины мини-аппа.
 */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get('id') ?? '';
  if (!id) return NextResponse.json({ message: 'Not found' }, { status: 404 });

  const upstream = await apiGetRaw(`/photos/${encodeURIComponent(id)}/raw`);
  if (!upstream.ok) return NextResponse.json({ message: 'Not found' }, { status: upstream.status });

  return new NextResponse(await upstream.arrayBuffer(), {
    status: 200,
    headers: {
      'Content-Type': upstream.headers.get('content-type') ?? 'application/octet-stream',
      'Cache-Control': 'private, max-age=300',
    },
  });
}
