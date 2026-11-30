import { prisma } from '../lib/prisma';

async function main() {
  const metaMsgId = 'wamid.HBgMNTczMjQyMDYzMzkzFQIAERgSNEQ5NzIxMEYzQkRGQTY2MTJEAA==';
  const found = await prisma.whatsAppMessageLog.findFirst({
    where: {
      rawPayload: {
        path: ['metaMessageId'],
        equals: metaMsgId
      }
    }
  });
  console.log('FOUND BY Json Path:', found?.id);
}

main().catch(console.error).finally(() => prisma.$disconnect());
