import { prisma } from '../prisma'
import { safeDecryptToken } from '@/lib/crypto'

export interface MetaTemplateComponent {
  type: 'HEADER' | 'BODY' | 'FOOTER' | 'BUTTONS'
  text?: string
  format?: 'TEXT' | 'IMAGE' | 'DOCUMENT' | 'VIDEO'
  buttons?: Array<{
    type: 'QUICK_REPLY' | 'URL' | 'PHONE_NUMBER'
    text: string
    url?: string
    phone_number?: string
    example?: string[]
  }>
  example?: {
    body_text?: string[][]
    header_text?: string[]
  }
}

export interface StandardTemplateDefinition {
  name: string
  category: 'UTILITY'
  language: string
  label: string
  description: string
  components: MetaTemplateComponent[]
}

/**
 * Plantillas Oficiales Rediseñadas v2 (UTILITY) de BarberOS para Meta WhatsApp Business API.
 * - Encabezados limpios, emojis moderados, saltos de línea, negritas y variables dinámicas.
 * - Evitan repetir el nombre del negocio y de la sede cuando son idénticos.
 * - Botón "Gestionar mi reserva" apunta al enlace seguro con token criptográfico (`/b/{{1}}`).
 * - Se registran bajo sufijo `_v2` para NO eliminar ni interrumpir las plantillas v1 aprobadas
 *   hasta que Meta apruebe las v2.
 */
