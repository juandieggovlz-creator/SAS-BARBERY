import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getSession } from '@/lib/auth'
import { businessWriteBlockResponse } from '@/lib/commercial-permissions'

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const schedules = await prisma.barberSchedule.findMany({
      where: { barberId: id },
      orderBy: { dayOfWeek: 'asc' }
    })
    return NextResponse.json(schedules)
  } catch {
    return NextResponse.json({ error: 'Error fetching schedule' }, { status: 500 })
  }
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSession()
    if (!session?.businessId || (session.role !== 'OWNER' && session.role !== 'SUPER_ADMIN')) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    const blocked = await businessWriteBlockResponse(session.businessId)
    if (blocked) return blocked
    const { id } = await params
    const barber = await prisma.barber.findUnique({ where: { id }, select: { businessId: true } })
    if (!barber || barber.businessId !== session.businessId) return NextResponse.json({ error: 'Barbero no encontrado' }, { status: 404 })
    const { schedules } = await request.json()

    // Clear existing schedules for this barber and recreate
    await prisma.barberSchedule.deleteMany({
      where: { barberId: id }
    })

    const created = await prisma.barberSchedule.createMany({
      data: schedules.map((s: { dayOfWeek: number; startTime: string; endTime: string; isWorking?: boolean }) => ({
        barberId: id,
        dayOfWeek: s.dayOfWeek,
        startTime: s.startTime,
        endTime: s.endTime,
        isWorking: s.isWorking ?? true
      }))
    })

    return NextResponse.json({ success: true, created })
  } catch {
    return NextResponse.json({ error: 'Error updating schedule' }, { status: 500 })
  }
}
