import { beforeEach, describe, expect, it, vi } from 'vitest'
import { auth } from '@clerk/nextjs/server'
import { checkPermission, requirePermission } from '@/lib/auth'

vi.mock('@clerk/nextjs/server', () => ({
  auth: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {},
}))

describe('finance write permissions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each(['org:admin', 'org:accountant'])('allows %s to write finance data', async (orgRole) => {
    vi.mocked(auth).mockResolvedValue({ orgRole } as never)

    await expect(requirePermission('finance:write')).resolves.toBeUndefined()
    await expect(checkPermission('finance:write')).resolves.toBe(true)
  })

  it('denies finance writes to roles without the permission', async () => {
    vi.mocked(auth).mockResolvedValue({ orgRole: 'org:member' } as never)

    await expect(requirePermission('finance:write')).rejects.toThrow('Forbidden')
  })

  it('grants approvals only to roles with approval permissions', async () => {
    vi.mocked(auth).mockResolvedValue({ orgRole: 'org:accountant' } as never)
    await expect(requirePermission('finance:approve')).resolves.toBeUndefined()
    await expect(requirePermission('procurement:approve')).resolves.toBeUndefined()

    vi.mocked(auth).mockResolvedValue({ orgRole: 'org:member' } as never)
    await expect(requirePermission('finance:approve')).rejects.toThrow('Forbidden')
    await expect(requirePermission('procurement:approve')).rejects.toThrow('Forbidden')
  })
})
