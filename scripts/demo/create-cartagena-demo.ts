import 'dotenv/config'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { prisma } from '@/lib/prisma'
import { createCentralizedBooking, validateAppointmentStatusTransition } from '@/lib/booking/booking-engine'
import { ensurePaymentForAppointment } from '@/lib/payments'

const DEV_HOST = 'ep-bold-star-blbckn7u-pooler.c-17.us-east-1.aws.neon.tech'
const SLUG = 'barberos-demo-cartagena'
const OWNER_EMAIL = 'demo.propietario@barberos-demo.local'
const BARBER_EMAIL = 'demo.barbero@barberos-demo.local'

const clientNames = [
  'Carlos Mendoza', 'Andrés Herrera', 'Juan Camilo Torres', 'Luis Felipe Rojas', 'Diego Ramírez',
  'Sebastián Castro', 'Nicolás Gómez', 'Mateo Cárdenas', 'Santiago Díaz', 'David Martínez',
  'Miguel Ángel Ruiz', 'Daniel Pineda', 'Felipe Álvarez', 'Julián Pérez', 'Esteban Vargas',
  'Samuel Ospina', 'Tomás Benítez', 'Alejandro Acosta', 'Juan Esteban Gil', 'Cristian Molina',
  'Manuel Cabrera', 'José Miguel León', 'Gabriel Fuentes', 'Ricardo Salas', 'Iván Villalba',
  'Emilio Navarro', 'Pablo Rodríguez', 'Camilo Mejía', 'Kevin Ortiz', 'Óscar Parra',
  'Brayan Mercado', 'Jorge Rincón', 'Ángel Barrios', 'Roberto Sierra', 'Carlos Andrés Peña',
  'Mauricio Lozano', 'Andrés Felipe Lara', 'Juan Pablo Guerra', 'Fabián Cervantes', 'Mario Rojas',
  'Héctor Suárez', 'Leonardo Flórez', 'Rafael Martínez', 'Simón Pacheco', 'Edwin Franco',
  'Alonso Buelvas', 'Emanuel Contreras', 'Jaime Padilla', 'Sergio Valdés', 'Víctor Ariza',
]

const serviceCatalog = [
  { name: 'Corte clásico', category: 'Cortes', duration: 40, price: 38000 },
  { name: 'Fade caribeño', category: 'Cortes', duration: 50, price: 48000 },
  { name: 'Corte y barba', category: 'Combos', duration: 70, price: 68000 },
  { name: 'Arreglo de barba', category: 'Barba', duration: 35, price: 32000 },
  { name: 'Corte infantil', category: 'Cortes', duration: 35, price: 30000 },
  { name: 'Perfilado y cejas', category: 'Detalles', duration: 20, price: 18000 },
]

function colombiaDate(daysAgo: number, hour: number) {
  const date = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000)
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date)
  const get = (type: string) => Number(parts.find(part => part.type === type)?.value)
  return new Date(Date.UTC(get('year'), get('month') - 1, get('day'), hour + 5, 0, 0))
}

