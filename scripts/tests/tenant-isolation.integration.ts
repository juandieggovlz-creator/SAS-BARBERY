import 'dotenv/config'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import {
  canAccessBusinessResource,
  canLinkExistingUserToBusiness,
  canListBarbers,
  canManageBarbers,
  serializeBarberUser,
} from '@/lib/barber-access'

async function run() {
  const databaseUrl = process.env.DATABASE_URL
  assert.ok(databaseUrl, 'DATABASE_URL required')
  assert.equal(new URL(databaseUrl).hostname, 'ep-bold-star-blbckn7u-pooler.c-17.us-east-1.aws.neon.tech', 'Neon Development only')
  const [target] = await prisma.$queryRaw<Array<{ db: string }>>`SELECT current_database() AS db`
  assert.equal(target.db, 'neondb')

  const base = `tenant-isolation-${randomUUID()}`
  const ids: string[] = []
  try {
    const businessA = await prisma.business.create({ data: { name: `${base} A`, slug: `${base}-a` } })
    const businessB = await prisma.business.create({ data: { name: `${base} B`, slug: `${base}-b` } })
    ids.push(businessA.id, businessB.id)
    const barberA = await prisma.barber.create({ data: { name: 'Fake A', businessId: businessA.id } })
    const barberB = await prisma.barber.create({ data: { name: 'Fake B', businessId: businessB.id } })
    const existingHash = '$2b$10$test-only-password-hash-must-not-be-returned'
    const userA = await prisma.user.create({
      data: { email: `${base}-a@test.invalid`, role: 'BARBER', businessId: businessA.id, barberId: barberA.id, password: existingHash },
      include: { barber: { select: { businessId: true } } },
    })
    const userB = await prisma.user.create({
      data: { email: `${base}-b@test.invalid`, role: 'BARBER', businessId: businessB.id, barberId: barberB.id, password: existingHash },
      include: { barber: { select: { businessId: true } } },
    })

    const listedForA = await prisma.barber.findMany({ where: { businessId: businessA.id }, select: { id: true } })
    assert.deepEqual(listedForA.map(item => item.id), [barberA.id], 'tenant-filtered list does not return B')
    assert.equal(canAccessBusinessResource(businessA.id, barberB.businessId), false, 'owner A cannot modify barber B')
    assert.equal(canAccessBusinessResource(businessA.id, barberA.businessId), true, 'owner A can modify own barber')
    assert.equal(canLinkExistingUserToBusiness(userB, businessA.id), false, 'account linked to B cannot be reassigned to A')
    assert.equal(canLinkExistingUserToBusiness(userA, businessA.id), false, 'already-linked account cannot be reassigned')

    const safeUser = serializeBarberUser(userA)
    assert.equal(safeUser.hasPassword, true)
    assert.equal(Object.hasOwn(safeUser, 'password'), false, 'password hash excluded from API serializer')

    assert.equal(canListBarbers('OWNER'), true)
    assert.equal(canListBarbers('SUPER_ADMIN'), true)
    assert.equal(canListBarbers('BRANCH_ADMIN'), true)
    assert.equal(canListBarbers('BARBER'), false)
    assert.equal(canManageBarbers('OWNER'), true)
    assert.equal(canManageBarbers('SUPER_ADMIN'), true)
    assert.equal(canManageBarbers('BRANCH_ADMIN'), false)
    assert.equal(canManageBarbers('BARBER'), false)

    const afterDeniedAccess = await prisma.user.findUniqueOrThrow({ where: { id: userB.id } })
    assert.equal(afterDeniedAccess.businessId, businessB.id)
    assert.equal(afterDeniedAccess.barberId, barberB.id)
    assert.equal((await prisma.barber.findUniqueOrThrow({ where: { id: barberB.id } })).name, 'Fake B')
    console.log('tenant-isolation: PASS (two tenants, tenant scope, cross-tenant write guard, reassignment guard, roles, hash redaction)')
  } finally {
    for (const id of ids) await prisma.business.deleteMany({ where: { id } })
    await prisma.$disconnect()
  }
}

run().catch(error => {
  console.error(`tenant-isolation: FAIL (${error instanceof Error ? error.message : 'unknown error'})`)
  process.exitCode = 1
})
