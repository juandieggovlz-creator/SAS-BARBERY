import 'dotenv/config'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import {
  canAddAppointment,
  canAddBarber,
  canAddBranch,
  canAddClient,
  getBusinessWriteBlock,
  getEffectiveSubscription,
} from '@/lib/commercial-permissions'
import { createCentralizedBooking, BookingEngineError } from '@/lib/booking/booking-engine'
import { publicPlanFeatures } from '@/lib/listed-plan-features'
import { GET as subscriptionCronGet } from '@/app/api/cron/subscription-check/route'
import { MetaCloudProvider } from '@/lib/whatsapp/meta-provider'

async function run() {
  const connectionUrl = process.env.DATABASE_URL
  assert.ok(connectionUrl, 'DATABASE_URL debe estar configurada')
  const host = new URL(connectionUrl).hostname
  assert.equal(host, 'ep-bold-star-blbckn7u-pooler.c-17.us-east-1.aws.neon.tech', 'La prueba requiere Neon Development')
  const [dbTarget] = await prisma.$queryRaw<Array<{ database_name: string }>>`SELECT current_database() AS database_name`
  assert.equal(dbTarget.database_name, 'neondb')

  const suffix = randomUUID()
  const slugBase = `barberos-commercial-test-${suffix}`
  const planIds: string[] = []
  let businessId: string | null = null

  try {
    const basic = await prisma.plan.create({
      data: {
        name: 'Test Basic', slug: `${slugBase}-basic`, price: 1,
        maxBarbers: 1, maxClients: 1, maxAppointments: 1,
        features: ['Agenda'], isActive: true, isPublic: false,
      },
    })
    planIds.push(basic.id)
    const mid = await prisma.plan.create({
      data: {
        name: 'Test Basic Two Appointments', slug: `${slugBase}-mid`, price: 1,
        maxBarbers: 1, maxClients: 1, maxAppointments: 2,
        features: ['Agenda'], isActive: true, isPublic: false,
      },
    })
    planIds.push(mid.id)
    const pro = await prisma.plan.create({
      data: {
        name: 'Test Professional', slug: `${slugBase}-pro`, price: 1,
        maxBarbers: 2, maxClients: 2, maxAppointments: 2,
        allowsMultiBranch: true, includedBranches: 2,
        features: ['Agenda'], isActive: true, isPublic: false,
      },
    })
    planIds.push(pro.id)

    const now = new Date()
    const activeUntil = new Date(now.getTime() + 5 * 24 * 60 * 60 * 1000)
    const business = await prisma.business.create({
      data: {
        name: `Test ${suffix}`, slug: slugBase, status: 'ACTIVE', planId: basic.id,
        subscriptionEndsAt: activeUntil, maxBarbers: 1, maxClients: 1, maxAppointments: 1,
      },
    })
    businessId = business.id
    const barber = await prisma.barber.create({ data: { name: 'Test barber', businessId, status: 'ACTIVE' } })
    const client = await prisma.client.create({ data: { name: 'Test client', phone: `900${suffix.replace(/\D/g, '').slice(-7)}`, businessId } })
    const service = await prisma.service.create({ data: { name: 'Test service', duration: 30, price: 100, businessId } })
    await prisma.barberSchedule.createMany({
      data: Array.from({ length: 7 }, (_, dayOfWeek) => ({ barberId: barber.id, dayOfWeek, startTime: '00:00', endTime: '23:59', isWorking: true })),
    })
    const appointmentDate = new Date(now.getTime() + 2 * 60 * 60 * 1000)
    await prisma.appointment.create({
      data: { businessId, clientId: client.id, barberId: barber.id, serviceId: service.id, date: appointmentDate },
    })

    assert.equal((await canAddBarber(businessId)).allowed, false, 'barber limit')
    assert.equal((await canAddClient(businessId)).allowed, false, 'client limit')
    assert.equal((await canAddAppointment(businessId, appointmentDate)).allowed, false, 'monthly appointment limit')
    assert.equal((await canAddBranch(businessId)).allowed, false, 'branch limit')
    const basicSub = await getEffectiveSubscription(businessId)
    assert.equal(basicSub.permissions.canUseCommissions, false)
    assert.equal(basicSub.permissions.canUseAdvancedReports, false)
    assert.equal(basicSub.permissions.canUseDeposits, false)
    assert.equal(basicSub.permissions.canUseWhatsApp, false)

    await assert.rejects(
      createCentralizedBooking({
        businessId, serviceId: service.id, barberId: barber.id,
        date: new Date(appointmentDate.getTime() + 60 * 60 * 1000),
        clientName: 'Extra test client', clientPhone: `901${suffix.replace(/\D/g, '').slice(-7)}`,
      }),
      (error: unknown) => error instanceof BookingEngineError && error.code === 'APPOINTMENT_LIMIT_REACHED',
    )

    await prisma.business.update({ where: { id: businessId }, data: { planId: mid.id } })
    await assert.rejects(
      createCentralizedBooking({
        businessId, serviceId: service.id, barberId: barber.id,
        date: new Date(appointmentDate.getTime() + 60 * 60 * 1000),
        clientName: 'Extra test client', clientPhone: `901${suffix.replace(/\D/g, '').slice(-7)}`,
      }),
      (error: unknown) => error instanceof BookingEngineError && error.code === 'CLIENT_LIMIT_REACHED',
    )

    await prisma.business.update({
      where: { id: businessId },
      data: { status: 'TRIAL', trialEndsAt: new Date(now.getTime() - 1_000), subscriptionEndsAt: null },
    })
    const expired = await getEffectiveSubscription(businessId)
    assert.equal(expired.isSandbox, true, 'expired trial enters Sandbox')
    assert.equal((await getBusinessWriteBlock(businessId))?.code, 'SANDBOX_READ_ONLY')

    await prisma.business.update({
      where: { id: businessId },
      data: { status: 'ACTIVE', planId: pro.id, subscriptionEndsAt: activeUntil },
    })
    const renewed = await getEffectiveSubscription(businessId)
    assert.equal(renewed.isSandbox, false, 'renewal restores paid access')
    assert.equal(renewed.permissions.canUseCommissions, true)
    assert.equal(renewed.permissions.canUseAdvancedReports, true)
    assert.equal(renewed.permissions.canUseDeposits, true)
    assert.equal(renewed.permissions.canUseWhatsApp, false)
    assert.equal((await canAddBarber(businessId)).allowed, true, 'upgrade lifts barber cap')
    assert.equal((await canAddBranch(businessId)).allowed, true, 'upgrade lifts branch cap')

    const planCopy = publicPlanFeatures(pro)
    assert.ok(planCopy.some((feature) => feature.includes('2 sedes')))
    assert.ok(!planCopy.some((feature) => /whatsapp|premium vip|soporte vip/i.test(feature)))

    await prisma.business.update({ where: { id: businessId }, data: { planId: basic.id } })
    const countsAfterDowngrade = await Promise.all([
      prisma.barber.count({ where: { businessId } }),
      prisma.client.count({ where: { businessId } }),
      prisma.appointment.count({ where: { businessId } }),
    ])
    assert.deepEqual(countsAfterDowngrade, [1, 1, 1], 'downgrade retains all records')

    const previousCronSecret = process.env.CRON_SECRET
    delete process.env.CRON_SECRET
    const cronResponse = await subscriptionCronGet(new Request('http://localhost/api/cron/subscription-check'))
    if (previousCronSecret !== undefined) process.env.CRON_SECRET = previousCronSecret
    assert.equal(cronResponse.status, 500, 'cron fails closed without secret')

    const pushResult = await MetaCloudProvider.sendTextMessage({
      phoneNumberId: 'test-number', accessToken: 'test-token', to: '573000000000', text: 'test',
    })
    assert.equal(pushResult.success, false, 'WhatsApp automation remains disabled')

    console.log('commercial-controls: PASS (limits, expiry, renewal, downgrade retention, plan capabilities, cron, WhatsApp)')
  } finally {
    try {
      if (businessId) {
        const removedBusiness = await prisma.business.deleteMany({ where: { id: businessId } })
        assert.equal(removedBusiness.count, 1, 'temporary business cleanup')
      }
      const removedPlans = await prisma.plan.deleteMany({ where: { id: { in: planIds } } })
      assert.equal(removedPlans.count, planIds.length, 'temporary plan cleanup')
    } finally {
      await prisma.$disconnect()
    }
  }
}

run().catch((error: unknown) => {
  const message = error instanceof Error ? error.message.replace(/postgres(?:ql)?:\/\/[^\s]+/gi, '[database-url]') : 'unknown error'
  console.error(`commercial-controls: FAIL (${message})`)
  process.exitCode = 1
})
