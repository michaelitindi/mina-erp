'use server'

import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { logAudit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { getOrgWithModuleCheck } from '@/lib/module-access'
import { postToLedger } from '@/lib/finance'
import { serializeDecimal } from '@/lib/utils'

async function getOrganization(permission: 'finance:read' | 'finance:approve' = 'finance:read') {
  await requirePermission(permission)
  return getOrgWithModuleCheck('FINANCE')
}

export async function getJournalEntries(limit: number = 50) {
  const { orgId } = await getOrganization('finance:read')
  const take = Math.min(Math.max(limit, 1), 200)

  const transactions = await prisma.transaction.findMany({
    where: {
      organizationId: orgId,
      deletedAt: null,
    },
    orderBy: { transactionDate: 'desc' },
    take,
    include: {
      entries: {
        include: {
          account: {
            select: { accountNumber: true, accountName: true },
          },
        },
      },
    },
  })

  const reversalRefs = new Set(
    transactions
      .map(t => t.referenceNumber)
      .filter((ref): ref is string => typeof ref === 'string' && ref.startsWith('REV-'))
  )

  return serializeDecimal(
    transactions.map(tx => ({
      ...tx,
      isReversed: reversalRefs.has(`REV-${tx.id}`),
      isReversal: Boolean(tx.referenceNumber?.startsWith('REV-')),
    }))
  )
}

/**
 * Reverses a posted General Ledger transaction by creating an offsetting entry.
 * Enforces accounting period locks on the reversal date via postToLedger().
 */
export async function reverseJournalEntry(
  transactionId: string,
  reason: string,
  reversalDate: Date = new Date()
) {
  const { userId, orgId } = await getOrganization('finance:approve')

  const trimmedReason = reason.trim()
  if (!trimmedReason) {
    throw new Error('A reason is required to reverse a journal entry')
  }
  if (!(reversalDate instanceof Date) || Number.isNaN(reversalDate.getTime())) {
    throw new Error('Invalid reversal date')
  }

  const original = await prisma.transaction.findFirst({
    where: {
      id: transactionId,
      organizationId: orgId,
      deletedAt: null,
    },
    include: {
      entries: {
        include: {
          account: {
            select: { accountNumber: true },
          },
        },
      },
    },
  })

  if (!original) {
    throw new Error('Journal entry not found')
  }
  if (original.status !== 'POSTED') {
    throw new Error('Only posted journal entries can be reversed')
  }
  if (original.referenceNumber?.startsWith('REV-')) {
    throw new Error('A reversal entry cannot be reversed again')
  }

  const reversalRef = `REV-${original.id}`
  const existingReversal = await prisma.transaction.findFirst({
    where: {
      organizationId: orgId,
      referenceNumber: reversalRef,
      deletedAt: null,
    },
    select: { id: true },
  })
  if (existingReversal) {
    throw new Error('This journal entry has already been reversed')
  }

  const reversal = await prisma.$transaction(async (tx) => {
    return postToLedger(tx, {
      organizationId: orgId,
      transactionDate: reversalDate,
      description: `Reversal of ${original.referenceNumber || original.id}: ${trimmedReason}`,
      referenceNumber: reversalRef,
      userId,
      currencyCode: original.currencyCode || undefined,
      exchangeRate: original.exchangeRate || 1,
      entries: original.entries.map((entry) => ({
        accountNumber: entry.account.accountNumber,
        debit: entry.currencyCredit ?? entry.credit,
        credit: entry.currencyDebit ?? entry.debit,
        baseDebit: entry.credit,
        baseCredit: entry.debit,
        description: `Reversal: ${entry.description || original.description}`,
      })),
    })
  })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'CREATE',
    entityType: 'TransactionReversal',
    entityId: reversal.id,
    newValues: {
      originalTransactionId: original.id,
      reversalTransactionId: reversal.id,
      reason: trimmedReason,
      reversalDate: reversalDate.toISOString(),
    },
  })

  revalidatePath('/dashboard/finance/journal')
  revalidatePath('/dashboard/finance/accounts')
  revalidatePath('/dashboard/reports')

  return serializeDecimal(reversal)
}
