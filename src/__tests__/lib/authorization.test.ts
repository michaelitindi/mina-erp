import { beforeEach, describe, expect, it, vi } from 'vitest'
import { auth } from '@clerk/nextjs/server'
import { checkPermission, requirePermission } from '@/lib/auth'
import { updateFeedbackStatus, toggleFeedbackPin, deleteFeedback } from '@/app/actions/feedback'

vi.mock('@clerk/nextjs/server', () => ({
  auth: vi.fn(),
  currentUser: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {},
}))

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}))

describe('role permissions', () => {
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

  it('enforces module permissions for inventory, sales/crm, and hr managers', async () => {
    vi.mocked(auth).mockResolvedValue({ orgRole: 'org:inventory_manager' } as never)
    await expect(requirePermission('inventory:write')).resolves.toBeUndefined()
    await expect(requirePermission('manufacturing:write')).resolves.toBeUndefined()
    await expect(requirePermission('finance:write')).rejects.toThrow('Forbidden')

    vi.mocked(auth).mockResolvedValue({ orgRole: 'org:sales_manager' } as never)
    await expect(requirePermission('crm:write')).resolves.toBeUndefined()
    await expect(requirePermission('sales:write')).resolves.toBeUndefined()
    await expect(requirePermission('inventory:read')).resolves.toBeUndefined()
    await expect(requirePermission('inventory:write')).rejects.toThrow('Forbidden')

    vi.mocked(auth).mockResolvedValue({ orgRole: 'org:hr_manager' } as never)
    await expect(requirePermission('hr:write')).resolves.toBeUndefined()
    await expect(requirePermission('sales:write')).rejects.toThrow('Forbidden')

    vi.mocked(auth).mockResolvedValue({ orgRole: 'org:employee' } as never)
    await expect(requirePermission('hr:read')).rejects.toThrow('Forbidden')
    await expect(requirePermission('inventory:read')).rejects.toThrow('Forbidden')
    await expect(requirePermission('crm:read')).rejects.toThrow('Forbidden')
  })

  it('restricts feedback moderation actions to org admins', async () => {
    vi.mocked(auth).mockResolvedValue({ userId: 'user-1', orgRole: 'org:member' } as never)

    await expect(updateFeedbackStatus('fb-1', 'PLANNED')).rejects.toThrow('Forbidden: admin access required')
    await expect(toggleFeedbackPin('fb-1')).rejects.toThrow('Forbidden: admin access required')
    await expect(deleteFeedback('fb-1')).rejects.toThrow('Forbidden: admin access required')
  })
})
