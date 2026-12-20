type ExistingBarberUser = {
  id: string
  email: string
  password: string | null
  inviteToken: string | null
  inviteExpires: Date | null
  isActive: boolean
  role: string
  businessId: string | null
  barberId: string | null
  barber: { businessId: string } | null
}

const ADMIN_ROLES = new Set(['OWNER', 'BRANCH_ADMIN', 'SUPER_ADMIN', 'ROOT_PLATFORM_OWNER'])
const BARBER_MANAGEMENT_ROLES = new Set(['OWNER', 'SUPER_ADMIN'])

export function canListBarbers(role: string): boolean {
  return ADMIN_ROLES.has(role)
}

export function canManageBarbers(role: string): boolean {
  return BARBER_MANAGEMENT_ROLES.has(role)
}

export function canAccessBusinessResource(sessionBusinessId: string | null | undefined, resourceBusinessId: string): boolean {
  return Boolean(sessionBusinessId) && sessionBusinessId === resourceBusinessId
}

export function canLinkExistingUserToBusiness(user: ExistingBarberUser, businessId: string): boolean {
  if (ADMIN_ROLES.has(user.role)) return false
  if (user.businessId && user.businessId !== businessId) return false
  if (user.barberId || user.barber) return false
  return true
}

export function serializeBarberUser(user: Pick<ExistingBarberUser, 'id' | 'email' | 'password' | 'inviteToken' | 'inviteExpires' | 'isActive'>) {
  return {
    id: user.id,
    email: user.email,
    inviteToken: user.inviteToken,
    inviteExpires: user.inviteExpires,
    isActive: user.isActive,
    hasPassword: Boolean(user.password),
  }
}
