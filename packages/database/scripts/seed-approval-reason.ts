import { PrismaClient } from '@prisma/client';

// Additive local setup. Never restore a grant after an administrator revokes it.
const prisma = new PrismaClient();
async function main() {
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (
    !['localhost', '127.0.0.1'].includes(url.hostname) ||
    url.port !== '5440' ||
    url.pathname !== '/nexus_ecm'
  )
    throw new Error('Expected local nexus_ecm database');
  await prisma.$transaction(async (tx) => {
    const key = 'work-approval:edit-reason';
    if (await tx.permission.findUnique({ where: { key } })) return;
    const grants = await tx.rolePermission.findMany({
      where: {
        permission: { key: { in: ['attendance-correction:update', 'leave:update'] } },
        scope: { in: ['BRANCH', 'ALL'] },
      },
      select: { roleId: true, scope: true },
    });
    const roles = new Map<string, 'BRANCH' | 'ALL'>();
    for (const grant of grants) {
      if (grant.scope === 'ALL' || !roles.has(grant.roleId))
        roles.set(grant.roleId, grant.scope === 'ALL' ? 'ALL' : 'BRANCH');
    }
    await tx.permission.create({
      data: {
        key,
        module: 'work-approval',
        description: 'Sửa nội dung phiếu duyệt',
        roles: {
          createMany: { data: Array.from(roles, ([roleId, scope]) => ({ roleId, scope })) },
        },
      },
    });
    console.log('Preserved role grants:', roles.size);
  });
}
main().finally(() => prisma.$disconnect());
