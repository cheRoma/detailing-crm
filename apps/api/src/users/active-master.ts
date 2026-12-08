import { Prisma } from '@prisma/client';

// One definition of «a master who can take online work»: used by the /zapis catalog and the services count.
export const ACTIVE_MASTER: Prisma.UserWhereInput = { active: true, role: 'MASTER' };
