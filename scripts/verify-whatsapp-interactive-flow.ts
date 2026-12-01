import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { prisma } from '../lib/prisma'
import { encryptData } from '../lib/crypto'
import { MetaCloudProvider } from '../lib/whatsapp/meta-provider'
import { WhatsAppInteractiveMessageSpec } from '../lib/whatsapp/types'
import { parseFlexibleCustomDate } from '../lib/whatsapp/conversation-engine'
import { resolveAppointmentFinancials } from '../lib/booking/booking-metadata'
import { POST as whatsappWebhookPOST } from '../app/api/webhooks/whatsapp/route'

interface CapturedInteractiveCall {
  to: string
  spec: WhatsAppInteractiveMessageSpec
  builtPayload: Record<string, any>
}

function validateOfficialMetaInteractiveLimits(payload: Record<string, any>) {
  assert.ok(['button', 'list', 'cta_url'].includes(payload.type), `Invalid type: ${payload.type}`)
  assert.ok(payload.body?.text && payload.body.text.length <= 1024, 'Body text exceeds 1024 chars')
  if (payload.header?.text) {
    assert.ok(payload.header.text.length <= 60, `Header exceeds 60 chars: ${payload.header.text}`)
  }
  if (payload.footer?.text) {
    assert.ok(payload.footer.text.length <= 60, `Footer exceeds 60 chars: ${payload.footer.text}`)
  }

  if (payload.type === 'button') {
    const buttons = payload.action?.buttons || []
    assert.ok(buttons.length >= 1 && buttons.length <= 3, `Buttons count out of range: ${buttons.length}`)
    const titles = new Set<string>()
    const ids = new Set<string>()
    for (const btn of buttons) {
      assert.equal(btn.type, 'reply')
      assert.ok(btn.reply.id.length >= 1 && btn.reply.id.length <= 256, `Invalid button id: ${btn.reply.id}`)
      assert.ok(
        btn.reply.title.length >= 1 && btn.reply.title.length <= 20,
        `Button title exceeds 20 chars (${btn.reply.title.length}): "${btn.reply.title}"`
      )
      assert.ok(!ids.has(btn.reply.id), `Duplicate button id: ${btn.reply.id}`)
      assert.ok(!titles.has(btn.reply.title.toLowerCase()), `Duplicate button title: ${btn.reply.title}`)
      ids.add(btn.reply.id)
      titles.add(btn.reply.title.toLowerCase())
    }
  }

  if (payload.type === 'list') {
    const buttonText = payload.action?.button || ''
    assert.ok(buttonText.length >= 1 && buttonText.length <= 20, `List button exceeds 20 chars: ${buttonText}`)
    const sections = payload.action?.sections || []
    assert.ok(sections.length >= 1 && sections.length <= 10, `Invalid sections count: ${sections.length}`)
    let totalRows = 0
    const rowIds = new Set<string>()
    for (const sec of sections) {
      if (sections.length > 1) {
        assert.ok(sec.title && sec.title.length <= 24, `Missing or long section title: ${sec.title}`)
      }
      assert.ok(sec.rows.length >= 1, 'Empty section rows')
      for (const row of sec.rows) {
        totalRows++
        assert.ok(row.id.length >= 1 && row.id.length <= 200, `Invalid row id: ${row.id}`)
        assert.ok(
          row.title.length >= 1 && row.title.length <= 24,
          `Row title exceeds 24 chars (${row.title.length}): "${row.title}"`
        )
        if (row.description) {
          assert.ok(
            row.description.length <= 72,
            `Row description exceeds 72 chars (${row.description.length}): "${row.description}"`
          )
        }
        assert.ok(!rowIds.has(row.id), `Duplicate row id: ${row.id}`)
        rowIds.add(row.id)
      }
    }
    assert.ok(totalRows >= 1 && totalRows <= 10, `Total list rows exceeds Meta limit of 10: ${totalRows}`)
  }
}

