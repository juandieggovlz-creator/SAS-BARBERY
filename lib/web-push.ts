import { sendNotification, setVapidDetails } from 'web-push'

export const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || ''
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY?.trim() || ''
const VAPID_SUBJECT = process.env.VAPID_SUBJECT?.trim() || ''

let vapidConfigurationValid = false
if (VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY && VAPID_SUBJECT) {
  try {
    setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY)
    vapidConfigurationValid = true
  } catch (error) {
    console.warn('[WebPush] VAPID configuration is invalid. Push delivery is disabled.', error)
  }
}

export const isWebPushConfigured = vapidConfigurationValid
export const webpush = { sendNotification }
export default webpush
