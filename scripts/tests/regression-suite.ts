/**
 * BarberOS — Suite Permanente de Pruebas de Regresión
 * ===================================================
 * Ejecuta pruebas automatizadas unitarias, de integración (aisladas contra DB real
 * con limpieza garantizada en `finally`), concurrencia, aislamiento multi-tenant,
 * WhatsApp interactivo e idempotencia.
 *
 * Uso:
 *   npm run test:regression
 */

import 'dotenv/config'
import assert from 'assert'
import { execFileSync } from 'child_process'
import { prisma } from '../../lib/prisma'
import { parsePublicBusinessSlug } from '../../lib/public-slug'
import {
  createZonedDate,
  getZonedDateParts,
  isValidTimeZone,
  resolveBusinessTimeZone,
} from '../../lib/timezone'
import {
  BookingEngineError,
  confirmAppointmentAttendance,
  createCentralizedBooking,
  registerBalancePayment,
  rescheduleCentralizedBooking,
  resolveAppointmentCancellation,
} from '../../lib/booking/booking-engine'
import { sanitizeAndValidateClientName } from '../../lib/whatsapp/conversation-engine'
import { STANDARD_TEMPLATES_V2 } from '../../lib/whatsapp/meta-template-manager'

interface SuiteResult {
  name: string
  passed: boolean
  durationMs: number
  detail?: string
}

const results: SuiteResult[] = []

async function runSuite(name: string, fn: () => Promise<void> | void) {
  const start = Date.now()
  try {
    await fn()
    const durationMs = Date.now() - start
    results.push({ name, passed: true, durationMs })
    console.log(`✅ [PASS] ${name} (${durationMs} ms)`)
  } catch (err: unknown) {
    const durationMs = Date.now() - start
    const msg = err instanceof Error ? err.message : String(err)
    results.push({ name, passed: false, durationMs, detail: msg })
    console.error(`❌ [FAIL] ${name} (${durationMs} ms): ${msg}`)
  }
}

function testPublicSlugResilience() {
  // 1. Slug normal
  const normal = parsePublicBusinessSlug('barberia-tutumita')
  assert.strictEqual(normal.cleanSlug, 'barberia-tutumita')
  assert.strictEqual(normal.embeddedReserva, null)
  assert.strictEqual(normal.embeddedToken, null)

  // 2. Slug con mayúsculas y espacios
  const upper = parsePublicBusinessSlug('  Barberia-Tutumita  ')
  assert.strictEqual(upper.cleanSlug, 'barberia-tutumita')

  // 3. Slug contaminado con %3F por plantilla URL de Meta/WhatsApp
  const encoded = parsePublicBusinessSlug(
    'barberia-tutumita%3Freserva%3DWAPP-20261130-BB50A3%26token%3Dabc.123_xyz'
  )
  assert.strictEqual(encoded.cleanSlug, 'barberia-tutumita')
  assert.strictEqual(encoded.embeddedReserva, 'WAPP-20261130-BB50A3')
  assert.strictEqual(encoded.embeddedToken, 'abc.123_xyz')

  // 4. Slug con query sin codificar
  const rawQuery = parsePublicBusinessSlug('Elite-Studio?reserva=RES-01&token=tok99')
  assert.strictEqual(rawQuery.cleanSlug, 'elite-studio')
  assert.strictEqual(rawQuery.embeddedReserva, 'RES-01')
  assert.strictEqual(rawQuery.embeddedToken, 'tok99')

  // 5. Doble codificación y vacío
  const empty = parsePublicBusinessSlug('   ')
  assert.strictEqual(empty.cleanSlug, '')
}