export const STANDARD_TEMPLATES_V2: Record<string, StandardTemplateDefinition> = {
  barberos_confirmacion_reserva_v2: {
    name: 'barberos_confirmacion_reserva_v2',
    category: 'UTILITY',
    language: 'es',
    label: 'Confirmación de Reserva (v2)',
    description: 'Confirmación estructurada con detalle completo y botón al portal seguro de autogestión.',
    components: [
      {
        type: 'HEADER',
        format: 'TEXT',
        text: 'Reserva confirmada',
      },
      {
        type: 'BODY',
        text: 'Hola *{{1}}*, tu cita en *{{2}}* ha sido confirmada.\n\n📅 *Fecha:* {{3}}\n⏰ *Hora:* {{4}}\n💈 *Profesional:* {{5}}\n✂️ *Servicios:* {{6}}\n💰 *Total:* {{7}}\n🔖 *Código:* {{8}}\n\nTe esperamos puntualmente. Puedes consultar, reprogramar o cancelar tu cita desde el botón inferior.',
        example: {
          body_text: [
            [
              'Carlos Mendoza',
              'Barbería Elite',
              'Miércoles, 2 de diciembre de 2026',
              '9:00 a. m.',
              'Carlos Ruiz',
              'Corte Clásico + Barba & Toalla Caliente',
              '$55.000 COP',
              'WAPP-20261130-BB50A3',
            ],
          ],
        },
      },
      {
        type: 'FOOTER',
        text: 'Enlace personal y seguro de autogestión',
      },
      {
        type: 'BUTTONS',
        buttons: [
          {
            type: 'URL',
            text: 'Gestionar mi reserva',
            url: 'https://sas-barbery.vercel.app/b/{{1}}',
            example: ['barberia-elite?reserva=WAPP-20261130-BB50A3&token=example_token'],
          },
        ],
      },
    ],
  },

  barberos_recordatorio_cita_v2: {
    name: 'barberos_recordatorio_cita_v2',
    category: 'UTILITY',
    language: 'es',
    label: 'Recordatorio de Cita (v2)',
    description: 'Recordatorio previo estructurado con botones interactivos y acceso al portal seguro.',
    components: [
      {
        type: 'HEADER',
        format: 'TEXT',
        text: 'Recordatorio de tu cita',
      },
      {
        type: 'BODY',
        text: 'Hola *{{1}}*, te recordamos tu próxima cita en *{{2}}*.\n\n📅 *Fecha:* {{3}}\n⏰ *Hora:* {{4}}\n💈 *Profesional:* {{5}}\n✂️ *Servicios:* {{6}}\n🔖 *Código:* {{7}}\n\nConfirma tu asistencia o gestiona tu cita usando los botones inferiores:',
        example: {
          body_text: [
            [
              'Carlos Mendoza',
              'Barbería Elite',
              'Miércoles, 2 de diciembre de 2026',
              '9:00 a. m.',
              'Carlos Ruiz',
              'Corte Clásico + Barba',
              'WAPP-20261130-BB50A3',
            ],
          ],
        },
      },
      {
        type: 'FOOTER',
        text: 'Te esperamos puntualmente',
      },
      {
        type: 'BUTTONS',
        buttons: [
          {
            type: 'QUICK_REPLY',
            text: 'Sí, asistiré',
          },
          {
            type: 'QUICK_REPLY',
            text: 'Reprogramar cita',
          },
          {
            type: 'QUICK_REPLY',
            text: 'Cancelar cita',
          },
          {
            type: 'URL',
            text: 'Gestionar mi reserva',
            url: 'https://sas-barbery.vercel.app/b/{{1}}',
            example: ['barberia-elite?reserva=WAPP-20261130-BB50A3&token=example_token'],
          },
        ],
      },
    ],
  },

  barberos_reprogramacion_cita_v2: {
    name: 'barberos_reprogramacion_cita_v2',
    category: 'UTILITY',
    language: 'es',
    label: 'Reprogramación de Cita (v2)',
    description: 'Aviso estructurado con el nuevo horario confirmado y botón de autogestión.',
    components: [
      {
        type: 'HEADER',
        format: 'TEXT',
        text: 'Cita reprogramada',
      },
      {
        type: 'BODY',
        text: 'Hola *{{1}}*, tu cita en *{{2}}* fue reprogramada con éxito.\n\n📅 *Nueva fecha:* {{3}}\n⏰ *Nueva hora:* {{4}}\n💈 *Profesional:* {{5}}\n✂️ *Servicios:* {{6}}\n🔖 *Código:* {{7}}\n\nTe esperamos en tu nuevo horario. Puedes gestionar tu reserva desde el botón inferior.',
        example: {
          body_text: [
            [
              'Carlos Mendoza',
              'Barbería Elite',
              'Jueves, 3 de diciembre de 2026',
              '11:00 a. m.',
              'Carlos Ruiz',
              'Corte Clásico + Barba',
              'WAPP-20261130-BB50A3',
            ],
          ],
        },
      },
      {
        type: 'FOOTER',
        text: 'Horario actualizado en tiempo real',
      },
      {
        type: 'BUTTONS',
        buttons: [
          {
            type: 'URL',
            text: 'Gestionar mi reserva',
            url: 'https://sas-barbery.vercel.app/b/{{1}}',
            example: ['barberia-elite?reserva=WAPP-20261130-BB50A3&token=example_token'],
          },
        ],
      },
    ],
  },

  barberos_cancelacion_cita_v2: {
    name: 'barberos_cancelacion_cita_v2',
    category: 'UTILITY',
    language: 'es',
    label: 'Cancelación de Cita (v2)',
    description: 'Confirmación clara de cancelación con opción para agendar una nueva visita.',
    components: [
      {
        type: 'HEADER',
        format: 'TEXT',
        text: 'Cita cancelada',
      },
      {
        type: 'BODY',
        text: 'Hola *{{1}}*, te confirmamos que tu cita en *{{2}}* ha sido cancelada.\n\n📅 *Fecha original:* {{3}}\n⏰ *Hora original:* {{4}}\n🔖 *Código:* {{5}}\n\nCuando desees programar una nueva visita, puedes reservar directamente desde el botón inferior.',
        example: {
          body_text: [
            [
              'Carlos Mendoza',
              'Barbería Elite',
              'Miércoles, 2 de diciembre de 2026',
              '9:00 a. m.',
              'WAPP-20261130-BB50A3',
            ],
          ],
        },
      },
      {
        type: 'FOOTER',
        text: 'Gracias por avisarnos',
      },
      {
        type: 'BUTTONS',
        buttons: [
          {
            type: 'URL',
            text: 'Agendar nueva cita',
            url: 'https://sas-barbery.vercel.app/b/{{1}}',
            example: ['barberia-elite'],
          },
        ],
      },
    ],
  },
}

