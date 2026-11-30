import { prisma } from '../lib/prisma';
import { safeDecryptToken } from '../lib/crypto';

async function main() {
  const integration = await prisma.whatsAppIntegration.findFirst({
    where: { provider: 'META' }
  });
  if (!integration?.metaAccessToken) return;
  const token = safeDecryptToken(integration.metaAccessToken);
  const appId = integration.metaAppId;
  const appSecret = integration.metaAppSecret;

  console.log('App ID:', appId);
  // App Access Token is appId|appSecret
  const appToken = `${appId}|${appSecret}`;

  console.log('\n--- APP SUBSCRIPTIONS ---');
  const subRes = await fetch(`https://graph.facebook.com/v22.0/${appId}/subscriptions?access_token=${appToken}`);
  const subData = await subRes.json();
  console.log('App Subscriptions response:', JSON.stringify(subData, null, 2));

  console.log('\n--- WABA SUBSCRIBED APPS FIELDS ---');
  const wabaSubs = await fetch(`https://graph.facebook.com/v22.0/${integration.metaWabaId}/subscribed_apps`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const wabaSubsData = await wabaSubs.json();
  console.log('WABA Subscribed Apps:', JSON.stringify(wabaSubsData, null, 2));
}

main().catch(console.error).finally(() => prisma.$disconnect());
