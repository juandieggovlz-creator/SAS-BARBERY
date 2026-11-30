import { prisma } from '../lib/prisma';

async function main() {
  const auditLogs = await prisma.auditLog.findMany({
    where: {
      action: { contains: 'WHATSAPP' }
    },
    take: 10,
    orderBy: { createdAt: 'desc' }
  });
  console.log('Audit logs count:', auditLogs.length);
  for (const l of auditLogs) {
    console.log(JSON.stringify(l, null, 2));
  }
}

main().catch(console.error).finally(() => prisma.$disconnect());
