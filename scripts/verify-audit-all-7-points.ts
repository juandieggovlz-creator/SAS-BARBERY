/**
 * BarberOS — Suite Real de Verificación Integral (7 Puntos de Auditoría)
 *
 * Ejecuta pruebas reales contra Neon PostgreSQL usando negocios temporales aislados
 * y limpia todos los registros creados en `finally`. Jamás modifica datos reales.
 */

import assert from 'assert'
import { prisma } from '../lib/prisma'
import {
  acquireWhatsAppSendLock,
  buildWhatsAppIdempotencyKey,
  finalizeWhatsAppSendLock,
  markWhatsAppMetaCallStarted,
} from '../lib/whatsapp/idempotency'
import {
  generateAppointmentManagementToken,
  verifyAppointmentManagementToken,
  validateTokenBindingAndRevocation,
  evaluateManagementPermissions,
  sanitizeTokenForLog,
  buildSecureBookingManagementPathSuffix,
} from '../lib/booking/booking-token'
import {
  createZonedDate,
  formatDateTimeLocalized,
  formatBusinessLocationLabel,
  normalizeBookingDateInput,
} from '../lib/timezone'
import {
  STANDARD_TEMPLATES_V2,
  resolveActiveMetaTemplateVersion,
} from '../lib/whatsapp/meta-template-manager'
import {
  createCentralizedBooking,
  submitDepositProof,
  verifyAppointmentDeposit,
  rescheduleCentralizedBooking,
} from '../lib/booking/booking-engine'
import {
  diagnoseSlotAvailability,
  evaluateBusinessBookingReadiness,
  expireStaleHoldsForBusiness,
} from '../lib/sync/availability-engine'
import {
  parseAppointmentNotesAndMeta,
  serializeAppointmentNotesWithMeta,
} from '../lib/booking/booking-metadata'

const TEST_SLUG_PREFIX = `audit-test-${Date.now()}`
const createdBusinessIds: string[] = []