async function finishExistingDemo(businessId: string) {
  const business = await prisma.business.findUniqueOrThrow({ where: { id: businessId } })
  const [barbers, services, clients, appointmentCount] = await Promise.all([
    prisma.barber.findMany({ where: { businessId }, orderBy: { createdAt: 'asc' } }),
    prisma.service.findMany({ where: { businessId }, orderBy: { name: 'asc' } }),
    prisma.client.findMany({ where: { businessId }, orderBy: { createdAt: 'asc' } }),
    prisma.appointment.count({ where: { businessId } }),
  ])
  assert.deepEqual([barbers.length, services.length, clients.length, appointmentCount], [4, 6, 50, 120], 'Existing demo data must be intact before resume')

  const owner = await prisma.user.findUniqueOrThrow({ where: { email: OWNER_EMAIL } })
  const demoBarberUser = await prisma.user.findUniqueOrThrow({ where: { email: BARBER_EMAIL } })
  assert.equal(owner.businessId, businessId)
  assert.equal(owner.role, 'OWNER')
  assert.equal(demoBarberUser.businessId, businessId)
  assert.equal(demoBarberUser.role, 'BARBER')
  assert.ok(demoBarberUser.barberId)

  const ownerPassword = randomBytes(24).toString('base64url')
  const barberPassword = randomBytes(24).toString('base64url')
  await Promise.all([
    prisma.user.update({ where: { id: owner.id }, data: { password: await bcrypt.hash(ownerPassword, 12), isActive: true, emailVerified: true } }),
    prisma.user.update({ where: { id: demoBarberUser.id }, data: { password: await bcrypt.hash(barberPassword, 12), isActive: true, emailVerified: true } }),
  ])

  const pushSubscriptions = await prisma.pushSubscription.count({ where: { userId: { in: [owner.id, demoBarberUser.id] } } })
  assert.equal(pushSubscriptions, 0, 'Demo accounts must have no push subscriptions before the booking test')

  const booking = await createCentralizedBooking({
    businessId,
    serviceId: services[1].id,
    barberId: barbers[0].id,
    date: colombiaDate(-1, 11),
    clientId: clients[0].id,
    clientName: clients[0].name,
    clientPhone: clients[0].phone,
    source: 'PUBLIC_WEB',
    whatsappConsent: false,
  })
  assert.equal(validateAppointmentStatusTransition('PENDING', 'CONFIRMED').valid, true)
  await prisma.appointment.update({ where: { id: booking.appointment.id }, data: { status: 'CONFIRMED' } })
  // The dispatcher has no external endpoints. Remove the in-app test notice after it settles.
  await new Promise(resolve => setTimeout(resolve, 1200))
  await prisma.appNotification.deleteMany({ where: { appointmentId: booking.appointment.id } })

  const [paidPayments, expenses, completed] = await Promise.all([
    prisma.payment.findMany({ where: { businessId, status: { in: ['PAID', 'COMPLETED', 'PARTIAL', 'REFUNDED'] } } }),
    prisma.expense.findMany({ where: { businessId } }),
    prisma.appointment.findMany({ where: { businessId, status: 'COMPLETED' }, include: { service: true } }),
  ])
  const totalRevenue = paidPayments.reduce((sum, payment) => sum + Number(payment.amount), 0)
  const totalExpenses = expenses.reduce((sum, expense) => sum + Number(expense.amount), 0)
  const totalCash = paidPayments.filter(payment => payment.method === 'CASH').reduce((sum, payment) => sum + Number(payment.amount), 0)
  const totalTransfer = paidPayments.filter(payment => payment.method === 'TRANSFER').reduce((sum, payment) => sum + Number(payment.amount), 0)
  const totalCard = paidPayments.filter(payment => payment.method === 'CARD').reduce((sum, payment) => sum + Number(payment.amount), 0)
  const expensesCash = expenses.filter(expense => expense.paymentMethod === 'CASH').reduce((sum, expense) => sum + Number(expense.amount), 0)
  const expensesDigital = totalExpenses - expensesCash
  const barberById = new Map(barbers.map(barber => [barber.id, barber]))
  const commissions = completed.reduce((sum, appointment) => sum + Number(appointment.service.price) * (barberById.get(appointment.barberId)?.commission ?? 0) / 100, 0)
  assert.ok(totalRevenue > 0 && totalExpenses > 0 && commissions > 0)

  await prisma.cashClose.create({
    data: {
      businessId, closedById: owner.id, periodFrom: colombiaDate(30, 0), periodTo: new Date(),
      periodLabel: 'Últimos 30 días · demo', totalCash, totalTransfer, totalCard, totalReceived: totalRevenue,
      expensesCash, expensesDigital, totalExpenses, cashExpected: totalCash - expensesCash,
      cashCounted: totalCash - expensesCash, cashDifference: 0,
      observations: 'Cierre de demostración conciliado con pagos y gastos registrados.',
    },
  })

  const [paymentSum, expenseSum] = await Promise.all([
    prisma.payment.aggregate({ where: { businessId, status: { in: ['PAID', 'COMPLETED', 'PARTIAL', 'REFUNDED'] } }, _sum: { amount: true } }),
    prisma.expense.aggregate({ where: { businessId }, _sum: { amount: true } }),
  ])
  assert.equal(Number(paymentSum._sum.amount), totalRevenue)
  assert.equal(Number(expenseSum._sum.amount), totalExpenses)
  console.log(JSON.stringify({
    result: 'Cartagena demo created and retained',
    business: { id: business.id, name: business.name, slug: business.slug },
    counts: { barbers: barbers.length, services: services.length, clients: clients.length, appointments: appointmentCount + 1, paidPayments: paidPayments.length, expenses: expenses.length },
    financialsCOP: { revenue: totalRevenue, expenses: totalExpenses, commissions: Math.round(commissions), netAfterCommissionsAndExpenses: Math.round(totalRevenue - totalExpenses - commissions) },
    access: { ownerEmail: OWNER_EMAIL, ownerPassword, barberEmail: BARBER_EMAIL, barberPassword },
    publicReservation: { appointmentId: booking.appointment.id, reservationCode: booking.appointment.reservationCode, status: 'CONFIRMED', whatsappConsent: false },
  }))
}