export type MetaTemplateEventType = 'confirmation' | 'reminder' | 'reschedule' | 'cancellation'

export const TEMPLATE_VERSION_MAP: Record<
  MetaTemplateEventType,
  { v2: string; v1: string }
> = {
  confirmation: {
    v2: 'barberos_confirmacion_reserva_v2',
    v1: 'barberos_confirmacion_reserva',
  },
  reminder: {
    v2: 'barberos_recordatorio_cita_v2',
    v1: 'barberos_recordatorio_cita',
  },
  reschedule: {
    v2: 'barberos_reprogramacion_cita_v2',
    v1: 'barberos_reprogramacion_cita',
  },
  cancellation: {
    v2: 'barberos_cancelacion_cita_v2',
    v1: 'barberos_cancelacion_cita',
  },
}

/**
 * Resuelve de forma segura qué versión de plantilla oficial enviar:
 * - Si la v2 está APPROVED -> usa exclusivamente v2.
 * - Si la v2 aún está PENDING/NOT_CREATED y la v1 está APPROVED -> usa exclusivamente v1.
 * - Nunca envía ambas simultáneamente.
 */
export function resolveActiveMetaTemplateVersion(
  templatesData: Record<string, { status?: string }> | null | undefined,
  event: MetaTemplateEventType
): { version: 'v2' | 'v1' | 'none'; templateName: string } {
  const pair = TEMPLATE_VERSION_MAP[event]
  if (templatesData?.[pair.v2]?.status === 'APPROVED') {
    return { version: 'v2', templateName: pair.v2 }
  }
  if (templatesData?.[pair.v1]?.status === 'APPROVED') {
    return { version: 'v1', templateName: pair.v1 }
  }
  return { version: 'none', templateName: pair.v2 }
}

/**
 * 4 Plantillas estándar legadas v1 de BarberOS (conservadas como fallback hasta aprobación de v2).
 */
