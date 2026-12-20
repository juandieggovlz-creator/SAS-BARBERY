import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getSession } from '@/lib/auth'
import { businessWriteBlockResponse, getEffectiveSubscription } from '@/lib/commercial-permissions'

export async function GET() {
  const session = await getSession()
  if (!session || !session.businessId) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const blocked = await businessWriteBlockResponse(session.businessId)
  if (blocked) return blocked
  
  const clients = await prisma.client.findMany({
    where: { businessId: session.businessId }
  })
  return NextResponse.json(clients)
}

export async function POST(request: Request) {
  const session = await getSession()
  if (!session || !session.businessId) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  const body = await request.json()
  const { name, phone } = body

  if (!name || !phone) {
    return NextResponse.json({ error: 'Nombre y teléfono son requeridos' }, { status: 400 })
  }

  const subscription = await getEffectiveSubscription(session.businessId)
  const clientLimit = subscription.limits.maxClients
  const currentClientCount = await prisma.client.count({ where: { businessId: session.businessId } })
  if (clientLimit !== null && clientLimit >= 0 && currentClientCount >= clientLimit) {
    return NextResponse.json({ error: `Has alcanzado el límite de ${clientLimit} clientes de tu plan.`, code: 'CLIENT_LIMIT_REACHED' }, { status: 403 })
  }

  const client = await prisma.$transaction(async (tx) => {
    const lockKey = `${session.businessId}:clients`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`
    const clientCount = await tx.client.count({ where: { businessId: session.businessId! } })
    if (clientLimit !== null && clientLimit >= 0 && clientCount >= clientLimit) return null
    return tx.client.create({ data: { name, phone, businessId: session.businessId! } })
  })
  if (!client) return NextResponse.json({ error: `Has alcanzado el límite de ${clientLimit} clientes de tu plan.`, code: 'CLIENT_LIMIT_REACHED' }, { status: 403 })
  return NextResponse.json(client, { status: 201 })
}
