'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { logAudit } from '@/lib/audit'
import { requireAuth, requirePermission } from '@/lib/auth'
import {
  WEBHOOK_EVENTS,
  generateWebhookSecret,
  validateWebhookUrl,
} from '@/lib/webhooks'

const createWebhookSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80),
  url: z.string().trim().min(1, 'URL is required'),
  events: z.array(z.enum(WEBHOOK_EVENTS)).min(1, 'Select at least one event'),
})

type CreateWebhookInput = z.input<typeof createWebhookSchema>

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

export async function getWebhookEndpoints() {
  const { orgId } = await getAdminOrg()
  return prisma.webhookEndpoint.findMany({
    where: { organizationId: orgId },
    select: {
      id: true,
      name: true,
      url: true,
      events: true,
      isActive: true,
      lastTriggeredAt: true,
      lastStatusCode: true,
      failureCount: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'desc' },
  })
}

export async function createWebhookEndpoint(input: CreateWebhookInput) {
  const { userId, orgId } = await getAdminOrg()
  const validated = createWebhookSchema.parse(input)
  const safeUrl = validateWebhookUrl(validated.url)
  const secret = generateWebhookSecret()

  const endpoint = await prisma.webhookEndpoint.create({
    data: {
      organizationId: orgId,
      name: validated.name,
      url: safeUrl,
      secret,
      events: validated.events,
      createdBy: userId,
    },
    select: {
      id: true,
      name: true,
      url: true,
      events: true,
      isActive: true,
      createdAt: true,
    },
  })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'CREATE',
    entityType: 'WebhookEndpoint',
    entityId: endpoint.id,
    newValues: { name: endpoint.name, url: endpoint.url, events: endpoint.events },
  })

  revalidatePath('/dashboard/settings/webhooks')
  return { endpoint, signingSecret: secret }
}

export async function toggleWebhookEndpoint(id: string, isActive: boolean) {
  const { userId, orgId } = await getAdminOrg()
  const existing = await prisma.webhookEndpoint.findFirst({
    where: { id, organizationId: orgId },
    select: { id: true, isActive: true },
  })
  if (!existing) throw new Error('Webhook endpoint not found')

  await prisma.webhookEndpoint.update({
    where: { id },
    data: { isActive },
  })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'UPDATE',
    entityType: 'WebhookEndpoint',
    entityId: id,
    oldValues: { isActive: existing.isActive },
    newValues: { isActive },
  })

  revalidatePath('/dashboard/settings/webhooks')
  return { success: true }
}

export async function deleteWebhookEndpoint(id: string) {
  const { userId, orgId } = await getAdminOrg()
  const existing = await prisma.webhookEndpoint.findFirst({
    where: { id, organizationId: orgId },
    select: { id: true, name: true, url: true },
  })
  if (!existing) throw new Error('Webhook endpoint not found')

  await prisma.webhookEndpoint.delete({ where: { id } })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'DELETE',
    entityType: 'WebhookEndpoint',
    entityId: id,
    oldValues: existing as unknown as Record<string, unknown>,
  })

  revalidatePath('/dashboard/settings/webhooks')
  return { success: true }
}
