'use server'

import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { logAudit } from '@/lib/audit'
import { z } from 'zod'
import { Decimal } from '@prisma/client/runtime/library'
import { requirePermission } from '@/lib/auth'

const lineItemSchema = z.object({
  accountId: z.string().min(1),
  amount: z.number().nonnegative(),
  period: z.enum(['MONTHLY', 'QUARTERLY', 'ANNUAL']).default('ANNUAL'),
})

const createBudgetSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  fiscalYear: z.number().int().min(2020).max(2100),
  startDate: z.coerce.date(),
  endDate: z.coerce.date(),
  lineItems: z.array(lineItemSchema).min(1),
})

type CreateBudgetInput = z.input<typeof createBudgetSchema>

import { getOrgWithModuleCheck } from '@/lib/module-access'

async function getOrganization() {
  const { userId, orgId } = await getOrgWithModuleCheck('FINANCE')
  return { userId, orgId }
}

export async function getBudgets() {
  const { orgId } = await getOrganization()
  return prisma.budget.findMany({
    where: { organizationId: orgId, deletedAt: null },
    orderBy: { fiscalYear: 'desc' },
    include: { 
      lineItems: { include: { account: { select: { accountName: true, accountNumber: true } } } },
      _count: { select: { lineItems: true } }
    }
  })
}

export async function getBudget(id: string) {
  const { orgId } = await getOrganization()
  return prisma.budget.findFirst({
    where: { id, organizationId: orgId, deletedAt: null },
    include: { lineItems: { include: { account: true } } }
  })
}

export async function createBudget(input: CreateBudgetInput) {
  const { userId, orgId } = await getOrganization()
  await requirePermission('finance:write')
  const validated = createBudgetSchema.parse(input)
  const accountIds = [...new Set(validated.lineItems.map(item => item.accountId))]
  const accounts = await prisma.account.findMany({
    where: { id: { in: accountIds }, organizationId: orgId, deletedAt: null },
    select: { id: true },
  })
  if (accounts.length !== accountIds.length) throw new Error('One or more budget accounts were not found')

  const totalAmount = validated.lineItems.reduce((sum, item) => sum + item.amount, 0)

  const budget = await prisma.budget.create({
    data: {
      name: validated.name,
      fiscalYear: validated.fiscalYear,
      startDate: validated.startDate,
      endDate: validated.endDate,
      totalAmount: new Decimal(totalAmount),
      organizationId: orgId,
      createdBy: userId,
      lineItems: {
        create: validated.lineItems.map(item => ({
          accountId: item.accountId,
          amount: new Decimal(item.amount),
          period: item.period,
        }))
      }
    },
    include: { lineItems: true }
  })

  await logAudit({ organizationId: orgId, userId, action: 'CREATE', entityType: 'Budget', entityId: budget.id, newValues: budget as unknown as Record<string, unknown> })
  revalidatePath('/dashboard/finance/budgets')
  return budget
}

export async function updateBudgetStatus(id: string, status: string) {
  const { userId, orgId } = await getOrganization()
  await requirePermission('finance:write')
  const existing = await prisma.budget.findFirst({ where: { id, organizationId: orgId, deletedAt: null } })
  if (!existing) throw new Error('Budget not found')

  const budget = await prisma.budget.update({
    where: { id },
    data: { status, updatedBy: userId }
  })

  await logAudit({ organizationId: orgId, userId, action: 'UPDATE', entityType: 'Budget', entityId: budget.id, oldValues: { status: existing.status }, newValues: { status: budget.status } })
  revalidatePath('/dashboard/finance/budgets')
  return budget
}

export async function deleteBudget(id: string) {
  const { userId, orgId } = await getOrganization()
  await requirePermission('finance:write')
  const existing = await prisma.budget.findFirst({ where: { id, organizationId: orgId, deletedAt: null } })
  if (!existing) throw new Error('Budget not found')

  await prisma.budget.update({ where: { id }, data: { deletedAt: new Date(), deletedBy: userId } })
  await logAudit({ organizationId: orgId, userId, action: 'DELETE', entityType: 'Budget', entityId: id, oldValues: existing as unknown as Record<string, unknown> })
  revalidatePath('/dashboard/finance/budgets')
  return { success: true }
}

export async function getBudgetStats() {
  const { orgId } = await getOrganization()
  const currentYear = new Date().getFullYear()
  
  const [total, active, currentYearBudgets] = await Promise.all([
    prisma.budget.count({ where: { organizationId: orgId, deletedAt: null } }),
    prisma.budget.count({ where: { organizationId: orgId, status: 'ACTIVE', deletedAt: null } }),
    prisma.budget.aggregate({ 
      where: { organizationId: orgId, fiscalYear: currentYear, deletedAt: null },
      _sum: { totalAmount: true }
    }),
  ])

  return { 
    total, 
    active, 
    currentYearTotal: Number(currentYearBudgets._sum.totalAmount || 0) 
  }
}

// Budget vs Actual comparison
export async function getBudgetVsActual(budgetId: string) {
  const { orgId } = await getOrganization()
  
  const budget = await prisma.budget.findFirst({
    where: { id: budgetId, organizationId: orgId, deletedAt: null },
    include: { lineItems: { include: { account: true } } }
  })
  
  if (!budget) throw new Error('Budget not found')

  // Get actual transactions for each account in the budget period
  const comparison = await Promise.all(
    budget.lineItems.map(async (item) => {
      const actual = await prisma.transactionEntry.aggregate({
        where: {
          accountId: item.accountId,
          transaction: {
            organizationId: orgId,
            transactionDate: { gte: budget.startDate, lte: budget.endDate },
            deletedAt: null
          }
        },
        _sum: { debit: true, credit: true }
      })
      
      const actualAmount = Number(actual._sum.debit || 0) - Number(actual._sum.credit || 0)
      const budgetAmount = Number(item.amount)
      const variance = budgetAmount - actualAmount
      const variancePercent = budgetAmount > 0 ? (variance / budgetAmount) * 100 : 0

      return {
        accountId: item.accountId,
        accountName: item.account.accountName,
        accountNumber: item.account.accountNumber,
        budgeted: budgetAmount,
        actual: actualAmount,
        variance,
        variancePercent
      }
    })
  )

  return { budget, comparison }
}
