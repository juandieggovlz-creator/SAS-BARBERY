import { prisma } from '../lib/prisma';
import { safeDecryptToken } from '../lib/crypto';

async function main() {
  const integration = await prisma.whatsAppIntegration.findFirst({
    where: { provider: 'META' }
  });

  if (!integration || !integration.metaAccessToken || !integration.metaPhoneNumberId || !integration.metaWabaId) {
    console.error('No valid integration found with token');
    return;
  }

  const token = safeDecryptToken(integration.metaAccessToken);
  console.log('Decrypted token available:', !!token);
  if (!token) return;

  const phoneId = integration.metaPhoneNumberId;
  const wabaId = integration.metaWabaId;

  console.log('\n--- 1. PHONE NUMBER DETAILS ---');
  const phoneRes = await fetch(`https://graph.facebook.com/v22.0/${phoneId}?fields=display_phone_number,verified_name,code_verification_status,quality_rating,platform_type,status`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const phoneData = await phoneRes.json();
  console.log('Phone Node response:', JSON.stringify(phoneData, null, 2));

  console.log('\n--- 2. WABA SUBSCRIBED APPS ---');
  const subsRes = await fetch(`https://graph.facebook.com/v22.0/${wabaId}/subscribed_apps`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const subsData = await subsRes.json();
  console.log('Subscribed apps response:', JSON.stringify(subsData, null, 2));

  console.log('\n--- 3. TEST SUBSCRIBING APP TO WABA ---');
  const postSubRes = await fetch(`https://graph.facebook.com/v22.0/${wabaId}/subscribed_apps`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` }
  });
  const postSubData = await postSubRes.json();
  console.log('POST Subscribed app result:', JSON.stringify(postSubData, null, 2));

  console.log('\n--- 4. TEST SENDING A TEMPLATE MESSAGE TO 573242063393 ---');
  const tplRes = await fetch(`https://graph.facebook.com/v22.0/${phoneId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '573242063393',
      type: 'template',
      template: {
        name: 'barberos_recordatorio_cita',
        language: { code: 'es' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: 'Juan Diego' },
              { type: 'text', text: 'Barbería Tutorial' },
              { type: 'text', text: 'Sede Principal' },
              { type: 'text', text: 'Viernes 5 de Diciembre' },
              { type: 'text', text: '10:00 AM' },
              { type: 'text', text: 'Carlos Barbero' },
              { type: 'text', text: 'Corte Clásico' },
              { type: 'text', text: 'BARB-12345' }
            ]
          },
          {
            type: 'button',
            sub_type: 'quick_reply',
            index: 0,
            parameters: [{ type: 'payload', payload: 'CONFIRM_TEST' }]
          },
          {
            type: 'button',
            sub_type: 'quick_reply',
            index: 1,
            parameters: [{ type: 'payload', payload: 'RESCHEDULE_TEST' }]
          },
          {
            type: 'button',
            sub_type: 'quick_reply',
            index: 2,
            parameters: [{ type: 'payload', payload: 'CANCEL_TEST' }]
          }
        ]
      }
    })
  });
  const tplData = await tplRes.json();
  console.log('Template Send result:', JSON.stringify(tplData, null, 2));

  console.log('\n--- 5. TEST SENDING DIRECT TEXT TO 573242063393 ---');
  const textRes = await fetch(`https://graph.facebook.com/v22.0/${phoneId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '573242063393',
      type: 'text',
      text: { body: 'Prueba directa de texto libre' }
    })
  });
  const textData = await textRes.json();
  console.log('Text Send result:', JSON.stringify(textData, null, 2));
}

main().catch(console.error).finally(() => prisma.$disconnect());