function testTimeZonesAndDST() {
  assert.strictEqual(isValidTimeZone('America/Bogota'), true)
  assert.strictEqual(isValidTimeZone('America/New_York'), true)
  assert.strictEqual(isValidTimeZone('Europe/Madrid'), true)
  assert.strictEqual(isValidTimeZone('Mars/Olympus_Mons'), false)
  assert.strictEqual(resolveBusinessTimeZone('Invalid/Zone'), 'America/Bogota')

  // Bogotá UTC-5 todo el año: 09:00 local == 14:00 UTC
  const bog = createZonedDate(2026, 12, 2, 9, 0, 0, 0, 'America/Bogota')
  assert.strictEqual(bog.toISOString(), '2026-12-02T14:00:00.000Z')
  const bogParts = getZonedDateParts(bog, 'America/Bogota')
  assert.strictEqual(bogParts.hour, 9)
  assert.strictEqual(bogParts.minute, 0)

  // New York invierno (EST UTC-5) vs verano (EDT UTC-4)
  const nyWinter = createZonedDate(2026, 1, 15, 9, 0, 0, 0, 'America/New_York')
  assert.strictEqual(nyWinter.toISOString(), '2026-01-15T14:00:00.000Z')
  const nySummer = createZonedDate(2026, 7, 15, 9, 0, 0, 0, 'America/New_York')
  assert.strictEqual(nySummer.toISOString(), '2026-07-15T13:00:00.000Z')

  // Madrid invierno (CET UTC+1) vs verano (CEST UTC+2)
  const madWinter = createZonedDate(2026, 1, 15, 10, 0, 0, 0, 'Europe/Madrid')
  assert.strictEqual(madWinter.toISOString(), '2026-01-15T09:00:00.000Z')
  const madSummer = createZonedDate(2026, 7, 15, 10, 0, 0, 0, 'Europe/Madrid')
  assert.strictEqual(madSummer.toISOString(), '2026-07-15T08:00:00.000Z')
}

