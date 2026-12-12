export function hasAdminRole(
  user: { roles?: Array<{ code?: string | null }> } | null
) {
  return Boolean(
    user?.roles?.some((role) => role.code?.trim().toLowerCase() === 'admin')
  )
}