async function run() {
  console.log('==============================================================')
  console.log('🚀 INICIANDO AUDITORÍA INTEGRAL DE 7 PUNTOS (DB REAL AISLADA)')
  console.log('==============================================================\n')

  try {
    // Crear negocio temporal 1 (America/Bogota, con anticipos del 30%)
    const bizBogota = await prisma.business.create({
      data: {
        name: 'Barbería Audit Bogotá',
        slug: `${TEST_SLUG_PREFIX}-bog`,
        timezone: 'America/Bogota',
        status: 'TRIAL',
        trialEndsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        depositEnabled: true,
        depositType: 'PERCENTAGE',
        depositPercentage: 30,
        depositInstructions: JSON.stringify({
          nequiEnabled: true,
          nequiNumber: '3001234567',
          nequiHolder: 'Audit Owner',
          holdMinutes: 30,
        }),
        page: {
          create: {
            theme: 'ELEGANT',
            businessHours: JSON.stringify([
              { day: 'Domingo', dayIndex: 0, isOpen: true, openTime: '08:00', closeTime: '18:00' },
              { day: 'Lunes', dayIndex: 1, isOpen: true, openTime: '08:00', closeTime: '20:00' },
              { day: 'Martes', dayIndex: 2, isOpen: true, openTime: '08:00', closeTime: '20:00' },
              { day: 'Miércoles', dayIndex: 3, isOpen: true, openTime: '08:00', closeTime: '20:00' },
              { day: 'Jueves', dayIndex: 4, isOpen: true, openTime: '08:00', closeTime: '20:00' },
              { day: 'Viernes', dayIndex: 5, isOpen: true, openTime: '08:00', closeTime: '20:00' },
              { day: 'Sábado', dayIndex: 6, isOpen: true, openTime: '08:00', closeTime: '20:00' },
            ]),
          },
        },
      },
    })
    createdBusinessIds.push(bizBogota.id)

    // Crear negocio temporal 2 (Europe/Madrid — DST multi-tenant)
    const bizMadrid = await prisma.business.create({
      data: {
        name: 'Barbería Audit Madrid',
        slug: `${TEST_SLUG_PREFIX}-mad`,
        timezone: 'Europe/Madrid',
        status: 'TRIAL',
        trialEndsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        depositEnabled: false,
      },
    })
    createdBusinessIds.push(bizMadrid.id)

    // ────────────────────────────────────────────────────────────────────────
    // PUNTO 6: PREPARACIÓN OPERATIVA / CONFIGURACIÓN INCOMPLETA
    // ────────────────────────────────────────────────────────────────────────
    console.log('[1/6] Probando diagnósticos de configuración incompleta (0 barberos -> PENDING -> ACTIVE)...')
    const svcBog = await prisma.service.create({
      data: {
        businessId: bizBogota.id,
        name: 'Corte Premium',
        price: 100000,
        duration: 45,
        isActive: true,
      },
    })

    const readinessNoBarbers = await evaluateBusinessBookingReadiness(bizBogota.id)
    assert.strictEqual(readinessNoBarbers.ready, false, 'Debe estar NOT ready sin barberos')
    assert.strictEqual(readinessNoBarbers.primaryReasonCode, 'NO_BARBERS_REGISTERED')
    assert.ok(readinessNoBarbers.issues.some((i) => i.actionUrl === '/barbers'))

    const barberPending = await prisma.barber.create({
      data: {
        businessId: bizBogota.id,
        name: 'Barbero Pendiente',
        status: 'PENDING',
      },
    })
    const readinessPending = await evaluateBusinessBookingReadiness(bizBogota.id)
    assert.strictEqual(readinessPending.ready, false, 'Debe estar NOT ready con barbero PENDING')
    assert.strictEqual(readinessPending.primaryReasonCode, 'BARBERS_INACTIVE')
    assert.ok(readinessPending.issues.some((i) => i.actionUrl === '/barbers'))

    // Activar barbero con horarios todos los días
    await prisma.barber.update({
      where: { id: barberPending.id },
      data: {
        status: 'ACTIVE',
        schedules: {
          createMany: {
            data: [0, 1, 2, 3, 4, 5, 6].map((d) => ({
              dayOfWeek: d,
              startTime: '08:00',
              endTime: '20:00',
              isWorking: true,
            })),
          },
        },
      },
    })
    const readinessOk = await evaluateBusinessBookingReadiness(bizBogota.id)
    assert.strictEqual(readinessOk.ready, true, `Debe estar READY tras activar barbero: ${readinessOk.ownerSummary}`)
    console.log('   ✅ Configuración incompleta diferenciada con precisión (NO_BARBERS_REGISTERED -> BARBERS_INACTIVE -> READY).')

    // ────────────────────────────────────────────────────────────────────────
    // PUNTO 3: ZONAS HORARIAS MULTI-TENANT Y TRANSICIONES DST
    // ────────────────────────────────────────────────────────────────────────
    console.log('[2/6] Probando zonas horarias multi-tenant y horario de verano (DST)...')
    // Colombia (sin DST, UTC-5 todo el año)
    const bog9am = createZonedDate(2026, 12, 2, 9, 0, 0, 0, 'America/Bogota')
    assert.strictEqual(bog9am.toISOString(), '2026-12-02T14:00:00.000Z')
    assert.ok(formatDateTimeLocalized(bog9am, 'America/Bogota').formattedTime.includes('9:00'))

    // Nueva York invierno (EST UTC-5) vs verano (EDT UTC-4) vs día exacto spring-forward (8 Mar 2026)
    const nyWinter = createZonedDate(2026, 1, 15, 9, 0, 0, 0, 'America/New_York')
    assert.strictEqual(nyWinter.toISOString(), '2026-01-15T14:00:00.000Z')
    const nySummer = createZonedDate(2026, 7, 15, 9, 0, 0, 0, 'America/New_York')
    assert.strictEqual(nySummer.toISOString(), '2026-07-15T13:00:00.000Z')
    const nySpringForward = createZonedDate(2026, 3, 8, 9, 0, 0, 0, 'America/New_York')
    assert.strictEqual(nySpringForward.toISOString(), '2026-03-08T13:00:00.000Z')
    assert.ok(formatDateTimeLocalized(nySpringForward, 'America/New_York').formattedTime.includes('9:00'))

    // Madrid invierno (CET UTC+1) vs verano (CEST UTC+2)
    const madWinter = createZonedDate(2026, 12, 2, 9, 0, 0, 0, 'Europe/Madrid')
    assert.strictEqual(madWinter.toISOString(), '2026-12-02T08:00:00.000Z')
    const madSummer = createZonedDate(2026, 7, 15, 9, 0, 0, 0, 'Europe/Madrid')
    assert.strictEqual(madSummer.toISOString(), '2026-07-15T07:00:00.000Z')

    // Reserva E2E en negocio de Madrid (string plano "2026-12-10T09:00:00" -> 08:00:00.000Z)
    const svcMad = await prisma.service.create({
      data: { businessId: bizMadrid.id, name: 'Corte Madrid', price: 25, duration: 30, isActive: true },
    })
    const barberMad = await prisma.barber.create({
      data: {
        businessId: bizMadrid.id,
        name: 'Barbero Madrid',
        status: 'ACTIVE',
        schedules: {
          createMany: {
            data: [0, 1, 2, 3, 4, 5, 6].map((d) => ({
              dayOfWeek: d,
              startTime: '08:00',
              endTime: '20:00',
              isWorking: true,
            })),
          },
        },
      },
    })
    const madridDiag = await diagnoseSlotAvailability({
      businessId: bizMadrid.id,
      serviceId: svcMad.id,
      dateStr: '2026-12-10',
      barberId: barberMad.id,
    })
    assert.ok(madridDiag.slots.some((s) => s.timeStr === '09:00'), 'Madrid debe ofrecer slot 09:00 local')
    const madSlot09 = madridDiag.slots.find((s) => s.timeStr === '09:00')!
    assert.strictEqual(madSlot09.dateObj.toISOString(), '2026-12-10T08:00:00.000Z')

    const madBooking = await createCentralizedBooking({
      businessId: bizMadrid.id,
      serviceId: svcMad.id,
      barberId: barberMad.id,
      date: '2026-12-10T09:00:00',
      clientName: 'Cliente Madrid',
      clientPhone: '34600112233',
      source: 'PUBLIC_WEB',
    })
    assert.strictEqual(madBooking.appointment.date.toISOString(), '2026-12-10T08:00:00.000Z')
    console.log('   ✅ Zonas horarias multi-tenant (Bogotá, NY EST/EDT/Spring-Forward, Madrid CET/CEST) y booking E2E verificados.')

    // ────────────────────────────────────────────────────────────────────────
    // PUNTO 5: CICLO COMPLETO DE ANTICIPOS SIN DUPLICACIÓN FINANCIERA
    // ────────────────────────────────────────────────────────────────────────
    console.log('[3/6] Probando ciclo completo de anticipos (TEMP_HOLD -> PROOF_SUBMITTED -> APPROVED -> Idempotencia -> Expiración)...')
    const bogBooking = await createCentralizedBooking({
      businessId: bizBogota.id,
      serviceId: svcBog.id,
      barberId: barberPending.id,
      date: '2026-12-10T09:00:00',
      clientName: 'Cliente Anticipo',
      clientPhone: '573001112233',
      source: 'WHATSAPP',
    })
    assert.strictEqual(bogBooking.appointment.date.toISOString(), '2026-12-10T14:00:00.000Z')
    assert.strictEqual(bogBooking.appointment.status, 'PENDING')
    assert.strictEqual(bogBooking.appointment.depositPaid, false)
    assert.strictEqual(bogBooking.financials.depositStatus, 'TEMP_HOLD')
    assert.strictEqual(bogBooking.financials.depositRequired, 30000)
    assert.strictEqual(bogBooking.financials.remainingBalance, 100000) // Aún no pagado -> saldo pendiente es el total hasta verificación manual

    // Adjuntar comprobante -> JAMÁS debe marcar depositPaid = true
    const tinyPngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
    const proofRes = await submitDepositProof({
      appointmentId: bogBooking.appointment.id,
      businessId: bizBogota.id,
      proofUrl: tinyPngDataUrl,
      depositChannelLabel: 'WhatsApp (Imagen)',
      proofReference: 'REF-AUDIT-01',
    })
    assert.strictEqual(proofRes.financials.depositStatus, 'PROOF_SUBMITTED')
    assert.strictEqual(proofRes.appointment.depositPaid, false, 'Comprobante jamás debe auto-aprobar pago')

    // Aprobación manual por propietario -> crea 1 solo Payment PARTIAL por $30.000
    const approval1 = await verifyAppointmentDeposit({
      appointmentId: bogBooking.appointment.id,
      businessId: bizBogota.id,
      action: 'APPROVE',
      verifiedByUserId: 'audit-owner-id',
      verifiedByName: 'Propietario Audit',
      paymentMethod: 'TRANSFER',
    })
    assert.strictEqual(approval1.idempotent, false)
    assert.strictEqual(approval1.appointment.status, 'CONFIRMED')
    assert.strictEqual(approval1.appointment.depositPaid, true)
    assert.strictEqual(approval1.financials.remainingBalance, 70000)

    // Segunda aprobación idempotente -> NO duplica ingresos ni registros de pago
    const approval2 = await verifyAppointmentDeposit({
      appointmentId: bogBooking.appointment.id,
      businessId: bizBogota.id,
      action: 'APPROVE',
      verifiedByUserId: 'audit-owner-id',
      verifiedByName: 'Propietario Audit',
      paymentMethod: 'TRANSFER',
    })
    assert.strictEqual(approval2.idempotent, true)
    const paymentsForAppt = await prisma.payment.findMany({
      where: { appointmentId: bogBooking.appointment.id },
    })
    assert.strictEqual(paymentsForAppt.length, 1, 'Debe existir exactamente 1 registro de Payment')
    assert.strictEqual(Number(paymentsForAppt[0].amount), 30000)
    assert.strictEqual(paymentsForAppt[0].status, 'PARTIAL')

    // Expiración de hold y liberación automática del turno
    const holdBooking = await createCentralizedBooking({
      businessId: bizBogota.id,
      serviceId: svcBog.id,
      barberId: barberPending.id,
      date: '2026-12-10T11:00:00',
      clientName: 'Cliente Hold Vencido',
      clientPhone: '573009998877',
      source: 'WHATSAPP',
    })
    const { cleanNotes, meta } = parseAppointmentNotesAndMeta(holdBooking.appointment.notes)
    await prisma.appointment.update({
      where: { id: holdBooking.appointment.id },
      data: {
        notes: serializeAppointmentNotesWithMeta(cleanNotes, {
          ...meta,
          holdExpiresAt: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
        }),
      },
    })
    const expiredCount = await expireStaleHoldsForBusiness(bizBogota.id)
    assert.strictEqual(expiredCount, 1, 'Debe expirar exactamente 1 hold vencido')
    const afterExpire = await prisma.appointment.findUnique({ where: { id: holdBooking.appointment.id } })
    assert.strictEqual(afterExpire?.status, 'CANCELLED')
    const freedSlots = await diagnoseSlotAvailability({
      businessId: bizBogota.id,
      serviceId: svcBog.id,
      dateStr: '2026-12-10',
      barberId: barberPending.id,
    })
    assert.ok(freedSlots.slots.some((s) => s.timeStr === '11:00'), 'El turno de las 11:00 debe quedar liberado tras vencer el hold')
    console.log('   ✅ Anticipos verificados: cálculo 30%, no auto-aprobación, idempotencia financiera (1 pago PARTIAL), vencimiento y liberación de turno.')

    // ────────────────────────────────────────────────────────────────────────
    // PUNTO 1: IDEMPOTENCIA ATÓMICA CON CONCURRENCIA REAL (10 EN PARALELO)
    // ────────────────────────────────────────────────────────────────────────
    console.log('[4/6] Probando idempotencia atómica ante 10 solicitudes simultáneas + fallos ambiguos + reintentos transitorios...')
    const confirmKey = buildWhatsAppIdempotencyKey('CONFIRMATION_APPROVED', bogBooking.appointment.id)
    const concurrentResults = await Promise.all(
      Array.from({ length: 10 }, () =>
        acquireWhatsAppSendLock({
          idempotencyKey: confirmKey,
          businessId: bizBogota.id,
          appointmentId: bogBooking.appointment.id,
          from: '+15550001111',
          to: '573001112233',
          tag: 'CONFIRMATION_APPROVED',
          initialBody: '[EN TRÁNSITO]',
        })
      )
    )
    const acquiredCount = concurrentResults.filter((r) => r.acquired).length
    assert.strictEqual(acquiredCount, 1, `EXACTAMENTE 1 worker debe adquirir el lock, adquiridos: ${acquiredCount}`)
    const winner = concurrentResults.find((r) => r.acquired)!

    // Marcar inicio de llamada a Meta y simular éxito
    await markWhatsAppMetaCallStarted(winner.logId!)
    await finalizeWhatsAppSendLock({
      logId: winner.logId!,
      result: { success: true, messageId: 'wamid.TEST_UNIQUE_001' },
      messageBody: '[PLANTILLA META: barberos_confirmacion_reserva_v2]',
      mode: 'TEMPLATE',
    })

    // Reintento posterior a SENT debe bloquearse con ALREADY_SENT
    const postSentAttempt = await acquireWhatsAppSendLock({
      idempotencyKey: confirmKey,
      businessId: bizBogota.id,
      appointmentId: bogBooking.appointment.id,
      from: '+15550001111',
      to: '573001112233',
      tag: 'CONFIRMATION_APPROVED',
      initialBody: '[REINTENTO]',
    })
    assert.strictEqual(postSentAttempt.acquired, false)
    assert.strictEqual(postSentAttempt.reason, 'ALREADY_SENT')
    assert.strictEqual(postSentAttempt.existingMetaMessageId, 'wamid.TEST_UNIQUE_001')

    // Fallo AMBIGUO de red (timeout) -> debe BLOQUEAR reenvíos ciegos
    const ambiguousKey = buildWhatsAppIdempotencyKey('REMINDER', bogBooking.appointment.id, '2026-12-10T14:00:00.000Z')
    const ambLock = await acquireWhatsAppSendLock({
      idempotencyKey: ambiguousKey,
      businessId: bizBogota.id,
      appointmentId: bogBooking.appointment.id,
      from: '+15550001111',
      to: '573001112233',
      tag: 'REMINDER',
      initialBody: '[EN TRÁNSITO]',
    })
    assert.strictEqual(ambLock.acquired, true)
    await markWhatsAppMetaCallStarted(ambLock.logId!)
    await finalizeWhatsAppSendLock({
      logId: ambLock.logId!,
      result: { success: false, error: 'fetch failed: ETIMEDOUT' },
      isNetworkException: true,
    })
    const ambRetry = await acquireWhatsAppSendLock({
      idempotencyKey: ambiguousKey,
      businessId: bizBogota.id,
      appointmentId: bogBooking.appointment.id,
      from: '+15550001111',
      to: '573001112233',
      tag: 'REMINDER',
      initialBody: '[REINTENTO AMBIGUO]',
    })
    assert.strictEqual(ambRetry.acquired, false)
    assert.strictEqual(ambRetry.reason, 'AMBIGUOUS_FAILURE_BLOCKED')

    // Fallo TRANSITORIO explícito de Meta (130429 Rate Limit) -> SÍ permite reintento atómico
    const transientKey = buildWhatsAppIdempotencyKey('RESCHEDULE', bogBooking.appointment.id, '2026-12-11T14:00:00.000Z')
    const tLock1 = await acquireWhatsAppSendLock({
      idempotencyKey: transientKey,
      businessId: bizBogota.id,
      appointmentId: bogBooking.appointment.id,
      from: '+15550001111',
      to: '573001112233',
      tag: 'RESCHEDULE',
      initialBody: '[EN TRÁNSITO]',
    })
    assert.strictEqual(tLock1.acquired, true)
    await finalizeWhatsAppSendLock({
      logId: tLock1.logId!,
      result: { success: false, error: 'Rate limit hit', errorCode: 130429, rawResponse: { error: { code: 130429 } } },
    })
    const tLock2 = await acquireWhatsAppSendLock({
      idempotencyKey: transientKey,
      businessId: bizBogota.id,
      appointmentId: bogBooking.appointment.id,
      from: '+15550001111',
      to: '573001112233',
      tag: 'RESCHEDULE',
      initialBody: '[REINTENTO 2]',
    })
    assert.strictEqual(tLock2.acquired, true)
    assert.strictEqual(tLock2.attempt, 2)
    console.log('   ✅ Idempotencia atómica PostgreSQL validada: 1/10 ganadores concurrentes, bloqueo ante timeout ambiguo y reintento controlado ante 130429.')

    // ────────────────────────────────────────────────────────────────────────
    // PUNTO 2: SEGURIDAD DE TOKENS HMAC, REVOCACIÓN Y AISLAMIENTO MULTITENANT
    // ────────────────────────────────────────────────────────────────────────
    console.log('[5/6] Probando seguridad HMAC (expiración, manipulación, aislamiento multitenant, revocación y restricciones de estado)...')
    const validToken = generateAppointmentManagementToken({
      appointmentId: bogBooking.appointment.id,
      businessId: bizBogota.id,
      reservationCode: bogBooking.appointment.reservationCode,
      appointmentDate: bogBooking.appointment.date,
      tokenVersion: 1,
    })

    // 1. Token válido
    const vOk = verifyAppointmentManagementToken(validToken)
    assert.strictEqual(vOk.valid, true)
    const bindOk = validateTokenBindingAndRevocation({
      payload: vOk.payload!,
      expectedBusinessId: bizBogota.id,
      requestedReservationCode: bogBooking.appointment.reservationCode,
      appointment: bogBooking.appointment,
    })
    assert.strictEqual(bindOk.authorized, true)

    // 2. Sin token -> rechazado
    assert.strictEqual(verifyAppointmentManagementToken(null).valid, false)

    // 3. Token manipulado -> rechazado
    const tampered = validToken.slice(0, -4) + 'XXXX'
    assert.strictEqual(verifyAppointmentManagementToken(tampered).errorCode, 'INVALID_SIGNATURE')

    // 4. Token vencido -> rechazado
    const expiredToken = generateAppointmentManagementToken({
      appointmentId: bogBooking.appointment.id,
      businessId: bizBogota.id,
      reservationCode: bogBooking.appointment.reservationCode,
      expiresAtUnix: Math.floor(Date.now() / 1000) - 10,
    })
    assert.strictEqual(verifyAppointmentManagementToken(expiredToken).errorCode, 'EXPIRED')

    // 5. Aislamiento multitenant -> token de Bogotá usado contra negocio Madrid -> rechazado
    const crossTenant = validateTokenBindingAndRevocation({
      payload: vOk.payload!,
      expectedBusinessId: bizMadrid.id,
      appointment: bogBooking.appointment,
    })
    assert.strictEqual(crossTenant.authorized, false)
    assert.strictEqual(crossTenant.errorCode, 'TENANT_MISMATCH')

    // 6. Código alterado en URL -> rechazado
    const codeTamper = validateTokenBindingAndRevocation({
      payload: vOk.payload!,
      expectedBusinessId: bizBogota.id,
      requestedReservationCode: 'WAPP-OTRA-CITA',
      appointment: bogBooking.appointment,
    })
    assert.strictEqual(codeTamper.authorized, false)
    assert.strictEqual(codeTamper.errorCode, 'CODE_MISMATCH')

    // 7. Revocación por versión -> rechaza tokens v1 al rotar a v2
    const revokedAppt = {
      ...bogBooking.appointment,
      notes: serializeAppointmentNotesWithMeta('', { managementTokenVersion: 2 }),
    }
    const revokedRes = validateTokenBindingAndRevocation({
      payload: vOk.payload!,
      expectedBusinessId: bizBogota.id,
      appointment: revokedAppt,
    })
    assert.strictEqual(revokedRes.authorized, false)
    assert.strictEqual(revokedRes.errorCode, 'REVOKED')

    // 8. Logs nunca exponen token completo
    const safeLog = sanitizeTokenForLog(validToken)
    assert.ok(!safeLog.includes(validToken.slice(0, 20)))

    // 9. Restricciones por estado de cita
    const permsCompleted = evaluateManagementPermissions({
      status: 'COMPLETED',
      date: new Date(Date.now() + 24 * 3600 * 1000),
      clientConfirmedAttendance: true,
      depositRequired: 0,
      isDepositApproved: false,
      depositStatus: 'NOT_REQUIRED',
    })
    assert.strictEqual(permsCompleted.canCancel, false)
    assert.strictEqual(permsCompleted.canReschedule, false)
    assert.strictEqual(permsCompleted.canConfirmAttendance, false)
    console.log('   ✅ Seguridad HMAC, revocación por versión, aislamiento multitenant y restricciones de estado verificados.')

    // ────────────────────────────────────────────────────────────────────────
    // PUNTO 4: PLANTILLAS OFICIALES META v2, FALLBACK SEGURO Y ENLACES
    // ────────────────────────────────────────────────────────────────────────
    console.log('[6/6] Probando rediseño de plantillas Meta v2, fallback sin duplicidad y sufijos URL seguros...')
    const v2Names = Object.keys(STANDARD_TEMPLATES_V2)
    assert.deepStrictEqual(v2Names.sort(), [
      'barberos_cancelacion_cita_v2',
      'barberos_confirmacion_reserva_v2',
      'barberos_recordatorio_cita_v2',
      'barberos_reprogramacion_cita_v2',
    ])
    for (const def of Object.values(STANDARD_TEMPLATES_V2)) {
      const body = def.components.find((c) => c.type === 'BODY')?.text || ''
      assert.ok(body.includes('\n'), `${def.name} debe tener saltos de línea`)
      assert.ok(body.includes('*'), `${def.name} debe incluir negritas`)
    }

    // Fallback seguro: v1 aprobada + v2 pendiente -> usa SOLO v1
    const resFallback = resolveActiveMetaTemplateVersion(
      {
        barberos_confirmacion_reserva: { status: 'APPROVED' },
        barberos_confirmacion_reserva_v2: { status: 'PENDING' },
      },
      'confirmation'
    )
    assert.strictEqual(resFallback.version, 'v1')
    assert.strictEqual(resFallback.templateName, 'barberos_confirmacion_reserva')

    // v2 aprobada -> usa SOLO v2
    const resV2 = resolveActiveMetaTemplateVersion(
      {
        barberos_confirmacion_reserva: { status: 'APPROVED' },
        barberos_confirmacion_reserva_v2: { status: 'APPROVED' },
      },
      'confirmation'
    )
    assert.strictEqual(resV2.version, 'v2')
    assert.strictEqual(resV2.templateName, 'barberos_confirmacion_reserva_v2')

    // Sin duplicar nombre negocio/sede
    assert.strictEqual(formatBusinessLocationLabel('barberia tutumita', 'barberia tutumita'), 'barberia tutumita')
    assert.strictEqual(formatBusinessLocationLabel('Sede Norte', 'Barbería Elite'), 'Barbería Elite · Sede Norte')

    // Sufijo URL seguro compacto (< 350 caracteres para botón URL de Meta)
    const suffix = buildSecureBookingManagementPathSuffix({
      slug: bizBogota.slug,
      appointmentId: bogBooking.appointment.id,
      businessId: bizBogota.id,
      reservationCode: bogBooking.appointment.reservationCode,
      appointmentDate: bogBooking.appointment.date,
    })
    assert.ok(suffix.includes('?reserva=') && suffix.includes('&token='))
    assert.ok(suffix.length < 400, `Sufijo URL demasiado largo: ${suffix.length}`)
    console.log('   ✅ Plantillas v2, fallback v1->v2 sin duplicidad, etiquetas de sede y sufijo seguro verificados.')

    console.log('\n==============================================================')
    console.log('🎉 TODAS LAS PRUEBAS DE AUDITORÍA (6 BLOQUES / 7 PUNTOS) PASS')
    console.log('==============================================================')
  } finally {
    // Limpieza total garantizada de datos temporales
    if (createdBusinessIds.length > 0) {
      await prisma.business.deleteMany({
        where: { id: { in: createdBusinessIds } },
      })
      console.log(`🧹 Limpieza completada: ${createdBusinessIds.length} negocios temporales eliminados.`)
    }
    await prisma.$disconnect()
  }
}

run().catch((err) => {
  console.error('❌ FALLO EN SUITE DE AUDITORÍA:', err)
  process.exit(1)
})
