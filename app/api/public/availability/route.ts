import { NextResponse } from 'next/server'
import {
  diagnoseSlotAvailability,
  findNextAvailableDates,
} from '@/lib/sync/availability-engine'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * GET /api/public/availability
 * Devuelve los turnos disponibles en tiempo real desde la BD junto con diagnósticos granulares
 * y la próxima fecha disponible verificada cuando el día consultado no tiene cupos.
 */
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const businessId = searchParams.get('businessId')
    const serviceId = searchParams.get('serviceId')
    const barberId = searchParams.get('barberId')
    const dateStr = searchParams.get('date')
    const durationParam = searchParams.get('duration')
    const customDurationMinutes = durationParam ? parseInt(durationParam, 10) : undefined

    if (!businessId || !serviceId || !dateStr) {
      return NextResponse.json(
        { error: 'Faltan parámetros requeridos (businessId, serviceId, date)' },
        { status: 400 }
      )
    }

    const diagnostic = await diagnoseSlotAvailability({
      businessId,
      serviceId,
      dateStr,
      barberId: barberId || null,
      customDurationMinutes,
    })

    let nextAvailableDate = null
    if (diagnostic.slots.length === 0 && !diagnostic.isConfigurationIssue) {
      const nextSearch = await findNextAvailableDates({
        businessId,
        serviceId,
        barberId: barberId || null,
        customDurationMinutes,
        maxResults: 1,
        maxLookaheadDays: 14,
        excludeDateStr: dateStr,
      })
      nextAvailableDate = nextSearch.dates[0] || null
    }

    return NextResponse.json(
      {
        slots: diagnostic.webSlots,
        allSlots: diagnostic.allSlots || [],
        diagnostic: {
          code: diagnostic.code,
          isConfigurationIssue: diagnostic.isConfigurationIssue,
          clientMessage: diagnostic.clientMessage,
          nextAvailableDate,
        },
        meta: {
          businessId,
          serviceId,
          dateStr,
          barberId: barberId || null,
          duration: customDurationMinutes,
          totalSlots: diagnostic.webSlots.length,
          fetchedAt: new Date().toISOString(),
        },
      },
      {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        },
      }
    )
  } catch (error: unknown) {
    console.error('Availability API Error:', error)
    return NextResponse.json({ error: 'Error al calcular disponibilidad' }, { status: 500 })
  }
}
