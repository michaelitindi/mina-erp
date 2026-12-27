'use server'

import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { logAudit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { getOrgWithModuleCheck } from '@/lib/module-access'
import { z } from 'zod'

const createAccountingPeriodSchema = z.object({
  name: z.string().trim().min(1, 'Period name is required').max(64),
  startDate: z.coerce.date(),
  endDate: z.coerce.date(),
})

type CreateAccountingPeriodInput = z.input<typeof createAccountingPeriodSchema>

async function getOrganization(permission: 'finance:read' | 'finance:approve' = 'finance:read') {
  await requirePermission(permission)
  return getOrgWithModuleCheck('FINANCE')
}

export async function getAccountingPeriods() {
  const { orgId } = await getOrganization('finance:read')
  return prisma.accountingPeriod.findMany({
    where: { organizationId: orgId },
    orderBy: { startDate: 'desc' },
  })
}

export async function createAccountingPeriod(input: CreateAccountingPeriodInput) {
  const { userId, orgId } = await getOrganization('finance:approve')
  const validated = createAccountingPeriodSchema.parse(input)

  if (validated.startDate > validated.endDate) {
    throw new Error('Period start date must be on or before end date')
  }

  const overlapping = await prisma.accountingPeriod.findFirst({
    where: {
      organizationId: orgId,
      startDate: { lte: validated.endDate },
      endDate: { gte: validated.startDate },
    },
    select: { name: true },
  })
  if (overlapping) {
    throw new Error(`Date range overlaps with existing accounting period "${overlapping.name}"`)
  }

  const period = await prisma.accountingPeriod.create({
    data: {
      organizationId: orgId,
      name: validated.name,
      startDate: validated.startDate,
      endDate: validated.endDate,
      status: 'OPEN',
      createdBy: userId,
    },
  })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'CREATE',
    entityType: 'AccountingPeriod',
    entityId: period.id,
    newValues: period as unknown as Record<string, unknown>,
  })

  revalidatePath('/dashboard/finance')
  revalidatePath('/dashboard/reports')
  return period
}

export async function closeAccountingPeriod(id: string) {
  const { userId, orgId } = await getOrganization('finance:approve')

  const existing = await prisma.accountingPeriod.findFirst({
    where: { id, organizationId: orgId },
  })
  if (!existing) throw new Error('Accounting period not found')
  if (existing.status === 'CLOSED') throw new Error('Accounting period is already closed')

  const updated = await prisma.accountingPeriod.update({
    where: { id },
    data: {
      status: 'CLOSED',
      closedBy: userId,
      closedAt: new Date(),
    },
  })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'UPDATE',
    entityType: 'AccountingPeriod',
    entityId: id,
    oldValues: { status: existing.status },
    newValues: { status: 'CLOSED', closedBy: userId },
  })

  revalidatePath('/dashboard/finance')
  revalidatePath('/dashboard/reports')
  return updated
}

export async function reopenAccountingPeriod(id: string) {
  const { userId, orgId } = await getOrganization('finance:approve')

  const existing = await prisma.accountingPeriod.findFirst({
    where: { id, organizationId: orgId },
  })
  if (!existing) throw new Error('Accounting period not found')
  if (existing.status === 'OPEN') throw new Error('Accounting period is already open')

  const updated = await prisma.accountingPeriod.update({
    where: { id },
    data: {
      status: 'OPEN',
      closedBy: null,
      closedAt: null,
    },
  })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'UPDATE',
    entityType: 'AccountingPeriod',
    entityId: id,
    oldValues: { status: existing.status },
    newValues: { status: 'OPEN' },
  })

  revalidatePath('/dashboard/finance')
  revalidatePath('/dashboard/reports')
  return updated
}
