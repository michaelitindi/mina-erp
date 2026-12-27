'use server'

import { revalidatePath } from 'next/cache'
import { Decimal } from '@prisma/client/runtime/library'
import { prisma } from '@/lib/prisma'
import { logAudit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { getOrgWithModuleCheck } from '@/lib/module-access'
import { serializeDecimal } from '@/lib/utils'

async function getOrganization(
  permission: 'finance:read' | 'finance:write' | 'finance:approve' = 'finance:read'
) {
  await requirePermission(permission)
  return getOrgWithModuleCheck('FINANCE')
}

function parseCsvLine(line: string): string[] {
  const result: string[] = []
  let current = ''
  let inQuotes = false

  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"'
        i++
      } else {
        inQuotes = !inQuotes
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  result.push(current.trim())
  return result
}

export async function getBankReconciliationData(accountNumber: string = '1010') {
  const { orgId } = await getOrganization('finance:read')

  const [lines, glTransactions] = await Promise.all([
    prisma.bankStatementLine.findMany({
      where: { organizationId: orgId, accountNumber },
      orderBy: { statementDate: 'desc' },
      take: 200,
    }),
    prisma.transaction.findMany({
      where: {
        organizationId: orgId,
        status: 'POSTED',
        deletedAt: null,
        entries: {
          some: {
            account: { accountNumber },
          },
        },
      },
      orderBy: { transactionDate: 'desc' },
      take: 200,
      include: {
        entries: {
          where: { account: { accountNumber } },
          include: { account: { select: { accountNumber: true, accountName: true } } },
        },
      },
    }),
  ])

  const matchedTxIds = new Set(
    lines.map(l => l.matchedTransactionId).filter((id): id is string => Boolean(id))
  )

  const openGlTransactions = glTransactions
    .filter(tx => !matchedTxIds.has(tx.id))
    .map(tx => {
      const netAmount = tx.entries.reduce(
        (sum, e) => sum.add(new Decimal(e.debit)).sub(new Decimal(e.credit)),
        new Decimal(0)
      )
      return {
        id: tx.id,
        transactionDate: tx.transactionDate,
        description: tx.description,
        referenceNumber: tx.referenceNumber,
        amount: Number(netAmount.toFixed(4)),
      }
    })

  const unmatchedCount = lines.filter(l => l.status === 'UNMATCHED').length
  const matchedCount = lines.filter(l => l.status === 'MATCHED').length
  const statementBalance = lines
    .filter(l => l.status !== 'IGNORED')
    .reduce((sum, l) => sum.add(new Decimal(l.amount)), new Decimal(0))

  return serializeDecimal({
    accountNumber,
    lines,
    openGlTransactions,
    summary: {
      totalLines: lines.length,
      unmatchedCount,
      matchedCount,
      statementBalance: Number(statementBalance.toFixed(4)),
    },
  })
}

/**
 * Imports bank statement rows from CSV text (`date,description,amount[,reference]`).
 */
export async function importBankStatementCsv(
  csvText: string,
  accountNumber: string = '1010'
) {
  const { userId, orgId } = await getOrganization('finance:write')

  const rawLines = csvText
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean)

  if (rawLines.length === 0) {
    throw new Error('CSV content is empty')
  }

  // Skip header row if the first column looks like a header
  const firstCols = parseCsvLine(rawLines[0]).map(c => c.toLowerCase())
  const startIndex = firstCols[0].includes('date') ? 1 : 0
  const dataLines = rawLines.slice(startIndex)

  if (dataLines.length === 0) {
    throw new Error('CSV contains no statement rows')
  }

  const parsedRows: Array<{
    organizationId: string
    accountNumber: string
    statementDate: Date
    description: string
    reference: string | null
    amount: Decimal
    status: string
    createdBy: string
  }> = []

  for (let idx = 0; idx < dataLines.length; idx++) {
    const cols = parseCsvLine(dataLines[idx])
    if (cols.length < 3) {
      throw new Error(`Invalid CSV row ${idx + 1}: expected at least date, description, amount`)
    }
    const [dateStr, description, amountStr, reference] = cols
    const statementDate = new Date(dateStr)
    if (Number.isNaN(statementDate.getTime())) {
      throw new Error(`Invalid date on row ${idx + 1}: "${dateStr}"`)
    }
    if (!description) {
      throw new Error(`Missing description on row ${idx + 1}`)
    }
    const cleanedAmount = amountStr.replace(/,/g, '')
    const amountNum = Number(cleanedAmount)
    if (!Number.isFinite(amountNum) || amountNum === 0) {
      throw new Error(`Invalid amount on row ${idx + 1}: "${amountStr}"`)
    }

    parsedRows.push({
      organizationId: orgId,
      accountNumber,
      statementDate,
      description,
      reference: reference || null,
      amount: new Decimal(cleanedAmount),
      status: 'UNMATCHED',
      createdBy: userId,
    })
  }

  const created = await prisma.bankStatementLine.createMany({
    data: parsedRows,
  })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'CREATE',
    entityType: 'BankStatementImport',
    entityId: `${accountNumber}-${Date.now()}`,
    newValues: { accountNumber, importedCount: created.count },
  })

  revalidatePath('/dashboard/finance/reconciliation')
  return { importedCount: created.count }
}

