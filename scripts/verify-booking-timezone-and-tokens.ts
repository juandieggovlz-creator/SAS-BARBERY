import { createZonedDate, getZonedDateParts, formatDateTimeLocalized, normalizeBookingDateInput } from '../lib/timezone'
import { generateAppointmentManagementToken, verifyAppointmentManagementToken, buildSecureBookingManagementUrl } from '../lib/booking/booking-token'

async function runTests() {
  console.log('--- INICIANDO SUITE DE PRUEBAS AUTOMATIZADAS BARBEROS ---')

  // 1. Prueba de Zona Horaria (9:00 AM Colombia -> 14:00 UTC)
  console.log('\n[PRUEBA 1] Creación y formateo de hora 9:00 AM Colombia:')
  const dBogota = createZonedDate(2026, 12, 2, 9, 0, 0, 0, 'America/Bogota')
  console.log('ISO Instante UTC:', dBogota.toISOString())
  if (dBogota.toISOString() !== '2026-12-02T14:00:00.000Z') {
    throw new Error(`Fallo en instante UTC para Colombia. Esperado 14:00:00.000Z, obtenido: ${dBogota.toISOString()}`)
  }
  const formattedBogota = formatDateTimeLocalized(dBogota, 'America/Bogota')
  console.log('Formateado Colombia:', formattedBogota.formattedTime, '|', formattedBogota.formattedDate)
  if (!formattedBogota.formattedTime.toLowerCase().includes('9:00')) {
    throw new Error(`Fallo en formateo local de Colombia. Obtenido: ${formattedBogota.formattedTime}`)
  }
  console.log('✅ PRUEBA 1 SUPERADA: 9:00 AM Colombia se interpreta y formatea como 9:00 AM exactas (14:00 UTC en BD).')

  // 2. Prueba Multi-Tenant de Negocios en otras Zonas Horarias (ej. Madrid UTC+1 en invierno)
  console.log('\n[PRUEBA 2] Creación en negocio con zona horaria Europe/Madrid (9:00 AM local):')
  const dMadrid = createZonedDate(2026, 12, 2, 9, 0, 0, 0, 'Europe/Madrid')
  console.log('ISO Instante UTC Madrid:', dMadrid.toISOString())
  if (dMadrid.toISOString() !== '2026-12-02T08:00:00.000Z') {
    throw new Error(`Fallo en instante UTC para Madrid. Esperado 08:00:00.000Z, obtenido: ${dMadrid.toISOString()}`)
  }
  const formattedMadrid = formatDateTimeLocalized(dMadrid, 'Europe/Madrid')
  console.log('Formateado Madrid:', formattedMadrid.formattedTime)
  if (!formattedMadrid.formattedTime.toLowerCase().includes('9:00')) {
    throw new Error(`Fallo en formateo local de Madrid. Obtenido: ${formattedMadrid.formattedTime}`)
  }
  console.log('✅ PRUEBA 2 SUPERADA: El sistema es 100% dinámico multi-tenant para cualquier zona horaria sin hardcodear UTC-5.')

  // 3. Prueba de Normalización de Inputs sin Offset
  console.log('\n[PRUEBA 3] Normalización de strings ISO planos (ej. desde frontend "2026-12-02T09:00:00"):')
  const normalized = normalizeBookingDateInput('2026-12-02T09:00:00', 'America/Bogota')
  console.log('Normalizado ISO:', normalized.toISOString())
  if (normalized.toISOString() !== '2026-12-02T14:00:00.000Z') {
    throw new Error(`Fallo en normalización. Esperado 14:00:00.000Z, obtenido: ${normalized.toISOString()}`)
  }
  console.log('✅ PRUEBA 3 SUPERADA: Strings planos se convierten fielmente a la hora del negocio sin desfase de 5 horas.')

  // 4. Prueba de Generación y Validación de Token Criptográfico Seguro
  console.log('\n[PRUEBA 4] Generación y verificación de token de gestión de reserva:')
  const token = generateAppointmentManagementToken({
    appointmentId: 'appt-test-12345',
    businessId: 'biz-test-67890',
    reservationCode: 'WAPP-20261130-TEST01',
    appointmentDate: new Date('2026-12-02T14:00:00.000Z'),
  })
  console.log('Token generado (longitud):', token.length, 'caracteres')

  const verifyValid = verifyAppointmentManagementToken(token)
  if (!verifyValid.valid || !verifyValid.payload) {
    throw new Error(`Fallo al verificar token válido: ${verifyValid.error}`)
  }
  if (
    verifyValid.payload.appointmentId !== 'appt-test-12345' ||
    verifyValid.payload.businessId !== 'biz-test-67890' ||
    verifyValid.payload.reservationCode !== 'WAPP-20261130-TEST01'
  ) {
    throw new Error('Payload del token no coincide con los datos originales')
  }
  console.log('✅ Verificación de token legítimo exitosa.')

  // 5. Prueba de Detección de Manipulación (Anti-Tampering)
  console.log('\n[PRUEBA 5] Detección de token manipulado:')
  const tamperedToken = token.slice(0, -5) + 'AAAAA'
  const verifyTampered = verifyAppointmentManagementToken(tamperedToken)
  if (verifyTampered.valid) {
    throw new Error('FALLO DE SEGURIDAD: Token manipulado fue aceptado como válido')
  }
  console.log('Resultado esperado:', verifyTampered.error)
  console.log('✅ PRUEBA 5 SUPERADA: Token manipulado es rechazado inmediatamente.')

  // 6. Prueba de URL Segura de Gestión
  console.log('\n[PRUEBA 6] Construcción de URL segura de autogestión:')
  const secureUrl = buildSecureBookingManagementUrl({
    slug: 'barberia-tutumita',
    appointmentId: 'appt-test-12345',
    businessId: 'biz-test-67890',
    reservationCode: 'WAPP-20261130-TEST01',
    appointmentDate: new Date('2026-12-02T14:00:00.000Z'),
  })
  console.log('URL Segura generada:', secureUrl)
  if (!secureUrl.includes('/b/barberia-tutumita?reserva=') || !secureUrl.includes('&token=')) {
    throw new Error('URL segura no contiene estructura esperada')
  }
  console.log('✅ PRUEBA 6 SUPERADA: La URL contiene código de reserva y token de seguridad HMAC.')

  console.log('\n=========================================')
  console.log('🎉 TODAS LAS 6 PRUEBAS EJECUTADAS CON ÉXITO')
  console.log('=========================================\n')
}

runTests().catch((err) => {
  console.error('❌ ERROR EN PRUEBAS:', err)
  process.exit(1)
})
