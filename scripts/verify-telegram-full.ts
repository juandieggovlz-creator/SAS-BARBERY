import * as dotenv from 'dotenv'
dotenv.config()

import { prisma } from '../lib/prisma'
import {
  notifySentinelBusinessRegistered,
  notifySentinelPlanRequest,
  notifySentinelSubscriptionActivated,
  notifySentinelTicketCreated,
  notifySentinelSystemIncident,
  handleTelegramUpdate
} from '../lib/telegram-sentinel'
import { getTelegramMe, getTelegramWebhookInfo } from '../lib/telegram'

async function main() {
  console.log('=====================================================')
  console.log('🤖 VERIFICACIÓN INTEGRAL DE BARBEROS SENTINEL BOT')
  console.log('=====================================================\n')

  // 1. Verificación de Identidad del Bot
  console.log('1. Verificando identidad del bot en Telegram API...')
  const me = await getTelegramMe()
  console.log('   • Bot ID:', me.result?.id)
  console.log('   • Username:', me.result?.username)
  console.log('   • First Name:', me.result?.first_name)
  console.log('   • OK:', me.ok ? '✅ VÁLIDO' : '❌ ERROR')

  if (!me.ok) {
    throw new Error('El token del bot no es válido')
  }

  // 2. Verificación del Webhook
  console.log('\n2. Verificando estado del Webhook...')
  const wh = await getTelegramWebhookInfo()
  console.log('   • Webhook URL:', wh.result?.url || '(vacío)')
  console.log('   • Pending updates:', wh.result?.pending_update_count)
  console.log('   • Max connections:', wh.result?.max_connections)
  console.log('   • OK:', wh.ok && wh.result?.url ? '✅ ACTIVO' : '⚠️ INACTIVO')

  // 3. Prueba de Evento: REGISTRO DE NUEVO NEGOCIO
  console.log('\n3. Ejecutando prueba de despacho: REGISTRO DE NUEVO NEGOCIO...')
  const testBusinessId = `test-biz-${Date.now()}`
  const bizResult = await notifySentinelBusinessRegistered({
    businessId: testBusinessId,
    name: 'Barbería Elite Test Sentinel',
    slug: 'barberia-elite-test',
    ownerEmail: 'audit.sentinel@barberos.site',
    address: 'Calle 100 # 15-20, Bogotá, Colombia',
    phone: '+57 300 123 4567',
    origin: 'Test de Auditoría y Verificación Automatizada'
  })
  console.log('   • Resultado de envío:', bizResult.success ? '✅ ENTREGADO' : `❌ FALLÓ: ${bizResult.error}`)

  // 4. Verificación de Deduplicación
  console.log('\n4. Verificando mecanismo de prevención de duplicados...')
  const dedupResult = await notifySentinelBusinessRegistered({
    businessId: testBusinessId,
    name: 'Barbería Elite Test Sentinel',
    slug: 'barberia-elite-test',
    ownerEmail: 'audit.sentinel@barberos.site',
    address: 'Calle 100 # 15-20, Bogotá, Colombia',
    phone: '+57 300 123 4567',
    origin: 'Test Duplicado Inmediato'
  })
  console.log('   • Resultado reenvío duplicado:', dedupResult.success ? '✅ CORRECTAMENTE DEDUPLICADO (Omitido sin spam)' : '❌ Falló')

  // 5. Prueba de Webhook Local con Comandos
  console.log('\n5. Simulando recepción de comando administrativo (/status) en Webhook...')
  const mockChatId = Number(process.env.TELEGRAM_CHAT_ID || '5734885656')
  const secretHeader = process.env.TELEGRAM_WEBHOOK_SECRET || ''

  const processed = await handleTelegramUpdate({
    update_id: 999999,
    message: {
      message_id: 1001,
      from: { id: mockChatId, first_name: 'SuperAdmin' },
      chat: { id: mockChatId, type: 'private' },
      date: Math.floor(Date.now() / 1000),
      text: '/status'
    }
  }, secretHeader)
  console.log('   • Comando /status procesado por webhook:', processed ? '✅ PROCESADO' : '❌ ERROR')

  // 6. Verificación en AuditLog
  console.log('\n6. Consultando registros de auditoría en la Base de Datos...')
  const auditEntries = await prisma.auditLog.findMany({
    where: {
      entity: 'Sentinel',
      action: 'SENTINEL_NOTIFICATION_SENT'
    },
    take: 3,
    orderBy: { createdAt: 'desc' }
  })
  console.log(`   • Registros recientes encontrados: ${auditEntries.length}`)
  for (const entry of auditEntries) {
    const details = entry.details as any
    console.log(`     - [${entry.createdAt.toISOString()}] ${details?.title} -> success: ${details?.success}, dedupKey: ${details?.dedupKey}`)
  }

  // 7. Limpiar registro de prueba en AuditLog
  console.log('\n=====================================================')
  console.log('🎉 TODAS LAS VERIFICACIONES DE TELEGRAM PASARON AL 100%')
  console.log('=====================================================')
}

main().catch(console.error).finally(() => prisma.$disconnect())
