'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { logAudit } from '@/lib/audit'
import { requireAuth, requirePermission } from '@/lib/auth'
import { API_KEY_SCOPES, generateApiKey } from '@/lib/api-auth'

const createApiKeySchema = z.object({
  name: z.string().trim().min(1, 'Key name is required').max(80),
  scopes: z.array(z.enum(API_KEY_SCOPES)).min(1).default([
    'read:customers',
    'read:products',
    'read:invoices',
    'read:orders',
  ]),
  expiresAt: z.coerce.date().nullable().optional(),
})

type CreateApiKeyInput = z.input<typeof createApiKeySchema>

async function getAdminOrg() {
  await requirePermission('write:all')
  const { userId, orgId: clerkOrgId } = await requireAuth()
  const org = await prisma.organization.findUnique({
    where: { clerkOrgId },
    select: { id: true },
  })
  if (!org) throw new Error('Organization not found')
  return { userId, orgId: org.id }
}

export async function getApiKeys() {
  const { orgId } = await getAdminOrg()
  return prisma.apiKey.findMany({
    where: { organizationId: orgId },
    select: {
      id: true,
      name: true,
      keyPrefix: true,
      scopes: true,
      isActive: true,
      lastUsedAt: true,
      expiresAt: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'desc' },
  })
}

export async function createApiKey(input: CreateApiKeyInput) {
  const { userId, orgId } = await getAdminOrg()
  const validated = createApiKeySchema.parse(input)
  const { plaintext, keyPrefix, keyHash } = generateApiKey()

  const apiKey = await prisma.apiKey.create({
    data: {
      organizationId: orgId,
      name: validated.name,
      keyPrefix,
      keyHash,
      scopes: validated.scopes,
      expiresAt: validated.expiresAt || null,
      createdBy: userId,
    },
    select: {
      id: true,
      name: true,
      keyPrefix: true,
      scopes: true,
      isActive: true,
      expiresAt: true,
      createdAt: true,
    },
  })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'CREATE',
    entityType: 'ApiKey',
    entityId: apiKey.id,
    newValues: { name: apiKey.name, keyPrefix: apiKey.keyPrefix, scopes: apiKey.scopes },
  })

  revalidatePath('/dashboard/settings')
  return { apiKey, plaintextKey: plaintext }
}

export async function revokeApiKey(id: string) {
  const { userId, orgId } = await getAdminOrg()
  const existing = await prisma.apiKey.findFirst({
    where: { id, organizationId: orgId },
    select: { id: true, name: true, isActive: true },
  })
  if (!existing) throw new Error('API key not found')

  await prisma.apiKey.update({
    where: { id },
    data: { isActive: false },
  })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'UPDATE',
    entityType: 'ApiKey',
    entityId: id,
    oldValues: { isActive: existing.isActive },
    newValues: { isActive: false },
  })

  revalidatePath('/dashboard/settings')
  return { success: true }
}
