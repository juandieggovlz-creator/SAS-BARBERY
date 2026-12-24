import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { extractMotionConfigFromPage } from '@/lib/motion-presets'
import { extractBookingLinkConfig, sortBarbersByOrder } from '@/lib/booking-link-config'
import { parseBusinessDepositConfig } from '@/lib/booking/deposit-config'
import { getEffectiveSubscription } from '@/lib/commercial-permissions'
import { evaluateBusinessBookingReadiness } from '@/lib/sync/availability-engine'
import { parsePublicBusinessSlug } from '@/lib/public-slug'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug: rawSlug } = await context.params
    const { cleanSlug } = parsePublicBusinessSlug(rawSlug)

    if (!cleanSlug) {
      return NextResponse.json({ error: 'Negocio no encontrado' }, { status: 404 })
    }

    const businessInclude = {
      page: true,
      // Only use state flags; never load credentials for the public booking page.
      whatsAppIntegration: {
        select: { isEnabled: true, connectionStatus: true, provider: true, notifyOnConfirmation: true }
      },
      company: {
        select: {
          id: true,
          name: true
        }
      },
      barbers: {
        where: { status: 'ACTIVE' as const },
        select: {
          id: true,
          name: true,
          specialty: true,
          avatar: true
        },
        orderBy: { name: 'asc' as const }
      },
      services: {
        where: { isActive: true },
        select: {
          id: true,
          name: true,
          description: true,
          price: true,
          duration: true,
          category: true
        },
        orderBy: { category: 'asc' as const }
      }
    }

    let business = await prisma.business.findUnique({
      where: { slug: cleanSlug },
      include: businessInclude
    })

    // Fallback insensible a mayúsculas/minúsculas (ej. /b/Barberia-Tutumita)
    if (!business) {
      business = await prisma.business.findFirst({
        where: { slug: { equals: cleanSlug, mode: 'insensitive' } },
        include: businessInclude
      })
    }

    if (!business) {
      return NextResponse.json({ error: 'Negocio no encontrado' }, { status: 404 })
    }

    // Sedes hermanas de la misma empresa para navegación cruzada
    let siblingBranches: {
      id: string
      name: string
      slug: string
      address: string | null
      phone: string | null
      isMainBranch: boolean
    }[] = []

    if (business.companyId) {
      siblingBranches = await prisma.business.findMany({
        where: {
          companyId: business.companyId,
          status: 'ACTIVE',
          id: { not: business.id }
        },
        select: {
          id: true,
          name: true,
          slug: true,
          address: true,
          phone: true,
          isMainBranch: true
        },
        orderBy: [{ isMainBranch: 'desc' }, { name: 'asc' }]
      })
    }

    // Aislar la evaluación de suscripción y preparación operativa para que ningún fallo diagnóstico
    // pueda derribar ni convertir en error la página pública de la barbería.
    const [effectiveSub, readiness] = await Promise.all([
      getEffectiveSubscription(business.id).catch((subErr) => {
        console.warn('[Public Business API] Fallback en getEffectiveSubscription:', subErr)
        return {
          tier: business.status === 'TRIAL' ? 'TRIAL' : 'ACTIVE',
          permissions: { canUseWhatsApp: false, canUsePublicBooking: ['ACTIVE', 'TRIAL'].includes(business.status), canUseDeposits: false },
          isSandbox: false,
          isSuspended: ['SUSPENDED', 'CANCELLED'].includes(business.status),
          statusLabel: business.status,
        }
      }),
      evaluateBusinessBookingReadiness(business.id, { maxLookaheadDays: 7 }).catch((readinessErr) => {
        console.warn('[Public Business API] Fallback en evaluateBusinessBookingReadiness:', readinessErr)
        return {
          ready: true,
          primaryReasonCode: 'AVAILABLE' as const,
          clientMessage: '',
          ownerSummary: '',
          checks: [],
          issues: [],
          nextAvailableDate: null,
        }
      }),
    ])

    const depositConfig = parseBusinessDepositConfig(business)
    const depositsAvailable = Boolean(effectiveSub.permissions.canUseDeposits)
    const advancePaymentConfig = {
      enabled: depositsAvailable && depositConfig.depositEnabled,
      ...(depositsAvailable ? depositConfig.paymentMethods : {}),
    }

    const { whatsAppIntegration, ...publicBusiness } = business
    void whatsAppIntegration
    const canOfferWhatsApp = false
    const bookingLinkConfig = extractBookingLinkConfig(business.page, business)
    const sortedBarbers = sortBarbersByOrder(business.barbers, bookingLinkConfig.barberOrder)
    const enrichedServices = business.services.map((s) => ({
      ...s,
      imageUrl: bookingLinkConfig.serviceImages[s.id] || null,
    }))

    return NextResponse.json(
      {
        ...publicBusiness,
        barbers: sortedBarbers,
        services: enrichedServices,
        bookingLinkConfig,
        canOfferWhatsApp,
        effectiveSubscription: {
          tier: effectiveSub.tier,
          canUsePublicBooking: effectiveSub.permissions.canUsePublicBooking,
          isSandbox: effectiveSub.isSandbox,
          isSuspended: effectiveSub.isSuspended,
          statusLabel: effectiveSub.statusLabel
        },
        bookingReadiness: {
          ready: readiness.ready,
          code: readiness.primaryReasonCode,
          clientMessage: readiness.clientMessage,
          nextAvailableDate: readiness.nextAvailableDate,
        },
        depositInstructions: depositsAvailable ? depositConfig.cleanInstructions : null,
        advancePaymentConfig,
        page: business.page
          ? {
              ...business.page,
              advancePaymentConfig,
              ...extractMotionConfigFromPage(business.page),
            }
          : null,
        siblingBranches
      },
      {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate'
        }
      }
    )
  } catch (error) {
    console.error('Error fetching public business config:', error)
    return NextResponse.json({ error: 'Error al obtener la configuración' }, { status: 500 })
  }
}
