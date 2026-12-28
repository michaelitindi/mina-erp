'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { Decimal } from '@prisma/client/runtime/library'
import { prisma } from '@/lib/prisma'
import { logAudit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { getOrgWithModuleCheck } from '@/lib/module-access'
import { serializeDecimal } from '@/lib/utils'

const createRecurringInvoiceSchema = z.object({
  customerId: z.string().min(1),
  title: z.string().trim().min(1).max(120),
  frequency: z.enum(['WEEKLY', 'MONTHLY', 'QUARTERLY', 'ANNUAL']),
  currencyCode: z.string().length(3).optional(),
  exchangeRate: z.number().positive().finite().optional(),
  dueDays: z.number().int().min(0).max(365).default(30),
  nextRunDate: z.coerce.date(),
  notes: z.string().nullable().optional(),
  lineItems: z
    .array(
      z.object({
        description: z.string().min(1),
        quantity: z.number().positive(),
        unitPrice: z.number().nonnegative(),
        taxRate: z.number().min(0).max(100).default(0),
      })
    )
    .min(1),
})

type CreateRecurringInvoiceInput = z.input<typeof createRecurringInvoiceSchema>

async function getOrganization(permission: 'finance:read' | 'finance:write' = 'finance:read') {
  await requirePermission(permission)
  return getOrgWithModuleCheck('FINANCE')
}

export async function getRecurringInvoices() {
  const { orgId } = await getOrganization('finance:read')
  const schedules = await prisma.recurringInvoice.findMany({
    where: { organizationId: orgId },
    include: { customer: { select: { companyName: true, email: true } } },
    orderBy: { nextRunDate: 'asc' },
  })
  return serializeDecimal(schedules)
}

export async function createRecurringInvoice(input: CreateRecurringInvoiceInput) {
  const { userId, orgId } = await getOrganization('finance:write')
  const validated = createRecurringInvoiceSchema.parse(input)

  const customer = await prisma.customer.findFirst({
    where: { id: validated.customerId, organizationId: orgId, deletedAt: null },
    select: { id: true },
  })
  if (!customer) throw new Error('Customer not found')

  const schedule = await prisma.recurringInvoice.create({
    data: {
      organizationId: orgId,
      customerId: validated.customerId,
      title: validated.title,
      frequency: validated.frequency,
      currencyCode: validated.currencyCode?.toUpperCase() || null,
      exchangeRate: validated.exchangeRate ? new Decimal(validated.exchangeRate) : null,
      dueDays: validated.dueDays,
      lineItemsJson: validated.lineItems,
      notes: validated.notes || null,
      status: 'ACTIVE',
      nextRunDate: validated.nextRunDate,
      createdBy: userId,
    },
  })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'CREATE',
    entityType: 'RecurringInvoice',
    entityId: schedule.id,
    newValues: schedule as unknown as Record<string, unknown>,
  })

  revalidatePath('/dashboard/finance/invoices')
  return serializeDecimal(schedule)
}

export async function updateRecurringInvoiceStatus(
  id: string,
  status: 'ACTIVE' | 'PAUSED' | 'CANCELLED'
) {
  const { userId, orgId } = await getOrganization('finance:write')

  const existing = await prisma.recurringInvoice.findFirst({
    where: { id, organizationId: orgId },
  })
  if (!existing) throw new Error('Recurring invoice schedule not found')

  const updated = await prisma.recurringInvoice.update({
    where: { id },
    data: { status },
  })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'UPDATE',
    entityType: 'RecurringInvoice',
    entityId: id,
    oldValues: { status: existing.status },
    newValues: { status },
  })

  revalidatePath('/dashboard/finance/invoices')
  return serializeDecimal(updated)
}
