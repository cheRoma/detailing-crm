import { Prisma } from '@prisma/client';

/** Existing client details embedded in operations such as booking and order lookup. */
export const CLIENT_DETAILS_SELECT = {
  id: true,
  orgId: true,
  type: true,
  name: true,
  phone: true,
  tgChatId: true,
  companyInn: true,
  companyKpp: true,
  companyLegalName: true,
  companyLegalAddress: true,
  contactPerson: true,
  source: true,
  notes: true,
  createdAt: true,
} satisfies Prisma.ClientSelect;
