import { NextRequest, NextResponse } from 'next/server';
import { GET as relayPhoto } from '../staff-photo/route';

/**
 * Байты фото позиции склада — через свой origin, тем же переносом, что у фото сотрудника (там и
 * причина: подписанная ссылка ведёт на приватное имя хранилища). Проверку прав делает API
 * (`GET /photos/:id/raw` пускает к фото позиции все роли), здесь только перенос — поэтому тот же
 * обработчик, а не копия.
 *
 * Id проверяется ДО похода в API: у фото он cuid (`@default(cuid())`), и всё, что на него не похоже,
 * — не фото, а попытка подставить в путь что-то своё. Такому сразу 404.
 */
const PHOTO_ID = /^[a-z0-9]{20,40}$/i;

export async function GET(req: NextRequest) {
  if (!PHOTO_ID.test(req.nextUrl.searchParams.get('id') ?? '')) {
    return NextResponse.json({ message: 'Not found' }, { status: 404 });
  }
  return relayPhoto(req);
}
