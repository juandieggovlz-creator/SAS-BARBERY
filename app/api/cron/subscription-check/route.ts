import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { recordAuditLog } from '@/lib/audit'
import { sendSentinelNotification, notifySentinelSubscriptionExpiring } from '@/lib/telegram-sentinel'
import { getEffectiveSubscription } from '@/lib/commercial-permissions'

export const dynamic = 'force-dynamic'

/**
 * Cron Job Diario para Verificación de Vencimiento de Pruebas y Suscripciones SaaS
 * Compatible con Vercel Hobby (ejecución diaria 1 vez al día).
 * 
 * NOTA CRÍTICA: La seguridad y bloqueo de accesos NO dependen exclusivamente de este cron.
 * `getEffectiveSubscription` evalúa en tiempo real `Date.now() > endsAt`, garantizando
 * protección instantánea e inquebrantable.
 */
export async function GET(request: Request) {
  try {
    const authHeader = request.headers.get('authorization')
    const cronSecret = process.env.CRON_SECRET

    // Fail closed everywhere. A missing secret must never expose this state-changing endpoint.
    if (!cronSecret) {
      return NextResponse.json({ error: 'CRON_SECRET no está configurado en el servidor' }, { status: 500 })
    }
    if (authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    }

    const now = new Date()
    const in7Days = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)
    const in3Days = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000)
    const in1Day = new Date(now.getTime() + 1 * 24 * 60 * 60 * 1000)

    const allBusinesses = await prisma.business.findMany({
      where: {
        status: { in: ['ACTIVE', 'TRIAL'] }
      },
      include: {
        plan: true,
        users: { where: { role: 'OWNER' }, take: 1 }
      }
    })

    const results = {
      totalEvaluated: allBusinesses.length,
      expiringIn7Days: [] as string[],
      expiringIn3Days: [] as string[],
      expiringIn1Day: [] as string[],
      transitionedToSandbox: [] as string[]
    }

    for (const b of allBusinesses) {
      const sub = await getEffectiveSubscription(b.id)

      // 1. Caso: Expirado -> Transición transparente a Sandbox (cero borrado de datos)
      if (sub.isSandbox) {
        results.transitionedToSandbox.push(b.name)

        // Registrar aviso si no se ha registrado hoy
        await recordAuditLog({
          businessId: b.id,
          action: 'COMMERCIAL_SANDBOX_FALLBACK',
          entity: 'Business',
          entityId: b.id,
          details: {
            businessName: b.name,
            reason: 'Período comercial expirado sin pago activo. Degrada a Modo Sandbox sin pérdida de datos.'
          }
        }).catch(() => {})

        // Notificación al Super Admin sobre expiración a Sandbox
        try {
          await sendSentinelNotification({
            type: 'SUBSCRIPTION_EXPIRED_SANDBOX',
            priority: 'ALTA',
            title: `🛑 Suscripción Comercial Expirada: ${b.name}`,
            message:
              `<b>Barbería:</b> ${b.name} (<code>${b.slug}</code>)\n` +
              `<b>Plan:</b> ${sub.plan?.name || 'Trial/Básico'}\n` +
              `<b>Estado:</b> Pasó a Modo Sandbox (reservas online en pausa)\n` +
              `<b>Contacto:</b> ${b.phone || b.email || 'Sin contacto directo'}\n` +
              `<i>Oportunidad de contactar al cliente para reactivación de plan.</i>`,
            actionUrl: `https://sas-barbery.vercel.app/superadmin/businesses/${b.id}`,
            dedupKey: `sub_exp_sbx_${b.id}_${now.toISOString().slice(0, 10)}`
          })
        } catch (sentinelErr) {
          console.error('[Sentinel Expired Sandbox Alert Error]:', sentinelErr)
        }

        continue
      }

      // 2. Caso: Por expirar (AWAITED con deduplicación diaria)
      if (sub.expiresAt) {
        const remainingDays = sub.daysRemaining || 0

        if (remainingDays === 7 || remainingDays === 3 || remainingDays === 1) {
          if (remainingDays === 7) results.expiringIn7Days.push(b.name)
          if (remainingDays === 3) results.expiringIn3Days.push(b.name)
          if (remainingDays === 1) results.expiringIn1Day.push(b.name)

          try {
            await notifySentinelSubscriptionExpiring({
              businessId: b.id,
              businessName: b.name,
              businessSlug: b.slug,
              daysRemaining: remainingDays,
              planName: sub.plan.name,
              contact: b.phone || b.email || undefined
            })
          } catch (sentinelErr) {
            console.error(`[Sentinel Expiring ${remainingDays}d Alert Error]:`, sentinelErr)
          }
        }
      }
    }

    return NextResponse.json({
      success: true,
      timestamp: now.toISOString(),
      summary: results
    })
  } catch (error) {
    console.error('Subscription Check Cron Error:', error)
    return NextResponse.json({ error: 'Error al ejecutar verificación de suscripciones' }, { status: 500 })
  }
}