async function sendSignedWebhookEvent(params: {
  phoneNumberId: string
  wabaId: string
  customerPhone: string
  customerName: string
  message: Record<string, any>
}) {
  const secret = process.env.META_APP_SECRET || 'test_secret'
  const bodyObj = {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: params.wabaId,
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: '15559998877',
                phone_number_id: params.phoneNumberId,
              },
              contacts: [
                {
                  profile: { name: params.customerName },
                  wa_id: params.customerPhone,
                },
              ],
              messages: [params.message],
            },
          },
        ],
      },
    ],
  }

  const rawBody = JSON.stringify(bodyObj)
  const hmac = crypto.createHmac('sha256', secret).update(rawBody).digest('hex')
  const req = new Request('http://localhost:3000/api/webhooks/whatsapp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-hub-signature-256': `sha256=${hmac}`,
    },
    body: rawBody,
  })

  const res = await whatsappWebhookPOST(req)
  assert.equal(res.status, 200, 'Webhook POST should return 200 OK')
}

async function main() {
  console.log('=== 1. Validating Meta Official Limit Sanitizer & Custom Date Parser ===')
  const overLimitButtons = MetaCloudProvider.buildInteractivePayload({
    type: 'button',
    headerText: 'Encabezado extremadamente largo que supera los sesenta caracteres permitidos por Meta Cloud API',
    bodyText: 'Texto de prueba',
    footerText: 'Pie de página muy largo que también supera los sesenta caracteres máximos oficiales',
    buttons: [
      { id: 'BTN_1', title: 'Título demasiado largo para un botón de Meta' },
      { id: 'BTN_2', title: 'Título demasiado largo para un botón de Meta' },
      { id: 'BTN_3', title: 'Opción tres válida' },
      { id: 'BTN_4', title: 'Cuarto botón extra que debe recortarse' },
    ],
  })
  validateOfficialMetaInteractiveLimits(overLimitButtons)
  assert.equal((overLimitButtons.action as any).buttons.length, 3)

  const overLimitList = MetaCloudProvider.buildInteractivePayload({
    type: 'list',
    bodyText: 'Catálogo extenso',
    buttonText: 'Botón que tiene más de veinte caracteres',
    sections: [
      {
        rows: Array.from({ length: 14 }, (_, i) => ({
          id: `ROW_${i + 1}`,
          title: `Servicio Especial Premium Número ${i + 1} con Corte`,
          description:
            'Descripción sumamente extensa que sobrepasa los setenta y dos caracteres permitidos por la API oficial de WhatsApp',
        })),
      },
    ],
  })
  validateOfficialMetaInteractiveLimits(overLimitList)

  const refDate = new Date(2026, 10, 30, 10, 0, 0) // 30 Nov 2026
  assert.equal(parseFlexibleCustomDate('15/12', refDate), '2026-12-15')
  assert.equal(parseFlexibleCustomDate('2026-12-20', refDate), '2026-12-20')
  assert.equal(parseFlexibleCustomDate('5 de diciembre', refDate), '2026-12-05')
  assert.equal(parseFlexibleCustomDate('mañana', refDate), '2026-12-01')
  console.log('✓ Meta limits & custom date parser verified!')

  // Interceptar envíos salientes a Meta API para validar cada payload interactivo real generado
  const capturedInteractive: CapturedInteractiveCall[] = []
  const origSendInteractive = MetaCloudProvider.sendInteractiveMessage.bind(MetaCloudProvider)
  const origSendTemplate = MetaCloudProvider.sendTemplateMessage.bind(MetaCloudProvider)
  const origSendText = MetaCloudProvider.sendTextMessage.bind(MetaCloudProvider)

  MetaCloudProvider.sendInteractiveMessage = async ({ to, interactive }) => {
    const builtPayload = MetaCloudProvider.buildInteractivePayload(interactive)
    validateOfficialMetaInteractiveLimits(builtPayload)
    capturedInteractive.push({ to, spec: interactive, builtPayload })
    return {
      success: true,
      messageId: `wamid.TEST_INT_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      rawResponse: { messaging_product: 'whatsapp' },
    }
  }

  MetaCloudProvider.sendTemplateMessage = async ({ templateName }) => {
    return {
      success: true,
      messageId: `wamid.TEST_TPL_${templateName}_${Date.now()}`,
      rawResponse: { messaging_product: 'whatsapp' },
    }
  }

  MetaCloudProvider.sendTextMessage = async () => {
    return {
      success: true,
      messageId: `wamid.TEST_TXT_${Date.now()}`,
      rawResponse: { messaging_product: 'whatsapp' },
    }
  }

  const testSlug = `test-interactive-${Date.now()}`
  const testPhoneId = `PID_${Date.now()}`
  const testWabaId = `WABA_${Date.now()}`
  const customerPhone = '573009998877'
  let createdBusinessId: string | null = null

  try {
    console.log('\n=== 2. Provisioning Isolated Multitenant Test Barbería ===')
    const business = await prisma.business.create({
      data: {
        name: 'Barbería Interactiva Test',
        slug: testSlug,
        phone: '+573001112233',
        address: 'Calle 85 #12-40',
        status: 'TRIAL',
        trialEndsAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
        page: {
          create: {
            businessHours: JSON.stringify(
              Array.from({ length: 7 }, (_, idx) => ({
                dayIndex: idx,
                day: ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'][idx],
                isOpen: true,
                openTime: '08:00',
                closeTime: '21:00',
              }))
            ),
          },
        },
      },
    })
    createdBusinessId = business.id

    await prisma.whatsAppIntegration.create({
      data: {
        businessId: business.id,
        isEnabled: true,
        provider: 'META',
        connectionStatus: 'CONNECTED',
        phoneNumber: '+15559998877',
        metaPhoneNumberId: testPhoneId,
        metaWabaId: testWabaId,
        metaAccessToken: encryptData('EAATestTokenValidForMock123456'),
        botEnabled: true,
        bookingEnabled: true,
        allowBarberSelection: true,
        metaTemplatesData: {
          barberos_confirmacion_reserva: { name: 'barberos_confirmacion_reserva', status: 'APPROVED' },
          barberos_recordatorio_cita: { name: 'barberos_recordatorio_cita', status: 'APPROVED' },
          barberos_reprogramacion_cita: { name: 'barberos_reprogramacion_cita', status: 'APPROVED' },
          barberos_cancelacion_cita: { name: 'barberos_cancelacion_cita', status: 'APPROVED' },
        },
      },
    })

    // Crear 11 servicios para probar paginación (> 10 filas) + nombres largos
    const createdServices = []
    for (let i = 1; i <= 11; i++) {
      const s = await prisma.service.create({
        data: {
          businessId: business.id,
          name: i === 1 ? 'Corte Ejecutivo Premium Con Asesoría' : i === 2 ? 'Perfilado de Barba con Toalla Caliente' : `Servicio Especial ${i}`,
          price: 20000 + i * 5000,
          duration: 30,
          isActive: true,
        },
      })
      createdServices.push(s)
    }

    const barber1 = await prisma.barber.create({
      data: {
        businessId: business.id,
        name: 'Andrés Morales',
        specialty: 'Fade & Clásicos',
        status: 'ACTIVE',
      },
    })
    const barber2 = await prisma.barber.create({
      data: {
        businessId: business.id,
        name: 'Camilo Ríos',
        specialty: 'Barba & Diseño',
        status: 'ACTIVE',
      },
    })

    // Crear fecha bloqueada completa para probar persistencia cuando no hay disponibilidad
    const blockedDateObj = new Date()
    blockedDateObj.setDate(blockedDateObj.getDate() + 4)
    const blockedDateStr = `${blockedDateObj.getFullYear()}-${String(blockedDateObj.getMonth() + 1).padStart(2, '0')}-${String(blockedDateObj.getDate()).padStart(2, '0')}`
    await prisma.barberBlock.create({
      data: {
        barberId: barber1.id,
        date: new Date(blockedDateObj.getFullYear(), blockedDateObj.getMonth(), blockedDateObj.getDate(), 12, 0, 0),
        startTime: '00:00',
        endTime: '23:59',
        reason: 'Día libre completo',
      },
    })

    let msgSeq = 1
    const nextMsgId = () => `wamid.INBOUND_TEST_${Date.now()}_${msgSeq++}`

    console.log('\n=== 3. Step-by-Step Webhook Simulation (button_reply & list_reply) ===')

    // Paso 1: Saludo inicial -> Menú Principal con Botones Nativos + link web
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: { id: nextMsgId(), from: customerPhone, type: 'text', text: { body: 'Hola' } },
    })
    let lastMsg = capturedInteractive.at(-1)!
    assert.equal(lastMsg.builtPayload.type, 'button', 'Main menu must use native reply buttons')
    assert.ok(lastMsg.builtPayload.body.text.includes(`/b/${testSlug}`), 'Main menu must include public web link')
    assert.equal(lastMsg.builtPayload.action.buttons[0].reply.id, 'MENU_BOOK')
    console.log('✓ 3.1 Main Menu rendered with native reply buttons & public booking link')

    // Paso 2: Clic en botón nativo MENU_BOOK -> Lista Interactiva de Servicios Paginada
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'button_reply',
          button_reply: { id: 'MENU_BOOK', title: '📅 Reservar cita' },
        },
      },
    })
    lastMsg = capturedInteractive.at(-1)!
    assert.equal(lastMsg.builtPayload.type, 'list', 'Services must use native interactive list')
    const page1RowIds = lastMsg.builtPayload.action.sections.flatMap((s: any) => s.rows.map((r: any) => r.id))
    assert.ok(page1RowIds.includes('SVC_PAGE:1'), 'Services list must include pagination row SVC_PAGE:1')
    console.log('✓ 3.2 Services rendered as paginated native interactive list (<= 10 rows)')

    // Paso 3: Probar paginación de servicios (SVC_PAGE:1) y regreso (SVC_PAGE:0)
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'list_reply',
          list_reply: { id: 'SVC_PAGE:1', title: '➡️ Más servicios' },
        },
      },
    })
    lastMsg = capturedInteractive.at(-1)!
    const page2RowIds = lastMsg.builtPayload.action.sections.flatMap((s: any) => s.rows.map((r: any) => r.id))
    assert.ok(page2RowIds.includes('SVC_PAGE:0'), 'Page 2 must include previous page navigation')

    // Paso 4: Seleccionar Servicio 1, luego Agregar Servicio 2 y Servicio 3, luego Eliminar Servicio 3
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'list_reply',
          list_reply: { id: `SVC_ADD:${createdServices[0].id}`, title: 'Servicio 1' },
        },
      },
    })
    lastMsg = capturedInteractive.at(-1)!
    assert.equal(lastMsg.builtPayload.type, 'button', '1-service cart uses quick reply buttons')

    // Clic en "➕ Otro servicio" (SVC_ADD_MORE)
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'button_reply',
          button_reply: { id: 'SVC_ADD_MORE', title: '➕ Otro servicio' },
        },
      },
    })
    // Agregar Servicio 2
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'list_reply',
          list_reply: { id: `SVC_ADD:${createdServices[1].id}`, title: 'Servicio 2' },
        },
      },
    })
    // Agregar Servicio 3
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'list_reply',
          list_reply: { id: 'SVC_ADD_MORE', title: '➕ Agregar servicio' },
        },
      },
    })
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'list_reply',
          list_reply: { id: `SVC_ADD:${createdServices[2].id}`, title: 'Servicio 3' },
        },
      },
    })
    lastMsg = capturedInteractive.at(-1)!
    const cartRowIds = lastMsg.builtPayload.action.sections.flatMap((s: any) => s.rows.map((r: any) => r.id))
    assert.ok(cartRowIds.includes(`SVC_REM:${createdServices[2].id}`), 'Cart must allow removing individual services')

    // Quitar Servicio 3 (SVC_REM) -> quedan Servicio 1 + Servicio 2 (60 min totales)
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'list_reply',
          list_reply: { id: `SVC_REM:${createdServices[2].id}`, title: 'Quitar Servicio 3' },
        },
      },
    })
    console.log('✓ 3.3 Multi-service add & remove cart verified ([Svc1, Svc2] = 60 min)')

    // Continuar a Barberos (SVC_CONTINUE)
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'list_reply',
          list_reply: { id: 'SVC_CONTINUE', title: '➡️ Continuar reserva' },
        },
      },
    })
    lastMsg = capturedInteractive.at(-1)!
    assert.equal(lastMsg.builtPayload.type, 'list', 'Barbers must use native interactive list')

    // Seleccionar Barbero 1 (BARBER_SEL)
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'list_reply',
          list_reply: { id: `BARBER_SEL:${barber1.id}`, title: `💈 ${barber1.name}` },
        },
      },
    })
    lastMsg = capturedInteractive.at(-1)!
    assert.equal(lastMsg.builtPayload.type, 'list', 'Dates must use native interactive list')
    console.log('✓ 3.4 Barber selected via list_reply; Date interactive list displayed')

    // Paso 5: Probar PERSISTENCIA cuando el cliente elige una fecha personalizada SIN disponibilidad
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'list_reply',
          list_reply: { id: 'DATE_CUSTOM', title: '✍️ Otra fecha exacta' },
        },
      },
    })
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'text',
        text: { body: blockedDateStr },
      },
    })
    const convAfterUnavailable = await prisma.whatsAppConversation.findUnique({
      where: { businessId_customerPhone: { businessId: business.id, customerPhone } },
    })
    assert.equal(convAfterUnavailable?.state, 'SELECTING_DATE', 'Must stay in SELECTING_DATE when date has 0 slots')
    assert.equal(convAfterUnavailable?.selectedBarberId, barber1.id, 'Must preserve selected barber')
    assert.deepEqual(
      (convAfterUnavailable?.metadata as any)?.selectedServiceIds,
      [createdServices[0].id, createdServices[1].id],
      'Must preserve multi-service cart after unavailable date!'
    )
    console.log('✓ 3.5 Conversational persistence verified: unavailable custom date preserved services & barber')

    // Paso 6: Seleccionar una fecha válida abierta (mañana + 1 = pasado mañana)
    const openDateObj = new Date()
    openDateObj.setDate(openDateObj.getDate() + 2)
    const openDateStr = `${openDateObj.getFullYear()}-${String(openDateObj.getMonth() + 1).padStart(2, '0')}-${String(openDateObj.getDate()).padStart(2, '0')}`

    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'list_reply',
          list_reply: { id: `DATE_SEL:${openDateStr}`, title: 'Fecha elegida' },
        },
      },
    })
    lastMsg = capturedInteractive.at(-1)!
    assert.equal(lastMsg.builtPayload.type, 'list', 'Time slots must use paginated interactive list')
    const slotRowIds = lastMsg.builtPayload.action.sections.flatMap((s: any) => s.rows.map((r: any) => r.id))
    assert.ok(slotRowIds.includes('SLOT_PAGE:1'), 'Time slots must paginate via SLOT_PAGE:1')

    // Paginar horarios a página 2 (SLOT_PAGE:1) y elegir un horario
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'list_reply',
          list_reply: { id: 'SLOT_PAGE:1', title: '➡️ Más horarios' },
        },
      },
    })
    lastMsg = capturedInteractive.at(-1)!
    const page2Slots = lastMsg.builtPayload.action.sections[0].rows
    const firstPage2SlotId: string = page2Slots[0].id
    assert.ok(firstPage2SlotId.startsWith('SLOT_SEL:'), 'Slot row id must start with SLOT_SEL:')

    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: '🔥 El Capo 💈',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'list_reply',
          list_reply: { id: firstPage2SlotId, title: page2Slots[0].title },
        },
      },
    })
    // Primera reserva: debe solicitar el nombre completo explícito (NO usar el apodo con emojis de WhatsApp)
    lastMsg = capturedInteractive.at(-1)!
    assert.equal(lastMsg.builtPayload.type, 'button', 'Client name prompt must provide escape reply buttons')
    assert.ok(
      lastMsg.builtPayload.body.text.includes('nombre completo'),
      'First booking must ask for explicit client full name instead of WhatsApp nickname'
    )

    // Probar validación de nombre inválido (emojis/números) sin perder el progreso
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: '🔥 El Capo 💈',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'text',
        text: { body: '🔥💈 12345' },
      },
    })
    lastMsg = capturedInteractive.at(-1)!
    assert.ok(
      lastMsg.builtPayload.body.text.includes('⚠️'),
      'Invalid client name must reprompt politely without resetting booking'
    )

    // Enviar nombre real válido -> pasa al resumen de reserva con el nombre confirmado
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: '🔥 El Capo 💈',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'text',
        text: { body: 'carlos mendoza' },
      },
    })
    lastMsg = capturedInteractive.at(-1)!
    assert.equal(lastMsg.builtPayload.type, 'button', 'Booking summary must use native reply buttons')
    assert.ok(
      lastMsg.builtPayload.body.text.includes('Carlos Mendoza'),
      'Booking summary must display the client-confirmed full name'
    )
    console.log('✓ 3.6 Paginated time slots, Explicit Client Identification & Booking Summary verified')

    // Paso 7: Navegación hacia atrás / modificación puntual desde el resumen (BOOK_EDIT -> EDIT_STEP_BARBER -> Barber 2)
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'button_reply',
          button_reply: { id: 'BOOK_EDIT', title: '✏️ Modificar datos' },
        },
      },
    })
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'list_reply',
          list_reply: { id: 'EDIT_STEP_BARBER', title: '💈 Cambiar barbero' },
        },
      },
    })
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'list_reply',
          list_reply: { id: `BARBER_SEL:${barber2.id}`, title: `💈 ${barber2.name}` },
        },
      },
    })
    // Al cambiar de barbero con fecha ya elegida, salta directo a horarios disponibles de esa misma fecha para Barber 2!
    lastMsg = capturedInteractive.at(-1)!
    const barber2SlotId: string = lastMsg.builtPayload.action.sections[0].rows[0].id
    assert.ok(barber2SlotId.endsWith(`|${barber2.id}`), 'Slot must belong to newly selected Barber 2 while keeping date & services!')

    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'list_reply',
          list_reply: { id: barber2SlotId, title: 'Horario Barber 2' },
        },
      },
    })
    console.log('✓ 3.7 Step-back editing preserved services & date seamlessly')

    // Paso 8: Confirmar Reserva (BOOK_CONFIRM) y verificar sincronización + UNIFICACIÓN sin mensaje redundante
    const interactiveCountBeforeConfirm = capturedInteractive.length
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: '🔥 El Capo 💈',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'button_reply',
          button_reply: { id: 'BOOK_CONFIRM', title: '✅ Confirmar cita' },
        },
      },
    })

    // Verificar que NO se envió un segundo mensaje conversacional redundante cuando la plantilla oficial ya se despachó
    assert.equal(
      capturedInteractive.length,
      interactiveCountBeforeConfirm,
      'Must NOT send a redundant conversational message after official confirmation template succeeds'
    )

    const dbAppts = await prisma.appointment.findMany({
      where: { businessId: business.id },
      include: { service: true, barber: true, client: true },
    })
    assert.equal(dbAppts.length, 1, 'Exactly 1 centralized appointment must be created')
    const bookedAppt = dbAppts[0]
    const fin = resolveAppointmentFinancials(bookedAppt)
    assert.equal(bookedAppt.client.name, 'Carlos Mendoza', 'Booked client must use explicitly confirmed name, never WhatsApp nickname')
    assert.equal(bookedAppt.barberId, barber2.id)
    assert.equal(fin.meta.services?.length, 2, 'Multi-service metadata must be saved in centralized booking')
    assert.equal(fin.totalDuration, 60, 'Combined duration must be 60 min')
    assert.equal(
      fin.totalPrice,
      Number(createdServices[0].price) + Number(createdServices[1].price),
      'Combined price must match sum of selected services'
    )
    console.log(`✓ 3.8 Centralized multi-service booking synced with confirmed name & single unified confirmation: ${bookedAppt.reservationCode}`)

    // Paso 9: Reprogramación mediante botones nativos (MENU_MY_APPTS -> APPT_RESCHEDULE -> nueva fecha/hora -> BOOK_CONFIRM)
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'button_reply',
          button_reply: { id: 'MENU_MY_APPTS', title: '📋 Mis citas' },
        },
      },
    })
    lastMsg = capturedInteractive.at(-1)!
    assert.equal(lastMsg.builtPayload.type, 'button', 'Single active appointment opens interactive action buttons directly')

    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'button_reply',
          button_reply: { id: `APPT_RESCHEDULE:${bookedAppt.id}`, title: '🔄 Reprogramar' },
        },
      },
    })

    const reschedDateObj = new Date()
    reschedDateObj.setDate(reschedDateObj.getDate() + 3)
    const reschedDateStr = `${reschedDateObj.getFullYear()}-${String(reschedDateObj.getMonth() + 1).padStart(2, '0')}-${String(reschedDateObj.getDate()).padStart(2, '0')}`

    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'list_reply',
          list_reply: { id: `DATE_SEL:${reschedDateStr}`, title: 'Nueva fecha' },
        },
      },
    })
    lastMsg = capturedInteractive.at(-1)!
    const newSlotRow = lastMsg.builtPayload.action.sections[0].rows[2]

    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'list_reply',
          list_reply: { id: newSlotRow.id, title: newSlotRow.title },
        },
      },
    })
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'button_reply',
          button_reply: { id: 'BOOK_CONFIRM', title: '✅ Confirmar cita' },
        },
      },
    })

    const apptsAfterResched = await prisma.appointment.findMany({ where: { businessId: business.id } })
    assert.equal(apptsAfterResched.length, 1, 'Reschedule must update existing appointment without duplicating')
    assert.equal(apptsAfterResched[0].reservationCode, bookedAppt.reservationCode)
    console.log('✓ 3.9 Native interactive rescheduling verified without duplicate records')

    // Paso 10: Cancelación en 2 pasos con botones nativos (abortar primero y confirmar después)
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'button_reply',
          button_reply: { id: 'MENU_MY_APPTS', title: '📋 Ver mis citas' },
        },
      },
    })
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'button_reply',
          button_reply: { id: `APPT_CANCEL_REQ:${bookedAppt.id}`, title: '❌ Cancelar cita' },
        },
      },
    })
    // Probar botón "No, mantener"
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'button_reply',
          button_reply: { id: `APPT_CANCEL_ABORT:${bookedAppt.id}`, title: '↩️ No, mantener' },
        },
      },
    })
    const stillActive = await prisma.appointment.findUnique({ where: { id: bookedAppt.id } })
    assert.notEqual(stillActive?.status, 'CANCELLED', 'Abort button must keep appointment active')

    // Ahora confirmar cancelación definitiva
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'button_reply',
          button_reply: { id: `APPT_CANCEL_REQ:${bookedAppt.id}`, title: '❌ Cancelar cita' },
        },
      },
    })
    await sendSignedWebhookEvent({
      phoneNumberId: testPhoneId,
      wabaId: testWabaId,
      customerPhone,
      customerName: 'Carlos Prueba',
      message: {
        id: nextMsgId(),
        from: customerPhone,
        type: 'interactive',
        interactive: {
          type: 'button_reply',
          button_reply: { id: `APPT_CANCEL_CONFIRM:${bookedAppt.id}`, title: '✅ Sí, cancelar' },
        },
      },
    })

    const finalAppt = await prisma.appointment.findUnique({ where: { id: bookedAppt.id } })
    assert.equal(finalAppt?.status, 'CANCELLED', 'Appointment must be marked CANCELLED after 2nd step button')
    console.log('✓ 3.10 Two-step native interactive cancellation verified!')
    console.log(`\n🎉 ALL INTERACTIVE TESTS PASSED! Total interactive payloads validated against Meta rules: ${capturedInteractive.length}`)
  } finally {
    MetaCloudProvider.sendInteractiveMessage = origSendInteractive
    MetaCloudProvider.sendTemplateMessage = origSendTemplate
    MetaCloudProvider.sendTextMessage = origSendText

    if (createdBusinessId) {
      await prisma.business.delete({ where: { id: createdBusinessId } }).catch(() => {})
      console.log('✓ Temporary test tenant cleaned up')
    }
    await prisma.$disconnect()
  }
}

main().catch((err) => {
  console.error('TEST FAILED:', err)
  process.exit(1)
})
