export type WhatsAppProviderType = 'META' | 'NONE'
export type WhatsAppConnectionStatusType = 'DISCONNECTED' | 'CONNECTING' | 'CONNECTED' | 'FAILED'

export interface WhatsAppSendResult {
  success: boolean
  messageId?: string
  error?: string
  errorCode?: number
  rawResponse?: unknown
}

export interface SendMessageOptions {
  to: string
  body: string
  businessId: string
  appointmentId?: string
}

export interface WhatsAppInteractiveButtonItem {
  id: string
  title: string
}

export interface WhatsAppInteractiveListRow {
  id: string
  title: string
  description?: string
}

export interface WhatsAppInteractiveListSection {
  title?: string
  rows: WhatsAppInteractiveListRow[]
}

export type WhatsAppInteractiveMessageSpec =
  | {
      type: 'button'
      headerText?: string
      bodyText: string
      footerText?: string
      buttons: WhatsAppInteractiveButtonItem[]
    }
  | {
      type: 'list'
      headerText?: string
      bodyText: string
      footerText?: string
      buttonText: string
      sections: WhatsAppInteractiveListSection[]
    }
  | {
      type: 'cta_url'
      headerText?: string
      bodyText: string
      footerText?: string
      displayText: string
      url: string
    }

export interface InboundMessagePayload {
  from: string
  to?: string
  text?: string
  interactiveType?: 'button_reply' | 'list_reply' | 'template_button' | null
  interactiveId?: string
  interactiveTitle?: string
  interactiveDescription?: string
  messageId?: string
  timestamp?: number
  provider: WhatsAppProviderType
  businessId?: string
}

export interface WhatsAppConfigPayload {
  isEnabled: boolean
  provider: WhatsAppProviderType
  phoneNumber?: string | null
  // Meta Cloud API
  metaPhoneNumberId?: string | null
  metaWabaId?: string | null
  metaAccessToken?: string | null
  metaWebhookSecret?: string | null
  // Bot & Templates
  botEnabled: boolean
  welcomeMessage?: string | null
  confirmTemplate?: string | null
  reminderTemplate?: string | null
  reminderHoursBefore?: number
}