async function testBookingConcurrencyAndMultiTenantIsolation() {
  const suffix = `reg-${Date.now()}-${Math.floor(Math.random() * 1000)}`
  const createdIds: string[] = []

  try {
    const fullWeekSchedule = JSON.stringify([
      { day: 'Domingo', dayIndex: 0, isOpen: true, openTime: '08:00', closeTime: '20:00' },
      { day: 'Lunes', dayIndex: 1, isOpen: true, openTime: '08:00', closeTime: '20:00' },
      { day: 'Martes', dayIndex: 2, isOpen: true, openTime: '08:00', closeTime: '20:00' },
      { day: 'Miércoles', dayIndex: 3, isOpen: true, openTime: '08:00', closeTime: '20:00' },
      { day: 'Jueves', dayIndex: 4, isOpen: true, openTime: '08:00', closeTime: '20:00' },
      { day: 'Viernes', dayIndex: 5, isOpen: true, openTime: '08:00', closeTime: '20:00' },
      { day: 'Sábado', dayIndex: 6, isOpen: true, openTime: '08:00', closeTime: '20:00' },
    ])

    // Negocio A (principal para prueba de concurrencia)
    const bizA = await prisma.business.create({
      data: {
        name: `Test Regresión A ${suffix}`,
        slug: `test-reg-a-${suffix}`,
        timezone: 'America/Bogota',
        status: 'TRIAL',
        trialEndsAt: new Date(Date.now() + 14 * 86400 * 1000),
        page: { create: { theme: 'ELEGANTE', businessHours: fullWeekSchedule } },
      },
    })
    createdIds.push(bizA.id)

    // Negocio B (para validar aislamiento multi-tenant)
    const bizB = await prisma.business.create({
      data: {
        name: `Test Regresión B ${suffix}`,
        slug: `test-reg-b-${suffix}`,
        timezone: 'America/Bogota',
        status: 'TRIAL',
        trialEndsAt: new Date(Date.now() + 14 * 86400 * 1000),
        page: { create: { theme: 'ELEGANTE', businessHours: fullWeekSchedule } },
      },
    })
    createdIds.push(bizB.id)

    const [serviceA, barberA, serviceB] = await Promise.all([
      prisma.service.create({
        data: {
          businessId: bizA.id,
          name: 'Corte Regresión',
          duration: 30,
          price: 30000,
          isActive: true,
        },
      }),
      prisma.barber.create({
        data: {
          businessId: bizA.id,
          name: 'Barbero Concurrencia',
          status: 'ACTIVE',
          schedules: {
            create: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
              dayOfWeek,
              startTime: '08:00',
              endTime: '20:00',
            })),
          },
        },
      }),
      prisma.service.create({
        data: {
          businessId: bizB.id,
          name: 'Servicio Otro Negocio',
          duration: 30,
          price: 40000,
          isActive: true,
        },
      }),
    ])

    // Fecha futura segura (mañana + 3 días a las 10:00 AM Bogotá)
    const future = new Date(Date.now() + 3 * 86400 * 1000)
    const parts = getZonedDateParts(future, 'America/Bogota')
    const slotDate = createZonedDate(parts.year, parts.month, parts.day, 10, 0, 0, 0, 'America/Bogota')

    // 1. Prueba de concurrencia: 2 clientes intentan reservar el mismo barbero y turno al mismo instante
    const [r1, r2] = await Promise.allSettled([
      createCentralizedBooking({
        businessId: bizA.id,
        serviceId: serviceA.id,
        barberId: barberA.id,
        date: slotDate,
        clientName: 'Cliente Uno',
        clientPhone: '3001112233',
        source: 'PUBLIC_WEB',
      }),
      createCentralizedBooking({
        businessId: bizA.id,
        serviceId: serviceA.id,
        barberId: barberA.id,
        date: slotDate,
        clientName: 'Cliente Dos',
        clientPhone: '3004445566',
        source: 'PUBLIC_WEB',
      }),
    ])

    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled')
    const rejected = [r1, r2].filter((r) => r.status === 'rejected')
    assert.strictEqual(fulfilled.length, 1, `Debió ganar exactamente 1 reserva concurrente, ganaron ${fulfilled.length}`)
    assert.strictEqual(rejected.length, 1, 'La segunda reserva simultánea debió ser rechazada por conflicto de horario')

    const winningBooking = (fulfilled[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof createCentralizedBooking>>>).value
    const winningApptId = winningBooking.appointment.id

    // 2. Aislamiento multi-tenant: intentar usar un servicio del Negocio B dentro del Negocio A debe fallar
    let crossTenantBlocked = false
    try {
      await createCentralizedBooking({
        businessId: bizA.id,
        serviceId: serviceB.id,
        barberId: barberA.id,
        date: createZonedDate(parts.year, parts.month, parts.day, 11, 0, 0, 0, 'America/Bogota'),
        clientName: 'Atacante Tenant',
        clientPhone: '3009998877',
        source: 'PUBLIC_WEB',
      })
    } catch (err) {
      if (err instanceof BookingEngineError) {
        crossTenantBlocked = true
      }
    }
    assert.strictEqual(crossTenantBlocked, true, 'El motor de reservas debe rechazar servicios de otro negocio (aislamiento multi-tenant)')

    // 3. Cancelación libera el horario y permite volver a reservar ese mismo slot
    await resolveAppointmentCancellation({
      appointmentId: winningApptId,
      businessId: bizA.id,
      resolutionType: 'NO_PAYMENT_CANCEL',
      reason: 'Prueba automática de liberación de turno',
      verifiedByUserId: 'regression-suite',
      verifiedByName: 'Regression Suite',
    })

    const rebooked = await createCentralizedBooking({
      businessId: bizA.id,
      serviceId: serviceA.id,
      barberId: barberA.id,
      date: slotDate,
      clientName: 'Cliente Rebooking',
      clientPhone: '3007778899',
      source: 'PUBLIC_WEB',
    })
    assert.ok(rebooked.appointment.id, 'El turno cancelado debió liberarse correctamente para una nueva reserva')

    // 4. Liquidación financiera idempotente (1 solo pago por cita, sin duplicar ingresos)
    await registerBalancePayment({
      appointmentId: rebooked.appointment.id,
      businessId: bizA.id,
      balanceMethod: 'CASH',
      collectedByName: 'Regression Suite',
    })
    // Llamar segunda vez no debe duplicar ni fallar
    await registerBalancePayment({
      appointmentId: rebooked.appointment.id,
      businessId: bizA.id,
      balanceMethod: 'CASH',
      collectedByName: 'Regression Suite',
    })
    const paymentsForRebooked = await prisma.payment.findMany({
      where: { appointmentId: rebooked.appointment.id },
    })
    assert.strictEqual(paymentsForRebooked.length, 1, 'Debe existir exactamente 1 registro Payment por cita')
    assert.strictEqual(Number(paymentsForRebooked[0].amount), 30000, 'Monto liquidado debe ser exacto ($30.000)')

    // 5. Diferenciar reserva confirmada vs asistencia opcional + reset al reprogramar + bloqueo por anticipo pendiente
    assert.strictEqual(rebooked.appointment.status, 'CONFIRMED', 'Reserva sin anticipo debe confirmarse automáticamente')
    assert.strictEqual(rebooked.appointment.clientConfirmedAttendance, false, 'Asistencia opcional inicia en false')

    const att1 = await confirmAppointmentAttendance({
      appointmentId: rebooked.appointment.id,
      businessId: bizA.id,
      source: 'WHATSAPP',
    })
    assert.strictEqual(att1.alreadyConfirmed, false)
    assert.strictEqual(att1.appointment.clientConfirmedAttendance, true)

    // Segunda confirmación debe ser idempotente
    const att2 = await confirmAppointmentAttendance({
      appointmentId: rebooked.appointment.id,
      businessId: bizA.id,
      source: 'PUBLIC_WEB',
    })
    assert.strictEqual(att2.alreadyConfirmed, true)

    // Al reprogramar a otro horario, clientConfirmedAttendance debe reiniciarse a false
    const newSlotDate = createZonedDate(parts.year, parts.month, parts.day, 14, 0, 0, 0, 'America/Bogota')
    const rescheduledAppt = await rescheduleCentralizedBooking({
      appointmentId: rebooked.appointment.id,
      businessId: bizA.id,
      newDate: newSlotDate,
      newBarberId: barberA.id,
    })
    assert.strictEqual(
      rescheduledAppt.clientConfirmedAttendance,
      false,
      'Reprogramar a nueva fecha/hora debe reiniciar clientConfirmedAttendance a false'
    )

    // Verificar que una cita con anticipo obligatorio pendiente NO se puede marcar como confirmada vía asistencia
    await prisma.business.update({
      where: { id: bizA.id },
      data: { depositEnabled: true, depositType: 'FIXED', depositFixedAmount: 10000 },
    })
    const holdBooking = await createCentralizedBooking({
      businessId: bizA.id,
      serviceId: serviceA.id,
      barberId: barberA.id,
      date: createZonedDate(parts.year, parts.month, parts.day, 16, 0, 0, 0, 'America/Bogota'),
      clientName: 'Cliente Anticipo',
      clientPhone: '3008889900',
      source: 'WHATSAPP',
    })
    assert.strictEqual(holdBooking.appointment.status, 'PENDING')
    let depositBlocked = false
    try {
      await confirmAppointmentAttendance({
        appointmentId: holdBooking.appointment.id,
        businessId: bizA.id,
        source: 'WHATSAPP',
      })
    } catch (err) {
      if (err instanceof BookingEngineError && err.code === 'DEPOSIT_PENDING') {
        depositBlocked = true
      }
    }
    assert.strictEqual(depositBlocked, true, 'Confirmar asistencia NO debe aprobar una reserva con anticipo pendiente')

    // Verificar que actualizar nombre de cliente existente NO crea duplicados
    const clientsBefore = await prisma.client.count({ where: { businessId: bizA.id } })
    await createCentralizedBooking({
      businessId: bizA.id,
      serviceId: serviceA.id,
      barberId: barberA.id,
      date: createZonedDate(parts.year, parts.month, parts.day, 17, 0, 0, 0, 'America/Bogota'),
      clientName: 'Cliente Anticipo Corregido',
      updateClientName: true,
      clientPhone: '3008889900',
      source: 'WHATSAPP',
    })
    const clientsAfter = await prisma.client.count({ where: { businessId: bizA.id } })
    assert.strictEqual(clientsAfter, clientsBefore, 'Actualizar nombre por mismo teléfono no debe crear cliente duplicado')
    const updatedClient = await prisma.client.findFirst({
      where: { businessId: bizA.id, phone: { endsWith: '3008889900' } },
    })
    assert.strictEqual(updatedClient?.name, 'Cliente Anticipo Corregido')
  } finally {
    if (createdIds.length > 0) {
      await prisma.business.deleteMany({
        where: { id: { in: createdIds } },
      })
    }
  }
}