/**
 * Matches a bank statement line against a posted GL transaction touching the same bank account.
 */
export async function matchStatementLine(lineId: string, transactionId: string) {
  const { userId, orgId } = await getOrganization('finance:approve')

  const line = await prisma.bankStatementLine.findFirst({
    where: { id: lineId, organizationId: orgId },
  })
  if (!line) throw new Error('Bank statement line not found')
  if (line.status === 'MATCHED') throw new Error('Statement line is already matched')

  const alreadyMatched = await prisma.bankStatementLine.findFirst({
    where: {
      organizationId: orgId,
      matchedTransactionId: transactionId,
      status: 'MATCHED',
    },
    select: { id: true },
  })
  if (alreadyMatched) {
    throw new Error('This GL transaction is already matched to another statement line')
  }

  const tx = await prisma.transaction.findFirst({
    where: {
      id: transactionId,
      organizationId: orgId,
      status: 'POSTED',
      deletedAt: null,
    },
    include: {
      entries: {
        where: { account: { accountNumber: line.accountNumber } },
      },
    },
  })
  if (!tx || tx.entries.length === 0) {
    throw new Error('Matching GL transaction not found for this bank account')
  }

  const glNet = tx.entries.reduce(
    (sum, e) => sum.add(new Decimal(e.debit)).sub(new Decimal(e.credit)),
    new Decimal(0)
  )
  const diff = glNet.sub(new Decimal(line.amount)).abs()
  if (diff.greaterThan(new Decimal('0.01'))) {
    throw new Error(
      `Amount mismatch: statement line (${new Decimal(line.amount).toFixed(2)}) does not match GL transaction (${glNet.toFixed(2)})`
    )
  }

  const updated = await prisma.bankStatementLine.update({
    where: { id: lineId },
    data: {
      status: 'MATCHED',
      matchedTransactionId: transactionId,
      reconciledBy: userId,
      reconciledAt: new Date(),
    },
  })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'UPDATE',
    entityType: 'BankStatementLine',
    entityId: lineId,
    oldValues: { status: line.status },
    newValues: { status: 'MATCHED', matchedTransactionId: transactionId },
  })

  revalidatePath('/dashboard/finance/reconciliation')
  return serializeDecimal(updated)
}

export async function unmatchStatementLine(lineId: string) {
  const { userId, orgId } = await getOrganization('finance:approve')

  const line = await prisma.bankStatementLine.findFirst({
    where: { id: lineId, organizationId: orgId },
  })
  if (!line) throw new Error('Bank statement line not found')

  const updated = await prisma.bankStatementLine.update({
    where: { id: lineId },
    data: {
      status: 'UNMATCHED',
      matchedTransactionId: null,
      reconciledBy: null,
      reconciledAt: null,
    },
  })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'UPDATE',
    entityType: 'BankStatementLine',
    entityId: lineId,
    oldValues: { status: line.status, matchedTransactionId: line.matchedTransactionId },
    newValues: { status: 'UNMATCHED' },
  })

  revalidatePath('/dashboard/finance/reconciliation')
  return serializeDecimal(updated)
}

export async function ignoreStatementLine(lineId: string) {
  const { userId, orgId } = await getOrganization('finance:approve')

  const line = await prisma.bankStatementLine.findFirst({
    where: { id: lineId, organizationId: orgId },
  })
  if (!line) throw new Error('Bank statement line not found')

  const updated = await prisma.bankStatementLine.update({
    where: { id: lineId },
    data: {
      status: 'IGNORED',
      matchedTransactionId: null,
      reconciledBy: userId,
      reconciledAt: new Date(),
    },
  })

  revalidatePath('/dashboard/finance/reconciliation')
  return serializeDecimal(updated)
}
