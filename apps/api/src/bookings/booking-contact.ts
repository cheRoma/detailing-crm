import { Prisma } from '@prisma/client';

type ClientContact = { id: string; name: string; phone: string; tgChatId: string | null };

/** Shared by web bookings and native Telegram contact delivery, including first-time clients. */
export function lockOnlinePhone(tx: Prisma.TransactionClient, orgId: string, phone: string) {
  return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`online-phone:${orgId}:${phone}`}))`;
}

/** The submitted phone is +7XXXXXXXXXX. Ignore legacy separators but keep a leading +: +82 is not a domestic 8. */
export function clientsOnPhone(db: Prisma.TransactionClient, orgId: string, phone: string, lock = false) {
  const local = phone.slice(2);
  return db.$queryRaw<ClientContact[]>`
    SELECT id, name, phone, tg_chat_id AS "tgChatId" FROM clients
    WHERE org_id = ${orgId}
      AND regexp_replace(phone, '[^+0-9]', '', 'g') IN (${phone}, ${local}, ${`7${local}`}, ${`8${local}`})
    ORDER BY id ${lock ? Prisma.sql`FOR SHARE` : Prisma.empty}`;
}

/** A legacy chat may be on several cards. Never pick one by row order. */
export async function linkedClient(db: Prisma.TransactionClient, orgId: string, chatId: string) {
  const rows = await db.client.findMany({
    where: { orgId, tgChatId: chatId },
    select: { id: true, phone: true },
    take: 2,
  });
  return rows.length === 1 ? rows[0] : null;
}