function runSubScript(relativeScriptPath: string) {
  const tsxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx'
  execFileSync(tsxBin, ['tsx', relativeScriptPath], {
    cwd: process.cwd(),
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })
}

async function main() {
  console.log('==================================================================')
  console.log('🛡️  BARBEROS — SUITE PERMANENTE DE REGRESIÓN')
  console.log('==================================================================\n')

  await runSuite('1. Resiliencia de slugs públicos y URLs WhatsApp (%3F / mayúsculas)', () => {
    testPublicSlugResilience()
  })

  await runSuite('2. Zona horaria multi-tenant y transiciones DST', () => {
    testTimeZonesAndDST()
  })

  await runSuite('3. Concurrencia anti-doble-reserva, cancelación y aislamiento multi-tenant (DB aislada)', async () => {
    await testBookingConcurrencyAndMultiTenantIsolation()
  })

  await runSuite('4. Auditoría integral de 7 puntos (Idempotencia 10x, HMAC, Meta v2, Anticipos, Readiness)', () => {
    runSubScript('scripts/verify-audit-all-7-points.ts')
  })

  await runSuite('5. Payloads nativos interactivos de WhatsApp Cloud API (identificación + unificación)', () => {
    runSubScript('scripts/verify-whatsapp-interactive-flow.ts')
  })

  await runSuite('6. Validación de nombres de cliente y cumplimiento de headers Meta v2 (sin emojis)', () => {
    assert.strictEqual(sanitizeAndValidateClientName('🔥💈 123').valid, false)
    assert.strictEqual(sanitizeAndValidateClientName('menu').valid, false)
    assert.strictEqual(sanitizeAndValidateClientName('a').valid, false)
    const ok = sanitizeAndValidateClientName('  🔥 juan   pérez 💈 ')
    assert.strictEqual(ok.valid, true)
    assert.strictEqual(ok.name, 'Juan Pérez')

    const emojiRegex = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u
    for (const [name, tpl] of Object.entries(STANDARD_TEMPLATES_V2)) {
      const header = tpl.components.find((c) => c.type === 'HEADER')
      assert.ok(header && header.text, `Plantilla ${name} debe tener HEADER`)
      assert.strictEqual(
        emojiRegex.test(header.text),
        false,
        `HEADER de plantilla Meta ${name} no debe contener emojis ("${header.text}")`
      )
    }
  })

  console.log('\n==================================================================')
  const passed = results.filter((r) => r.passed).length
  const failed = results.filter((r) => !r.passed).length
  console.log(`📊 RESUMEN REGRESIÓN: ${passed}/${results.length} suites aprobadas, ${failed} fallidas.`)
  console.log('==================================================================')

  await prisma.$disconnect()
  if (failed > 0) {
    process.exit(1)
  }
}

main().catch(async (err) => {
  console.error('Error fatal en suite de regresión:', err)
  await prisma.$disconnect()
  process.exit(1)
})
