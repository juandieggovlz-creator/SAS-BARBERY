import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { WhatsAppService } from '@/lib/whatsapp/whatsapp-service'
import { buildWhatsAppIdempotencyKey } from '@/lib/whatsapp/idempotency'
import { expireStaleHoldsForBusiness } from '@/lib/sync/availability-engine'

export const dynamic = 'force-dynamic'

/**
 * Cron job para:
 *  1. Liberar proactivamente reservas temporales de anticipo vencidas (`holdExpiresAt < now`).
 *  2. Despachar recordatorios automáticos de citas por WhatsApp (ej. 2 horas antes) con
 *     idempotencia atómica en PostgreSQL (`WA:REMINDER:${appt.id}:${appt.date.toISOString()}`),
 *     garantizando que las confirmaciones previas NO bloqueen el recordatorio y que las
 *     citas reprogramadas reciban un recordatorio actualizado a su nueva hora.
 */
export async function GET(request: Request) {
  try {
    const authHeader = request.headers.get('authorization')
    const cronSecret = process.env.CRON_SECRET

    if (!cronSecret) {
      return NextResponse.json({ error: 'CRON_SECRET no está configurado en el servidor' }, { status: 500 })
    }

    if (authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: 'No autorizado. Se requiere cabecera Authorization: Bearer <CRON_SECRET>' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const mode = searchParams.get('mode') // 'window' | 'daily'
    const now = new Date()

    // 1. Liberar proactivamente reservas temporales de anticipo vencidas en negocios con anticipo activo
    let totalExpiredHoldsReleased = 0
    try {
      const depositBusinesses = await prisma.business.findMany({
        where: { depositEnabled: true },
        select: { id: true },
      })
      for (const b of depositBusinesses) {
        totalExpiredHoldsReleased += await expireStaleHoldsForBusiness(b.id)
      }
    } catch (expErr) {
      console.warn('[Cron Reminders] Error liberando holds vencidos:', expErr)
    }

    // 2. Consultar integraciones de WhatsApp activas con recordatorios configurados (> 0 horas)
    const activeIntegrations = await prisma.whatsAppIntegration.findMany({
      where: {
        isEnabled: true,
        reminderHoursBefore: { gt: 0 },
      },
      select: {
        businessId: true,
        reminderHoursBefore: true,
        notifyOnReminder: true,
      },
    })

    if (activeIntegrations.length === 0) {
      return NextResponse.json({
        success: true,
        message: 'No hay negocios con recordatorios de WhatsApp activos',
        expiredHoldsReleased: totalExpiredHoldsReleased,
        processed: 0,
      })
    }

    const results = []
    let totalProcessed = 0

    for (const integration of activeIntegrations) {
      if (integration.notifyOnReminder === false) continue

      const hoursBefore = integration.reminderHoursBefore || 2

      let windowStart: Date
      let windowEnd: Date

      if (mode === 'daily') {
        windowStart = new Date(now.getTime() + 15 * 60 * 1000)
        windowEnd = new Date(now.getTime() + 24 * 60 * 60 * 1000)
      } else {
        const targetMs = now.getTime() + hoursBefore * 60 * 60 * 1000
        const marginMs = 20 * 60 * 1000
        windowStart = new Date(targetMs - marginMs)
        windowEnd = new Date(targetMs + marginMs)
      }

      // Regla estricta: NO enviar recordatorios a citas vencidas, canceladas, completadas ni holds de anticipo sin aprobar
      const upcomingAppointments = await prisma.appointment.findMany({
        where: {
          businessId: integration.businessId,
          date: {
            gt: now,
            gte: windowStart,
            lte: windowEnd,
          },
          status: { in: ['PENDING', 'CONFIRMED'] },
          OR: [
            { depositRequired: { lte: 0 } },
            { depositPaid: true },
          ],
          client: {
            whatsappConsent: true,
          },
        },
        include: {
          client: true,
        },
      })

      for (const appt of upcomingAppointments) {
        // Verificar pre-filtro rápido por clave única de recordatorio para ESTA fecha/hora exacta
        const reminderKey = buildWhatsAppIdempotencyKey('REMINDER', appt.id, appt.date.toISOString())
        const alreadyHandled = await prisma.whatsAppMessageLog.findUnique({
          where: { idempotencyKey: reminderKey },
          select: { status: true },
        })
        if (alreadyHandled && ['SENT', 'DELIVERED', 'READ'].includes(alreadyHandled.status)) {
          continue
        }

        totalProcessed++
        try {
          // `sendAppointmentReminder` adquiere el lock atómico único `reminderKey` en PostgreSQL
          const res = await WhatsAppService.sendAppointmentReminder(appt.id)
          results.push({
            appointmentId: appt.id,
            client: appt.client?.name,
            success: res.success,
            messageId: res.messageId,
            error: res.error,
          })
        } catch (e: unknown) {
          results.push({
            appointmentId: appt.id,
            client: appt.client?.name,
            success: false,
            error: e instanceof Error ? e.message : 'Error inesperado',
          })
        }
      }
    }

    return NextResponse.json({
      success: true,
      timestamp: now.toISOString(),
      mode: mode || 'window',
      expiredHoldsReleased: totalExpiredHoldsReleased,
      processed: totalProcessed,
      details: results,
    })
  } catch (err: unknown) {
    console.error('Error en cron de recordatorios:', err)
    return NextResponse.json({ error: 'Error procesando recordatorios' }, { status: 500 })
  }
}

export const POST = GET
