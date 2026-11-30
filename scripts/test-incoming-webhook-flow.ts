import { prisma } from '../lib/prisma';
import { WhatsAppConversationEngine } from '../lib/whatsapp/conversation-engine';

async function main() {
  const phoneNumberId = '1478595075329006';
  const integration = await prisma.whatsAppIntegration.findFirst({
    where: { metaPhoneNumberId: phoneNumberId },
    include: { business: true }
  });

  console.log('Integration found:', {
    id: integration?.id,
    businessId: integration?.businessId,
    businessName: integration?.business?.name,
    botEnabled: integration?.botEnabled,
    isEnabled: integration?.isEnabled
  });

  if (!integration) return;

  const result = await WhatsAppConversationEngine.handleMessage({
    from: '573242063393',
    text: 'Hola',
    businessId: integration.businessId,
    messageId: 'wamid.TEST_INCOMING_001',
    senderName: 'Juan Diego'
  });

  console.log('Conversation Engine Result:', result);
}

main().catch(console.error).finally(() => prisma.$disconnect());