export const STANDARD_TEMPLATES: Record<string, StandardTemplateDefinition> = {
  barberos_confirmacion_reserva: {
    name: 'barberos_confirmacion_reserva',
    category: 'UTILITY',
    language: 'es',
    label: 'Confirmación de Reserva',
    description: 'Notificación transaccional inmediata cuando el cliente agenda una cita en línea.',
    components: [
      {
        type: 'BODY',
        text: 'Hola {{1}}, tu reserva en {{2}} (Sede {{3}}) para el {{4}} a las {{5}} con el barbero {{6}} ({{7}} por {{8}}) ha sido confirmada con éxito. Código de reserva: {{9}}. Te esperamos puntualmente.',
        example: {
          body_text: [
            ['Carlos Mendoza', 'Barbería Elite', 'Sede Principal', 'Viernes 15 de Octubre', '10:00 AM', 'Andrés Pérez', 'Corte y Perfilado', '$35.000 COP', 'BARB-9876']
          ]
        }
      },
      {
        type: 'BUTTONS',
        buttons: [
          {
            type: 'URL',
            text: 'Ver mi reserva',
            url: 'https://sas-barbery.vercel.app/b/{{1}}',
            example: ['barberia-elite']
          }
        ]
      }
    ]
  },

  barberos_recordatorio_cita: {
    name: 'barberos_recordatorio_cita',
    category: 'UTILITY',
    language: 'es',
    label: 'Recordatorio con Botones Nativos',
    description: 'Recordatorio previo a la cita con 3 botones interactivos de acción rápida.',
    components: [
      {
        type: 'BODY',
        text: 'Hola {{1}}, te recordamos tu cita en {{2}} (Sede {{3}}) para el {{4}} a las {{5}} con {{6}} ({{7}}). Código: {{8}}. Por favor confirma tu asistencia o gestiona tu horario con los botones inferiores:',
        example: {
          body_text: [
            ['Carlos Mendoza', 'Barbería Elite', 'Sede Principal', 'Hoy', '3:00 PM', 'Andrés Pérez', 'Corte Clásico', 'BARB-9876']
          ]
        }
      },
      {
        type: 'BUTTONS',
        buttons: [
          {
            type: 'QUICK_REPLY',
            text: 'Sí, asistiré'
          },
          {
            type: 'QUICK_REPLY',
            text: 'Reprogramar cita'
          },
          {
            type: 'QUICK_REPLY',
            text: 'Cancelar cita'
          }
        ]
      }
    ]
  },

  barberos_reprogramacion_cita: {
    name: 'barberos_reprogramacion_cita',
    category: 'UTILITY',
    language: 'es',
    label: 'Reprogramación de Cita',
    description: 'Notificación cuando se actualiza la fecha u hora de una cita.',
    components: [
      {
        type: 'BODY',
        text: 'Hola {{1}}, tu cita en {{2}} ha sido reprogramada con éxito para el {{3}} a las {{4}} con {{5}} ({{6}}). Código de reserva: {{7}}. Te esperamos en tu nuevo horario.',
        example: {
          body_text: [
            ['Carlos Mendoza', 'Barbería Elite', 'Sábado 16 de Octubre', '11:00 AM', 'Andrés Pérez', 'Corte Clásico', 'BARB-9876']
          ]
        }
      },
      {
        type: 'BUTTONS',
        buttons: [
          {
            type: 'URL',
            text: 'Ver mi cita',
            url: 'https://sas-barbery.vercel.app/b/{{1}}',
            example: ['barberia-elite']
          }
        ]
      }
    ]
  },

  barberos_cancelacion_cita: {
    name: 'barberos_cancelacion_cita',
    category: 'UTILITY',
    language: 'es',
    label: 'Cancelación de Cita',
    description: 'Notificación formal cuando una cita es cancelada por el cliente o la barbería.',
    components: [
      {
        type: 'BODY',
        text: 'Hola {{1}}, te informamos que tu cita en {{2}} programada para el {{3}} a las {{4}} ha sido cancelada. Código: {{5}}. Si deseas agendar en otra oportunidad, puedes hacerlo desde nuestro enlace web.',
        example: {
          body_text: [
            ['Carlos Mendoza', 'Barbería Elite', 'Viernes 15 de Octubre', '10:00 AM', 'BARB-9876']
          ]
        }
      },
      {
        type: 'BUTTONS',
        buttons: [
          {
            type: 'URL',
            text: 'Agendar nueva cita',
            url: 'https://sas-barbery.vercel.app/b/{{1}}',
            example: ['barberia-elite']
          }
        ]
      }
    ]
  }
}

export interface MetaTemplateSyncResult {
  success: boolean
  wabaId: string
  templates: Record<string, {
    id?: string
    name: string
    status: 'APPROVED' | 'PENDING' | 'REJECTED' | 'NOT_CREATED'
    category?: string
    language?: string
    rejectedReason?: string | null
    lastUpdated?: string
  }>
  createdCount: number
  error?: string
}

export class MetaTemplateManager {
  private static GRAPH_VERSION = 'v22.0'
  private static BASE_URL = `https://graph.facebook.com/${MetaTemplateManager.GRAPH_VERSION}`

  /**
   * Consulta las plantillas registradas en la WABA en Meta
   */
  static async fetchRemoteTemplates({
    wabaId,
    accessToken
  }: {
    wabaId: string
    accessToken: string
  }): Promise<{ success: boolean; data?: any[]; error?: string }> {
    try {
      const url = `${this.BASE_URL}/${wabaId}/message_templates?fields=id,name,status,category,language,components,rejected_reason&limit=100`
      const res = await fetch(url, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        }
      })

      const data = await res.json()
      if (!res.ok || data.error) {
        return {
          success: false,
          error: data?.error?.message || `Error HTTP ${res.status} al consultar plantillas de Meta`
        }
      }

