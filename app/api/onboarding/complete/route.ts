import { NextResponse } from 'next/server'
import { getSession, createSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { DEFAULT_SCHEDULE, DayScheduleItem } from '@/lib/schedule'
import { barberNameKey, normalizeBarberName, normalizeInitialBarbers } from '@/lib/initial-barbers'
import { ensureOwnerCompanyStructure } from '@/lib/owner-company-structure'
import { createTrialEndDate, LEGACY_TRIAL_FALLBACK_DAYS } from '@/lib/trial-config'

export async function POST(request: Request) {
  try {
    const session = await getSession('OWNER')

    if (!session || !session.userId || !session.businessId) {
      return NextResponse.json({ error: 'No autorizado o sin negocio asociado.' }, { status: 401 })
    }

    const body = await request.json()
    const {
      businessName,
      department,
      city,
      address,
      phone,
      barbers, // string[] o { name: string }[]
      ownerWorksAsBarber,
      ownerBarberName,
      schedule, // DayScheduleItem[]
    } = body

    if (!businessName || !businessName.trim()) {
      return NextResponse.json({ error: 'El nombre de la barbería es obligatorio.' }, { status: 400 })
    }

    if (!department || !department.trim()) {
      return NextResponse.json({ error: 'El departamento es obligatorio.' }, { status: 400 })
    }

    if (!city || !city.trim()) {
      return NextResponse.json({ error: 'La ciudad es obligatoria.' }, { status: 400 })
    }

    const ownerAccount = ownerWorksAsBarber === true
      ? await prisma.user.findUnique({
          where: { id: session.userId },
          select: { name: true, phoneNumber: true },
        })
      : null
    const ownerName = normalizeBarberName(ownerBarberName) || normalizeBarberName(ownerAccount?.name)
    if (ownerWorksAsBarber === true && !ownerName) {
      return NextResponse.json({ error: 'Escribe el nombre del perfil profesional del propietario.' }, { status: 400 })
    }

    const cleanBizName = businessName.trim()
    const cleanDept = department.trim()
    const cleanCity = city.trim()
    const cleanAddress = address?.trim() || ''

    // Dirección completa formateada
    const fullAddress = [cleanAddress, cleanCity, cleanDept, 'Colombia']
      .filter(Boolean)
      .join(', ')

    // Generar un slug único basado en el nombre final del negocio
    let baseSlug = cleanBizName
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')

    if (!baseSlug) {
      baseSlug = `barberia-${Date.now().toString().slice(-4)}`
    }

    let finalSlug = baseSlug
    const existing = await prisma.business.findFirst({
      where: {
        slug: finalSlug,
        id: { not: session.businessId },
      },
    })
    if (existing) {
      finalSlug = `${baseSlug}-${Math.floor(100 + Math.random() * 900)}`
    }

    // Calcular la duración centralizada de prueba para nuevos registros.
    const now = new Date()
    const trialEndsAt = createTrialEndDate(now)

    const defaultPlan = await prisma.plan.findFirst({
      where: { isActive: true, slug: { contains: 'premium', mode: 'insensitive' } },
      orderBy: { price: 'desc' },
    }) ?? await prisma.plan.findFirst({ where: { isActive: true }, orderBy: { price: 'desc' } })
    const submittedBarbers = normalizeInitialBarbers(Array.isArray(barbers) ? barbers : [])
    const initialBarbers = normalizeInitialBarbers([
      ...(ownerWorksAsBarber === true && ownerName
        ? [{ name: ownerName, phone: ownerAccount?.phoneNumber || undefined, specialty: 'Barbero Profesional' }]
        : []),
      ...submittedBarbers,
    ])
    const currentBarbers = await prisma.barber.findMany({
      where: { businessId: session.businessId, status: { not: 'INACTIVE' } },
      select: { name: true },
    })
    const existingNameKeys = new Set(currentBarbers.map((barber) => barberNameKey(barber.name)))
    const newProfilesCount = initialBarbers.filter((profile) => !existingNameKeys.has(barberNameKey(profile.name))).length
    const initialBarberLimit = defaultPlan?.maxBarbers ?? 30
    if (currentBarbers.length + newProfilesCount > initialBarberLimit) {
      return NextResponse.json({ error: `La prueba permite hasta ${initialBarberLimit} perfiles profesionales.` }, { status: 400 })
    }

    // Transacción atómica para actualizar el negocio y crear barberos/servicios iniciales
    let companyId = session.companyId || null
    await prisma.$transaction(async (tx) => {
      const structure = await ensureOwnerCompanyStructure(tx, session.userId, session.businessId!)
      companyId = structure.companyId
      const currentBusiness = await tx.business.findUniqueOrThrow({
        where: { id: session.businessId! },
        select: { createdAt: true, trialEndsAt: true, status: true, planId: true },
      })
      const preservedTrialEnd = currentBusiness.trialEndsAt ?? (
        currentBusiness.status === 'TRIAL'
          ? new Date(currentBusiness.createdAt.getTime() + LEGACY_TRIAL_FALLBACK_DAYS * 24 * 60 * 60 * 1000)
          : trialEndsAt
      )
      const onboardingPlanId = structure.activeTrial || !currentBusiness.planId
        ? defaultPlan?.id ?? currentBusiness.planId
        : currentBusiness.planId

      // Completar onboarding conservando la fecha de prueba ya asignada.
      await tx.business.update({
        where: { id: session.businessId! },
        data: {
          name: cleanBizName,
          slug: finalSlug,
          address: fullAddress,
          phone: phone?.trim() || null,
          status: currentBusiness.status,
          onboardingCompleted: true,
          planId: onboardingPlanId,
          trialEndsAt: preservedTrialEnd,
          maxBarbers: defaultPlan?.maxBarbers || 30,
          maxClients: defaultPlan?.maxClients || 15000,
          maxAppointments: defaultPlan?.maxAppointments || 30000,
        },
      })
      await tx.company.update({
        where: { id: structure.companyId },
        data: {
          name: cleanBizName,
          ...(structure.activeTrial ? { maxBranches: 2 } : {}),
        },
      })

      // 2. Crear o actualizar BusinessPage (Página web pública)
      const hoursJson = schedule && Array.isArray(schedule) && schedule.length > 0
        ? JSON.stringify(schedule)
        : JSON.stringify(DEFAULT_SCHEDULE)

      const existingPage = await tx.businessPage.findUnique({
        where: { businessId: session.businessId! },
      })

      if (existingPage) {
        await tx.businessPage.update({
          where: { businessId: session.businessId! },
          data: {
            businessHours: hoursJson,
            coverTitle: `Bienvenido a ${cleanBizName}`,
            coverSubtitle: 'Reserva tu cita con nuestros profesionales y disfruta de una experiencia de barbería de primer nivel.',
          },
        })
      } else {
        await tx.businessPage.create({
          data: {
            businessId: session.businessId!,
            theme: 'ELEGANTE',
            primaryColor: '#09090b',
            accentColor: '#d4af37',
            businessHours: hoursJson,
            bannerUrl: '/imagenes/hero-cinematic-luxury.webp',
            coverTitle: `Bienvenido a ${cleanBizName}`,
            coverSubtitle: 'Reserva tu cita con nuestros profesionales y disfruta de una experiencia de barbería de primer nivel.',
          },
        })
      }

      // Crear perfiles profesionales sin cambiar el rol ni crear cuentas de acceso.
      const existingBarbers = await tx.barber.findMany({
        where: { businessId: session.businessId! },
        select: { name: true },
      })
      const existingNames = new Set(existingBarbers.map((barber) => barberNameKey(barber.name)))
      const scheduleList: DayScheduleItem[] = Array.isArray(schedule) && schedule.length > 0 ? schedule : DEFAULT_SCHEDULE

      for (const profile of initialBarbers) {
        if (existingNames.has(barberNameKey(profile.name))) continue
        const barber = await tx.barber.create({
          data: {
            name: profile.name,
            phone: profile.phone || null,
            businessId: session.businessId!,
            specialty: profile.specialty || 'Barbero Profesional',
            status: 'ACTIVE',
          },
        })
        await tx.barberSchedule.createMany({
          data: scheduleList.map((item) => ({
            barberId: barber.id,
            dayOfWeek: item.dayIndex,
            startTime: item.openTime || '08:00',
            endTime: item.closeTime || '20:00',
            isWorking: item.isOpen !== false,
          })),
        })
      }

      // 4. Crear servicios base si no existen
      const existingServicesCount = await tx.service.count({
        where: { businessId: session.businessId! },
      })

      if (existingServicesCount === 0) {
        const defaultServices = [
          { name: 'Corte Clásico', duration: 30, price: 30000 },
          { name: 'Barba & Toalla Caliente', duration: 25, price: 25000 },
          { name: 'Combo Corte + Barba', duration: 50, price: 50000 },
        ]

        for (const s of defaultServices) {
          await tx.service.create({
            data: {
              businessId: session.businessId!,
              name: s.name,
              duration: s.duration,
              price: s.price,
              isActive: true,
            },
          })
        }
      }
    }, { timeout: 15000 })

    // 5. Renovar la sesión del usuario con needsOnboarding = false
    await createSession(
      session.userId,
      'OWNER',
      null,
      session.businessId,
      session.originalOwnerId,
      session.superAdminId,
      false, // onboarding completado
      companyId
    )

    return NextResponse.json({
      success: true,
      redirectUrl: '/dashboard?welcome=google',
    })
  } catch (err: unknown) {
    console.error('[Onboarding Complete API] Error:', err)
    return NextResponse.json({ error: 'Error al finalizar la configuración.' }, { status: 500 })
  }
}
