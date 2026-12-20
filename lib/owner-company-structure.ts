import type { Prisma } from '@prisma/client'
import { LEGACY_TRIAL_FALLBACK_DAYS } from '@/lib/trial-config'

export async function ensureOwnerCompanyStructure(
  tx: Prisma.TransactionClient,
  userId: string,
  businessId: string
) {
  const [owner, business] = await Promise.all([
    tx.user.findUnique({ where: { id: userId }, select: { id: true, role: true, companyId: true, businessId: true } }),
    tx.business.findUnique({ where: { id: businessId }, select: {
      id: true, name: true, status: true, companyId: true, isMainBranch: true,
      planId: true, trialEndsAt: true, subscriptionEndsAt: true, createdAt: true,
      maxBarbers: true, maxClients: true, maxAppointments: true,
    } }),
  ])

  if (!owner || owner.role !== 'OWNER' || !business || (owner.businessId && owner.businessId !== businessId)) {
    throw new Error('Owner and business association is invalid')
  }

  if (owner.companyId && business.companyId && owner.companyId !== business.companyId) {
    throw new Error('Owner and business are already linked to different companies')
  }

  const now = new Date()
  const inferredTrialEnd = business.status === 'TRIAL'
    ? new Date(business.createdAt.getTime() + LEGACY_TRIAL_FALLBACK_DAYS * 24 * 60 * 60 * 1000)
    : null
  const trialEndsAt = business.trialEndsAt ?? inferredTrialEnd
  const activeTrial = business.status === 'TRIAL' && Boolean(trialEndsAt && trialEndsAt > now)

  const premiumPlan = activeTrial
    ? await tx.plan.findFirst({
        where: { isActive: true, slug: { contains: 'premium', mode: 'insensitive' } },
        orderBy: { price: 'desc' },
      }) ?? await tx.plan.findFirst({ where: { isActive: true }, orderBy: { price: 'desc' } })
    : null
  const effectivePlan = activeTrial
    ? premiumPlan
    : business.planId ? await tx.plan.findUnique({ where: { id: business.planId } }) : null
  const requiredBranches = activeTrial
    ? 2
    : effectivePlan?.allowsMultiBranch ? Math.max(1, effectivePlan.includedBranches) : 1

  let company = business.companyId
    ? await tx.company.findUnique({ where: { id: business.companyId } })
    : null

  if (!company && owner.companyId) {
    company = await tx.company.findUnique({ where: { id: owner.companyId } })
  }
  if (!company) {
    company = await tx.company.findFirst({ where: { ownerId: owner.id }, orderBy: { createdAt: 'asc' } })
  }

  if (!company) {
    company = await tx.company.create({ data: {
      name: business.name,
      ownerId: owner.id,
      planId: effectivePlan?.id ?? business.planId,
      status: business.status,
      trialEndsAt,
      maxBranches: requiredBranches,
      additionalBranchPrice: 50000,
    } })
  } else {
    const update: Prisma.CompanyUpdateInput = {}
    if (activeTrial && company.status === 'ACTIVE') update.status = 'TRIAL'
    if (activeTrial && company.trialEndsAt === null) update.trialEndsAt = trialEndsAt
    if (company.maxBranches < requiredBranches) update.maxBranches = requiredBranches
    if (activeTrial && premiumPlan && company.planId !== premiumPlan.id) update.plan = { connect: { id: premiumPlan.id } }
    if (!company.planId && business.planId) update.plan = { connect: { id: business.planId } }
    if (Object.keys(update).length) company = await tx.company.update({ where: { id: company.id }, data: update })
  }

  const mainBranch = await tx.business.findFirst({
    where: { companyId: company.id, isMainBranch: true },
    select: { id: true },
  })
  const businessUpdate: Prisma.BusinessUpdateInput = {}
  if (business.companyId !== company.id) businessUpdate.company = { connect: { id: company.id } }
  if (!mainBranch && !business.isMainBranch) businessUpdate.isMainBranch = true
  if (activeTrial) {
    if (!business.trialEndsAt && trialEndsAt) businessUpdate.trialEndsAt = trialEndsAt
    if (premiumPlan && business.planId !== premiumPlan.id) businessUpdate.plan = { connect: { id: premiumPlan.id } }
    if (premiumPlan?.maxBarbers && business.maxBarbers !== premiumPlan.maxBarbers) businessUpdate.maxBarbers = premiumPlan.maxBarbers
    if (premiumPlan?.maxClients && business.maxClients !== premiumPlan.maxClients) businessUpdate.maxClients = premiumPlan.maxClients
    if (premiumPlan?.maxAppointments && business.maxAppointments !== premiumPlan.maxAppointments) businessUpdate.maxAppointments = premiumPlan.maxAppointments
  }
  if (Object.keys(businessUpdate).length) await tx.business.update({ where: { id: business.id }, data: businessUpdate })

  if (owner.companyId !== company.id || !owner.businessId) {
    await tx.user.update({ where: { id: owner.id }, data: { companyId: company.id, ...(owner.businessId ? {} : { businessId }) } })
  }

  return { companyId: company.id, trialEndsAt, activeTrial }
}