      return {
        success: true,
        data: Array.isArray(data.data) ? data.data : []
      }
    } catch (err: any) {
      console.error('[MetaTemplateManager] Error en fetchRemoteTemplates:', err)
      return { success: false, error: err?.message || 'Error de conexión con Meta Graph API' }
    }
  }

  /**
   * Envía la solicitud de creación de una plantilla oficial a Meta
   */
  static async createRemoteTemplate({
    wabaId,
    accessToken,
    template
  }: {
    wabaId: string
    accessToken: string
    template: StandardTemplateDefinition
  }): Promise<{ success: boolean; templateId?: string; status?: string; error?: string }> {
    try {
      const url = `${this.BASE_URL}/${wabaId}/message_templates`
      const payload = {
        name: template.name,
        category: template.category,
        language: template.language,
        components: template.components
      }

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      })

      const data = await res.json()
      if (!res.ok || data.error) {
        const detailedError =
          data?.error?.error_user_msg ||
          data?.error?.message ||
          `Error al crear plantilla ${template.name}`
        return {
          success: false,
          error: detailedError
        }
      }

      return {
        success: true,
        templateId: data.id,
        status: data.status || 'PENDING'
      }
    } catch (err: any) {
      console.error(`[MetaTemplateManager] Error creando plantilla ${template.name}:`, err)
      return { success: false, error: err?.message || 'Error de red creando plantilla' }
    }
  }

  /**
   * Sincroniza y asegura las plantillas requeridas en la WABA de una barbería.
   * Si faltan plantillas estándar, las crea automáticamente.
   */
  static async ensureAndSyncTemplates({
    businessId,
    wabaId,
    accessToken
  }: {
    businessId: string
    wabaId: string
    accessToken: string
  }): Promise<MetaTemplateSyncResult> {
    const cleanWabaId = wabaId.trim()
    const cleanToken = accessToken.trim()

    if (!cleanWabaId || !cleanToken) {
      return {
        success: false,
        wabaId: cleanWabaId,
        templates: {},
        createdCount: 0,
        error: 'WABA ID y Access Token son requeridos para gestionar plantillas.'
      }
    }

    // 1. Obtener plantillas remotas existentes
    const remoteRes = await this.fetchRemoteTemplates({
      wabaId: cleanWabaId,
      accessToken: cleanToken
    })

    if (!remoteRes.success) {
      return {
        success: false,
        wabaId: cleanWabaId,
        templates: {},
        createdCount: 0,
        error: remoteRes.error
      }
    }

    const existingTemplatesMap = new Map<string, any>()
    for (const t of remoteRes.data || []) {
      if (t.name) {
        existingTemplatesMap.set(t.name.toLowerCase(), t)
      }
    }

    const templatesStatus: MetaTemplateSyncResult['templates'] = {}
    let createdCount = 0

    // 2. Registrar estado de las plantillas legadas v1 existentes SIN eliminarlas (fallback seguro)
    for (const [legacyKey] of Object.entries(STANDARD_TEMPLATES)) {
      const existingLegacy = existingTemplatesMap.get(legacyKey.toLowerCase())
      if (existingLegacy) {
        templatesStatus[legacyKey] = {
          id: existingLegacy.id,
          name: existingLegacy.name,
          status: (existingLegacy.status as any) || 'PENDING',
          category: existingLegacy.category,
          language: existingLegacy.language,
          rejectedReason: existingLegacy.rejected_reason || null,
          lastUpdated: new Date().toISOString()
        }
      }
    }

    // 2b. Revisar y asegurar las 4 plantillas oficiales v2 (crear en Meta si no existen)
    for (const [key, standardDef] of Object.entries(STANDARD_TEMPLATES_V2)) {
      const existing = existingTemplatesMap.get(key.toLowerCase())

      if (existing) {
        templatesStatus[key] = {
          id: existing.id,
          name: existing.name,
          status: (existing.status as any) || 'PENDING',
          category: existing.category,
          language: existing.language,
          rejectedReason: existing.rejected_reason || null,
          lastUpdated: new Date().toISOString()
        }
      } else {
        const createRes = await this.createRemoteTemplate({
          wabaId: cleanWabaId,
          accessToken: cleanToken,
          template: standardDef
        })

        if (createRes.success) {
          createdCount++
          templatesStatus[key] = {
            id: createRes.templateId,
            name: standardDef.name,
            status: (createRes.status as any) || 'PENDING',
            category: standardDef.category,
            language: standardDef.language,
            rejectedReason: null,
            lastUpdated: new Date().toISOString()
          }
        } else {
          templatesStatus[key] = {
            name: standardDef.name,
            status: 'NOT_CREATED',
            category: standardDef.category,
            language: standardDef.language,
            rejectedReason: createRes.error || 'Error al enviar a aprobación',
            lastUpdated: new Date().toISOString()
          }
        }
      }
    }

    // 3. Persistir en la base de datos para todas las sedes que compartan este WABA
    const now = new Date()
    const v2Entries = Object.keys(STANDARD_TEMPLATES_V2).map(k => templatesStatus[k]).filter(Boolean)
    const allEventsHaveApprovedTemplate = (Object.keys(TEMPLATE_VERSION_MAP) as MetaTemplateEventType[]).every(
      (ev) => resolveActiveMetaTemplateVersion(templatesStatus, ev).version !== 'none'
    )
    const syncStatus = v2Entries.every(t => t.status === 'APPROVED')
      ? 'SYNCED'
      : allEventsHaveApprovedTemplate
      ? 'SYNCED'
      : v2Entries.some(t => t.status === 'REJECTED' || t.status === 'NOT_CREATED')
      ? 'ERROR'
      : 'PENDING'

    // Actualizar sede actual y sedes hermanas de la misma empresa con el mismo WABA
    await prisma.whatsAppIntegration.updateMany({
      where: {
        OR: [
          { businessId },
          { metaWabaId: cleanWabaId }
        ]
      },
      data: {
        metaTemplatesData: templatesStatus as any,
        metaTemplatesSyncStatus: syncStatus,
        templatesLastSyncedAt: now,
        lastSyncedAt: now
      }
    })

    return {
      success: true,
      wabaId: cleanWabaId,
      templates: templatesStatus,
      createdCount
    }
  }

  /**
   * Verifica si una plantilla específica está aprobada y lista para usarse
   */
  static isTemplateApproved(
    templatesData: any,
    templateName: string
  ): boolean {
    if (!templatesData || typeof templatesData !== 'object') return false
    const t = templatesData[templateName]
    return t?.status === 'APPROVED'
  }

  /**
   * Helper que resuelve credenciales de la base de datos para una sede y ejecuta la sincronización
   */
  static async syncTemplatesForBusiness(businessId: string): Promise<MetaTemplateSyncResult> {
    let integration = await prisma.whatsAppIntegration.findUnique({
      where: { businessId }
    })

    if (!integration || !integration.metaWabaId || !integration.metaAccessToken) {
      const branch = await prisma.business.findUnique({
        where: { id: businessId },
        select: { companyId: true }
      })
      if (branch?.companyId) {
        integration = await prisma.whatsAppIntegration.findFirst({
          where: {
            business: { companyId: branch.companyId, isMainBranch: true },
            isEnabled: true
          }
        })
      }
    }

    if (!integration || !integration.metaWabaId || !integration.metaAccessToken) {
      return {
        success: false,
        wabaId: integration?.metaWabaId || '',
        templates: {},
        createdCount: 0,
        error: 'Integración no configurada con WABA ID o Access Token'
      }
    }

    const decryptedToken = safeDecryptToken(integration.metaAccessToken)
    if (!decryptedToken) {
      return {
        success: false,
        wabaId: integration.metaWabaId,
        templates: {},
        createdCount: 0,
        error: 'No se pudo descifrar el token de acceso de Meta'
      }
    }

    return this.ensureAndSyncTemplates({
      businessId,
      wabaId: integration.metaWabaId,
      accessToken: decryptedToken
    })
  }
}
