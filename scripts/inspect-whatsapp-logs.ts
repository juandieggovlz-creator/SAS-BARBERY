import { prisma } from '../lib/prisma';

async function main() {
  const integrations = await prisma.whatsAppIntegration.findMany({
    orderBy: { updatedAt: 'desc' }
  });
  console.log('=== FULL DETAILS OF CONNECTED INTEGRATION ===');
  const fullIt = await prisma.whatsAppIntegration.findFirst({
    where: { provider: 'META' }
  });
  console.log(JSON.stringify({
    ...fullIt,
    metaAccessToken: fullIt?.metaAccessToken ? `[EXISTS len=${fullIt.metaAccessToken.length}]` : null
  }, null, 2));

  console.log('\n=== RECENT WHATSAPP MESSAGE LOGS (RAW LAST 5) ===');
  const logs = await prisma.whatsAppMessageLog.findMany({
    take: 5,
    orderBy: { createdAt: 'desc' }
  });
  console.log('Total logs found:', logs.length);
  for (const log of logs) {
    console.log(JSON.stringify(log, null, 2));
  }

  console.log('\n=== RECENT CONVERSATIONS (LAST 5) ===');
  const convs = await prisma.whatsAppConversation.findMany({
    take: 5,
    orderBy: { updatedAt: 'desc' }
  });
  console.log('Total conversations found:', convs.length);
  for (const c of convs) {
    console.log(JSON.stringify({
      id: c.id,
      businessId: c.businessId,
      customerPhone: c.customerPhone,
      state: c.state,
      isBotActive: c.isBotActive,
      lastActivityAt: c.lastActivityAt,
      lastCustomerMessageAt: c.lastCustomerMessageAt
    }, null, 2));
  }
}

main().catch(console.error).finally(() => prisma.$disconnect());