async function run() {
  const connection = process.env.DATABASE_URL
  assert.ok(connection, 'DATABASE_URL is required')
  assert.equal(new URL(connection).hostname, DEV_HOST, 'Only Neon Development is permitted')
  const [database] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`
  assert.equal(database.name, 'neondb')

  const existingBusiness = await prisma.business.findUnique({ where: { slug: SLUG }, select: { id: true } })
  if (existingBusiness) {
    try {
      await finishExistingDemo(existingBusiness.id)
    } finally {
      await prisma.$disconnect()
    }
    return
  }

  const plan = await prisma.plan.findUnique({ where: { slug: 'plan-premium' } })
  assert.ok(plan, 'Premium plan missing from Development')
  assert.ok(plan.maxBarbers >= 4 && plan.maxClients >= 50 && plan.maxAppointments >= 121)

  const ownerPassword = randomBytes(24).toString('base64url')
  const barberPassword = randomBytes(24).toString('base64url')
  const passwordHashCost = 12

  try {
    const business = await prisma.business.create({
      data: {
        name: 'Barbería Caribe Cartagena',
        slug: SLUG,
        address: 'Bocagrande, Cartagena de Indias, Bolívar',
        description: 'Barbería contemporánea inspirada en el estilo y la energía del Caribe colombiano.',
        timezone: 'America/Bogota',
        status: 'ACTIVE',
        onboardingCompleted: true,
        planId: plan.id,
        subscriptionEndsAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
        maxBarbers: plan.maxBarbers,
        maxClients: plan.maxClients,
        maxAppointments: plan.maxAppointments,
        page: {
          create: {
            theme: 'ELEGANT',
            primaryColor: '#171717',
            secondaryColor: '#f4efe5',
            accentColor: '#d49a28',
            fontFamily: 'inter',
            showWhatsapp: false,
            whatsapp: null,
            showPrices: true,
            showTeam: true,
            showServices: true,
            requireBarber: true,
            coverTitle: 'Estilo con sabor a Cartagena',
            coverSubtitle: 'Cortes precisos, buena conversación y atención de primera.',
            slogan: 'Tu estilo, a otro nivel.',
            businessHours: JSON.stringify([
              { day: 'Lunes', dayIndex: 1, isOpen: true, openTime: '09:00', closeTime: '19:00' },
              { day: 'Martes', dayIndex: 2, isOpen: true, openTime: '09:00', closeTime: '19:00' },
              { day: 'Miércoles', dayIndex: 3, isOpen: true, openTime: '09:00', closeTime: '19:00' },
              { day: 'Jueves', dayIndex: 4, isOpen: true, openTime: '09:00', closeTime: '19:00' },
              { day: 'Viernes', dayIndex: 5, isOpen: true, openTime: '09:00', closeTime: '20:00' },
              { day: 'Sábado', dayIndex: 6, isOpen: true, openTime: '09:00', closeTime: '20:00' },
              { day: 'Domingo', dayIndex: 0, isOpen: true, openTime: '10:00', closeTime: '16:00' },
            ]),
          },
        },
      },
    })

    const owner = await prisma.user.create({
      data: {
        email: OWNER_EMAIL, name: 'Propietario Demo Cartagena', role: 'OWNER', businessId: business.id,
        password: await bcrypt.hash(ownerPassword, passwordHashCost), emailVerified: true, emailVerifiedAt: new Date(),
      },
    })

    const barberSpecs = [
      { name: 'Santiago Pérez', specialty: 'Degradados y clásicos', commission: 45 },
      { name: 'Mateo Vergara', specialty: 'Diseños y fades', commission: 45 },
      { name: 'Andrés Luna', specialty: 'Barba y perfilado', commission: 40 },
      { name: 'Diego Pardo', specialty: 'Cortes clásicos e infantiles', commission: 42 },
    ]
    const barbers = await Promise.all(barberSpecs.map(spec => prisma.barber.create({
      data: {
        ...spec, businessId: business.id, status: 'ACTIVE',
        schedules: { create: Array.from({ length: 7 }, (_, dayOfWeek) => ({
          dayOfWeek, startTime: dayOfWeek === 0 ? '10:00' : '09:00',
          endTime: dayOfWeek === 0 ? '16:00' : dayOfWeek > 4 ? '20:00' : '19:00', isWorking: true,
        })) },
      },
    })))

    await prisma.user.create({
      data: {
        email: BARBER_EMAIL, name: barbers[0].name, role: 'BARBER', businessId: business.id,
        barberId: barbers[0].id, password: await bcrypt.hash(barberPassword, passwordHashCost),
        emailVerified: true, emailVerifiedAt: new Date(),
      },
    })

    const services = await Promise.all(serviceCatalog.map(service => prisma.service.create({
      data: { ...service, businessId: business.id, isActive: true },
    })))
    const clients = await Promise.all(clientNames.map((name, index) => prisma.client.create({
      data: {
        name,
        phone: `300555${String(1000 + index).padStart(4, '0')}`,
        businessId: business.id,
      },
    })))

    const appointmentRecords: Array<{
      businessId: string; clientId: string; barberId: string; serviceId: string;
      date: Date; status: 'COMPLETED' | 'CANCELLED' | 'NO_SHOW'; reservationCode: string;
    }> = []
    for (let daysAgo = 30; daysAgo >= 1; daysAgo--) {
      for (let slot = 0; slot < 4; slot++) {
        const barber = barbers[(daysAgo + slot) % barbers.length]
        const service = services[(daysAgo * 2 + slot) % services.length]
        const completed = slot < 3
        appointmentRecords.push({
          businessId: business.id,
          clientId: clients[(daysAgo * 3 + slot * 7) % clients.length].id,
          barberId: barber.id,
          serviceId: service.id,
          date: colombiaDate(daysAgo, [9, 11, 13, 15][slot]),
          status: completed ? 'COMPLETED' : (daysAgo % 2 ? 'CANCELLED' : 'NO_SHOW'),
          reservationCode: `BDC-${String(daysAgo).padStart(2, '0')}-${slot + 1}`,
        })
      }
    }
    await prisma.appointment.createMany({ data: appointmentRecords })

    const historicalAppointments = await prisma.appointment.findMany({
      where: { businessId: business.id, status: 'COMPLETED' },
      include: { service: true }, orderBy: { date: 'asc' },
    })
    for (const [index, appointment] of historicalAppointments.entries()) {
      await ensurePaymentForAppointment(appointment.id, {
        status: 'PAID',
        paymentMethod: (['CASH', 'TRANSFER', 'CARD'] as const)[index % 3],
        notes: 'Pago registrado para demostración',
      })
      await prisma.appointment.update({
        where: { id: appointment.id },
        data: { paidAt: new Date(appointment.date.getTime() + appointment.service.duration * 60_000), paymentMethod: (['CASH', 'TRANSFER', 'CARD'] as const)[index % 3] },
      })
    }

    const expenseItems = [
      { concept: 'Arriendo del local', category: 'RENT' as const, amount: 1_450_000, daysAgo: 26, paymentMethod: 'TRANSFER' as const },
      { concept: 'Servicios públicos', category: 'UTILITIES' as const, amount: 238_000, daysAgo: 21, paymentMethod: 'TRANSFER' as const },
      { concept: 'Internet y telefonía', category: 'UTILITIES' as const, amount: 98_000, daysAgo: 18, paymentMethod: 'TRANSFER' as const },
      { concept: 'Insumos de barbería', category: 'SUPPLIES' as const, amount: 186_000, daysAgo: 25, paymentMethod: 'CASH' as const },
      { concept: 'Insumos de barbería', category: 'SUPPLIES' as const, amount: 214_000, daysAgo: 13, paymentMethod: 'CARD' as const },
      { concept: 'Productos para venta y uso', category: 'SUPPLIES' as const, amount: 172_000, daysAgo: 5, paymentMethod: 'CARD' as const },
      { concept: 'Contenido y pauta local', category: 'MARKETING' as const, amount: 165_000, daysAgo: 16, paymentMethod: 'TRANSFER' as const },
      { concept: 'Mantenimiento de sillas', category: 'MAINTENANCE' as const, amount: 120_000, daysAgo: 9, paymentMethod: 'CASH' as const },
      { concept: 'Elementos de trabajo', category: 'EQUIPMENT' as const, amount: 245_000, daysAgo: 3, paymentMethod: 'CARD' as const },
      { concept: 'Refrigerios del equipo', category: 'OTHER' as const, amount: 82_000, daysAgo: 2, paymentMethod: 'CASH' as const },
    ]
    for (const item of expenseItems) {
      await prisma.expense.create({
        data: { businessId: business.id, concept: item.concept, category: item.category, amount: item.amount, date: colombiaDate(item.daysAgo, 12), paymentMethod: item.paymentMethod },
      })
    }

    // Probar una reserva pública real por el motor central, y recorrer sus estados operativos.
    const testDate = colombiaDate(-5, 15)
    const booking = await createCentralizedBooking({
      businessId: business.id,
      serviceId: services[1].id,
      barberId: barbers[0].id,
      date: testDate,
      clientId: clients[0].id,
      clientName: clients[0].name,
      clientPhone: clients[0].phone,
      source: 'PUBLIC_WEB',
      whatsappConsent: false,
    })
    const appointmentId = booking.appointment.id
    for (const [from, to] of [['PENDING', 'CONFIRMED'], ['CONFIRMED', 'IN_PROGRESS'], ['IN_PROGRESS', 'COMPLETED']]) {
      assert.equal(validateAppointmentStatusTransition(from, to).valid, true)
      await prisma.appointment.update({ where: { id: appointmentId }, data: { status: to as 'CONFIRMED' | 'IN_PROGRESS' | 'COMPLETED' } })
    }
    await ensurePaymentForAppointment(appointmentId, { status: 'PAID', paymentMethod: 'CARD', notes: 'Cobro de recorrido demo' })
    await prisma.appointment.update({ where: { id: appointmentId }, data: { paidAt: new Date(), paymentMethod: 'CARD' } })

    const [paidPayments, expenses, totals] = await Promise.all([
      prisma.payment.findMany({ where: { businessId: business.id, status: { in: ['PAID', 'COMPLETED', 'PARTIAL', 'REFUNDED'] } } }),
      prisma.expense.findMany({ where: { businessId: business.id } }),
      Promise.all([
        prisma.barber.count({ where: { businessId: business.id } }),
        prisma.service.count({ where: { businessId: business.id } }),
        prisma.client.count({ where: { businessId: business.id } }),
        prisma.appointment.count({ where: { businessId: business.id } }),
      ]),
    ])
    assert.deepEqual(totals, [4, 6, 50, 121])
    const totalRevenue = paidPayments.reduce((sum, payment) => sum + Number(payment.amount), 0)
    const totalExpenses = expenses.reduce((sum, expense) => sum + Number(expense.amount), 0)
    const totalCash = paidPayments.filter(payment => payment.method === 'CASH').reduce((sum, payment) => sum + Number(payment.amount), 0)
    const totalTransfer = paidPayments.filter(payment => payment.method === 'TRANSFER').reduce((sum, payment) => sum + Number(payment.amount), 0)
    const totalCard = paidPayments.filter(payment => payment.method === 'CARD').reduce((sum, payment) => sum + Number(payment.amount), 0)
    const expensesCash = expenses.filter(expense => expense.paymentMethod === 'CASH').reduce((sum, expense) => sum + Number(expense.amount), 0)
    const expensesDigital = totalExpenses - expensesCash
    const barberById = new Map(barbers.map(barber => [barber.id, barber]))
    const completed = await prisma.appointment.findMany({ where: { businessId: business.id, status: 'COMPLETED' }, include: { service: true } })
    const commissions = completed.reduce((sum, appointment) => sum + Number(appointment.service.price) * (barberById.get(appointment.barberId)?.commission ?? 0) / 100, 0)
    assert.ok(totalRevenue > 0 && totalExpenses > 0 && commissions > 0)

    await prisma.cashClose.create({
      data: {
        businessId: business.id, closedById: owner.id, periodFrom: colombiaDate(30, 0), periodTo: new Date(),
        periodLabel: 'Últimos 30 días · demo', totalCash, totalTransfer, totalCard, totalReceived: totalRevenue,
        expensesCash, expensesDigital, totalExpenses, cashExpected: totalCash - expensesCash,
        cashCounted: totalCash - expensesCash, cashDifference: 0,
        observations: 'Cierre de demostración conciliado con pagos y gastos registrados.',
      },
    })

    const [storedPayments, storedExpenses, storedClose] = await Promise.all([
      prisma.payment.aggregate({ where: { businessId: business.id, status: { in: ['PAID', 'COMPLETED', 'PARTIAL', 'REFUNDED'] } }, _sum: { amount: true } }),
      prisma.expense.aggregate({ where: { businessId: business.id }, _sum: { amount: true } }),
      prisma.cashClose.findFirst({ where: { businessId: business.id }, orderBy: { closedAt: 'desc' } }),
    ])
    assert.equal(Number(storedPayments._sum.amount), totalRevenue)
    assert.equal(Number(storedExpenses._sum.amount), totalExpenses)
    assert.equal(Number(storedClose?.totalReceived), totalRevenue)
    assert.equal(Number(storedClose?.totalExpenses), totalExpenses)

    console.log(JSON.stringify({
      result: 'Cartagena demo created and retained',
      business: { id: business.id, name: business.name, slug: business.slug },
      counts: { barbers: totals[0], services: totals[1], clients: totals[2], appointments: totals[3], paidPayments: paidPayments.length, expenses: expenses.length },
      financialsCOP: { revenue: totalRevenue, expenses: totalExpenses, commissions: Math.round(commissions), netAfterCommissionsAndExpenses: Math.round(totalRevenue - totalExpenses - commissions) },
      access: { ownerEmail: OWNER_EMAIL, ownerPassword, barberEmail: BARBER_EMAIL, barberPassword },
      publicReservation: { appointmentId, reservationCode: booking.appointment.reservationCode, completedAndPaid: true },
    }))
  } finally {
    await prisma.$disconnect()
  }
}

run().catch(error => {
  const message = error instanceof Error ? error.message.replace(/postgres(?:ql)?:\/\/[^\s]+/gi, '[database-url]') : 'unknown error'
  console.error(`cartagena-demo: FAIL (${message})`)
  process.exitCode = 1
})
