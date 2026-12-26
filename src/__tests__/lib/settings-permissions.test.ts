import { beforeEach, describe, expect, it, vi } from 'vitest'
import { auth } from '@clerk/nextjs/server'
import { prisma } from '@/lib/prisma'
import { getOrganizationSettings, updateEtimsSettings, updateOrganizationProfile } from '@/app/actions/settings'

vi.mock('@clerk/nextjs/server', () => ({
  auth: vi.fn(),
  clerkClient: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    organization: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
  },
}))

vi.mock('@/lib/audit', () => ({
  logAudit: vi.fn(),
}))

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}))

describe('organization settings permissions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(auth).mockResolvedValue({
      userId: 'member-user',
      orgId: 'clerk-org',
      orgRole: 'org:member',
    } as never)
    vi.mocked(prisma.organization.findUnique).mockResolvedValue({
      id: 'database-org',
      clerkOrgId: 'clerk-org',
    } as never)
  })

  it('prevents members from changing eTIMS settings', async () => {
    await expect(updateEtimsSettings({
      pinNumber: 'P123',
      etimsMode: 'PRODUCTION',
    })).rejects.toThrow('Forbidden')

    expect(prisma.organization.update).not.toHaveBeenCalled()
  })

  it('prevents members from reading eTIMS credentials', async () => {
    await expect(getOrganizationSettings()).rejects.toThrow('Forbidden')

    expect(prisma.organization.findUnique).toHaveBeenCalledTimes(1)
  })

  it('prevents members from changing the organization profile', async () => {
    await expect(updateOrganizationProfile({
      name: 'Changed name',
      currency: 'KES',
      country: 'KE',
      timezone: 'Africa/Nairobi',
    })).rejects.toThrow('Forbidden')

    expect(prisma.organization.update).not.toHaveBeenCalled()
  })
})
