import * as dotenv from 'dotenv'
dotenv.config()

import { getTelegramMe, getTelegramWebhookInfo, sendTelegramMessage } from '../lib/telegram'
import { getTelegramBotToken } from '../lib/telegram'

async function main() {
  console.log('--- TEST TELEGRAM BOT CONNECTION ---')
  try {
    const token = getTelegramBotToken()
    console.log('Bot Token length:', token.length, 'Prefix:', token.slice(0, 10))
  } catch (err: any) {
    console.error('Token error:', err.message)
    return
  }

  console.log('Calling getTelegramMe...')
  const me = await getTelegramMe()
  console.log('getTelegramMe:', JSON.stringify(me, null, 2))

  console.log('Calling getTelegramWebhookInfo...')
  const wh = await getTelegramWebhookInfo()
  console.log('getTelegramWebhookInfo:', JSON.stringify(wh, null, 2))
}

main().catch(console.error)
