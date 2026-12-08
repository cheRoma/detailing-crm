const { PrismaClient } = require('@prisma/client');
const argon2 = require('argon2');

async function initialize(prisma) {
  const name = process.env.STUDIO_NAME.trim();
  const phone = process.env.OWNER_PHONE;
  const passwordHash = await argon2.hash(process.env.OWNER_PASSWORD);
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`LOCK TABLE orgs IN SHARE ROW EXCLUSIVE MODE`;
    if (await tx.org.count()) {
      throw new Error('В базе уже есть студия. Данные и пароль не изменены.');
    }
    const org = await tx.org.create({ data: { name, slug: 'studio' } });
    const branch = await tx.branch.create({ data: { orgId: org.id, name: 'Основной филиал', isDefault: true } });
    await tx.user.create({ data: { orgId: org.id, branchId: branch.id, name: 'Владелец', role: 'OWNER', phone, passwordHash } });
    await tx.post.create({ data: { orgId: org.id, branchId: branch.id, name: 'Пост 1' } });
  });
  console.log('Студия готова. Для входа используйте свой телефон и пароль.');
}

const prisma = new PrismaClient();
initialize(prisma).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
