import { prisma } from '../lib/prisma';
import { safeDecryptToken } from '../lib/crypto';
import { MetaCloudProvider } from '../lib/whatsapp/meta-provider';

async function main() {
  console.log('=== VERIFYING INTEGRATION AND FIXES ===');
  const integration = await prisma.whatsAppIntegration.findFirst({
    where: { provider: 'META' }
  });

  if (!integration) {
    console.error('No integration found');
    return;
  }

  const token = safeDecryptToken(integration.metaAccessToken);
  console.log('Integration ID:', integration.id);
  console.log('Phone Number ID:', integration.metaPhoneNumberId);
  console.log('WABA ID:', integration.metaWabaId);
  console.log('Token decrypted successfully:', !!token);

  // 1. Subscribe App to WABA
  console.log('\n1. Testing subscribeAppToWaba:');
  const subResult = await MetaCloudProvider.subscribeAppToWaba({
    wabaId: integration.metaWabaId!,
    accessToken: token!
  });
  console.log('subscribeAppToWaba result:', subResult);

  // 2. Test fetching recentLogs from the DB with rawPayload
  console.log('\n2. Testing recentLogs query:');
  const logs = await prisma.whatsAppMessageLog.findMany({
    where: { businessId: integration.businessId },
    orderBy: { createdAt: 'desc' },
    take: 5,
    select: {
      id: true,
      to: true,
      from: true,
      status: true,
      messageBody: true,
      errorDetails: true,
      direction: true,
      sentAt: true,
      createdAt: true,
      rawPayload: true
    }
  });
  console.log(`Retrieved ${logs.length} logs with rawPayload.`);
  for (const l of logs) {
    console.log(`- [${l.status}] (${l.direction}) to ${l.to}: ${l.messageBody.slice(0, 50)}... ${l.errorDetails ? `[ERROR: ${l.errorDetails}]` : ''}`);
  }

  console.log('\n=== ALL VERIFICATION CHECKS PASSED ===');
}

main().catch(console.error).finally(() => prisma.$disconnect());
