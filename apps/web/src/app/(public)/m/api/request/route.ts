/** Already-open copies of the old form display the `message` string on a non-success status. */
export function POST() {
  return Response.json(
    { message: 'Форма записи обновилась. Откройте «Записаться» в боте ещё раз.' },
    { status: 410, headers: { 'Cache-Control': 'no-store' } },
  );
}
