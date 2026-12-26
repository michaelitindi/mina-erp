'use server'

import { auth } from '@clerk/nextjs/server'
import { prisma } from '@/lib/prisma'
import { Decimal } from '@prisma/client/runtime/library'
import { serializeDecimal } from '@/lib/utils'
import { requirePermission } from '@/lib/auth'

async function getOrganization() {
  const { userId, orgId } = await auth()
  if (!userId || !orgId) return null
  await requirePermission('reports:read')

  const org = await prisma.organization.findUnique({
    where: { clerkOrgId: orgId },
    select: { id: true }
  })

  if (!org) return null
  return { orgId: org.id }
}

function assertDateRange(startDate: Date, endDate: Date) {
  if (
    !(startDate instanceof Date)
    || Number.isNaN(startDate.getTime())
    || !(endDate instanceof Date)
    || Number.isNaN(endDate.getTime())
    || startDate > endDate
  ) {
    throw new Error('Invalid financial report date range')
  }
}

export type FinancialStatementLine = {
  accountNumber: string
  accountName: string
  balance: number
}

export type ProfitAndLoss = {
  revenue: FinancialStatementLine[]
  expenses: FinancialStatementLine[]
  totalRevenue: number
  totalExpenses: number
  netIncome: number
}

export type BalanceSheet = {
  assets: FinancialStatementLine[]
  liabilities: FinancialStatementLine[]
  equity: FinancialStatementLine[]
  totalAssets: number
  totalLiabilities: number
  totalEquity: number
}

export type TrialBalanceLine = {
  accountNumber: string
  accountName: string
  debit: number
  credit: number
}

export type TrialBalance = {
  lines: TrialBalanceLine[]
  totalDebit: number
  totalCredit: number
}

/**
 * Generates a Profit & Loss statement based on GL entries
 */
export async function getProfitAndLoss(startDate: Date, endDate: Date): Promise<ProfitAndLoss | null> {
  assertDateRange(startDate, endDate)
  const orgResult = await getOrganization()
  if (!orgResult) return null
  const { orgId } = orgResult

  // Find all revenue and expense accounts and their entries in the period
  const accounts = await prisma.account.findMany({
    where: {
      organizationId: orgId,
      accountType: { in: ['REVENUE', 'EXPENSE'] },
    },
    include: {
      entries: {
        where: {
          transaction: {
            organizationId: orgId,
            transactionDate: { gte: startDate, lte: endDate },
            status: 'POSTED',
            deletedAt: null,
          }
        }
      }
    }
  })

  const revenue: FinancialStatementLine[] = []
  const expenses: FinancialStatementLine[] = []
  let totalRevenue = new Decimal(0)
  let totalExpenses = new Decimal(0)

  accounts.forEach(acc => {
    const balance = acc.entries.reduce((sum, entry) => {
      const debit = new Decimal(entry.debit)
      const credit = new Decimal(entry.credit)
      return sum.add(acc.accountType === 'REVENUE' ? credit.sub(debit) : debit.sub(credit))
    }, new Decimal(0))

    const line = {
      accountNumber: acc.accountNumber,
      accountName: acc.accountName,
      balance: Number(balance.toFixed(4)),
    }

    if (acc.accountType === 'REVENUE') {
      revenue.push(line)
      totalRevenue = totalRevenue.add(balance)
    } else {
      expenses.push(line)
      totalExpenses = totalExpenses.add(balance)
    }
  })

  revenue.sort((a, b) => a.accountNumber.localeCompare(b.accountNumber))
  expenses.sort((a, b) => a.accountNumber.localeCompare(b.accountNumber))
  return serializeDecimal({
    revenue,
    expenses,
    totalRevenue: Number(totalRevenue.toFixed(4)),
    totalExpenses: Number(totalExpenses.toFixed(4)),
    netIncome: Number(totalRevenue.sub(totalExpenses).toFixed(4)),
  })
}

/**
 * Generates a Balance Sheet based on account balances as of a date
 */
export async function getBalanceSheet(asOfDate: Date): Promise<BalanceSheet | null> {
  if (!(asOfDate instanceof Date) || Number.isNaN(asOfDate.getTime())) {
    throw new Error('Invalid balance sheet date')
  }
  const orgResult = await getOrganization()
  if (!orgResult) return null
  const { orgId } = orgResult

  const accounts = await prisma.account.findMany({
    where: {
      organizationId: orgId,
      accountType: { in: ['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'] },
    },
    include: {
      entries: {
        where: {
          transaction: {
            organizationId: orgId,
            transactionDate: { lte: asOfDate },
            status: 'POSTED',
            deletedAt: null,
          }
        }
      }
    }
  })

  const assets: FinancialStatementLine[] = []
  const liabilities: FinancialStatementLine[] = []
  const equity: FinancialStatementLine[] = []
  let totalAssets = new Decimal(0)
  let totalLiabilities = new Decimal(0)
  let totalEquity = new Decimal(0)
  let currentEarnings = new Decimal(0)

  accounts.forEach(acc => {
    const balance = acc.entries.reduce((sum, entry) => {
      const debit = new Decimal(entry.debit)
      const credit = new Decimal(entry.credit)
      if (acc.accountType === 'ASSET' || acc.accountType === 'EXPENSE') {
        return sum.add(debit).sub(credit)
      }
      return sum.add(credit).sub(debit)
    }, new Decimal(0))
    const line = {
      accountNumber: acc.accountNumber,
      accountName: acc.accountName,
      balance: Number(balance.toFixed(4)),
    }

    if (acc.accountType === 'ASSET') {
      assets.push(line)
      totalAssets = totalAssets.add(balance)
    } else if (acc.accountType === 'LIABILITY') {
      liabilities.push(line)
      totalLiabilities = totalLiabilities.add(balance)
    } else if (acc.accountType === 'EQUITY') {
      equity.push(line)
      totalEquity = totalEquity.add(balance)
    } else if (acc.accountType === 'REVENUE') {
      currentEarnings = currentEarnings.add(balance)
    } else {
      currentEarnings = currentEarnings.sub(balance)
    }
  })

  if (!currentEarnings.isZero()) {
    equity.push({
      accountNumber: 'CURRENT_EARNINGS',
      accountName: 'Current Earnings',
      balance: Number(currentEarnings.toFixed(4)),
    })
    totalEquity = totalEquity.add(currentEarnings)
  }
  assets.sort((a, b) => a.accountNumber.localeCompare(b.accountNumber))
  liabilities.sort((a, b) => a.accountNumber.localeCompare(b.accountNumber))
  equity.sort((a, b) => a.accountNumber.localeCompare(b.accountNumber))

  return serializeDecimal({
    assets,
    liabilities,
    equity,
    totalAssets: Number(totalAssets.toFixed(4)),
    totalLiabilities: Number(totalLiabilities.toFixed(4)),
    totalEquity: Number(totalEquity.toFixed(4)),
  })
}

export async function getTrialBalance(asOfDate: Date): Promise<TrialBalance | null> {
  if (!(asOfDate instanceof Date) || Number.isNaN(asOfDate.getTime())) {
    throw new Error('Invalid trial balance date')
  }
  const orgResult = await getOrganization()
  if (!orgResult) return null
  const { orgId } = orgResult

  const accounts = await prisma.account.findMany({
    where: { organizationId: orgId },
    include: {
      entries: {
        where: {
          transaction: {
            organizationId: orgId,
            transactionDate: { lte: asOfDate },
            status: 'POSTED',
            deletedAt: null,
          }
        }
      }
    }
  })

  let totalDebit = new Decimal(0)
  let totalCredit = new Decimal(0)
  const lines = accounts.flatMap(account => {
    const netDebit = account.entries.reduce(
      (sum, entry) => sum.add(entry.debit).sub(entry.credit),
      new Decimal(0)
    )
    const debit = netDebit.greaterThan(0) ? netDebit : new Decimal(0)
    const credit = netDebit.lessThan(0) ? netDebit.abs() : new Decimal(0)
    if (debit.isZero() && credit.isZero()) return []
    totalDebit = totalDebit.add(debit)
    totalCredit = totalCredit.add(credit)
    return [{
      accountNumber: account.accountNumber,
      accountName: account.accountName,
      debit: Number(debit.toFixed(4)),
      credit: Number(credit.toFixed(4)),
    }]
  }).sort((a, b) => a.accountNumber.localeCompare(b.accountNumber))

  return serializeDecimal({
    lines,
    totalDebit: Number(totalDebit.toFixed(4)),
    totalCredit: Number(totalCredit.toFixed(4)),
  })
}

export type VatSummaryLine = {
  category: string
  rate: number
  amount: number
  taxAmount: number
}

export type Vat3Summary = {
  sales: VatSummaryLine[]
  purchases: VatSummaryLine[]
  totalOutputTax: number
  totalInputTax: number
  netVatPayable: number
}

/**
 * Generates a VAT 3 summary for KRA returns
 */
export async function getVat3Summary(startDate: Date, endDate: Date): Promise<Vat3Summary | null> {
  assertDateRange(startDate, endDate)
  const orgResult = await getOrganization()
  if (!orgResult) return null
  const { orgId } = orgResult

  // 1. Get all posted invoices in period
  const invoices = await prisma.invoice.findMany({
    where: {
      organizationId: orgId,
      invoiceDate: { gte: startDate, lte: endDate },
      status: { not: 'VOID' },
      deletedAt: null
    },
    include: { lineItems: true }
  })

  // 2. Get all approved bills in period
  const bills = await prisma.bill.findMany({
    where: {
      organizationId: orgId,
      billDate: { gte: startDate, lte: endDate },
      status: { not: 'VOID' },
      deletedAt: null
    },
    include: { lineItems: true }
  })

  const groupByTax = (items: Array<{ lineItems: Array<{ taxRate: Decimal; amount: Decimal }> }>) => {
    const summary: Record<string, VatSummaryLine> = {}
    
    items.forEach(item => {
      item.lineItems.forEach(li => {
        const rate = Number(li.taxRate)
        const key = rate.toString()
        
        if (!summary[key]) {
          summary[key] = {
            category: rate === 16 ? 'Standard (16%)' : rate === 8 ? 'Fuel (8%)' : rate === 0 ? 'Zero Rated' : 'Exempt',
            rate,
            amount: 0,
            taxAmount: 0
          }
        }
        
        const lineAmount = Number(li.amount)
        const lineTax = lineAmount * (rate / 100)
        
        summary[key].amount += lineAmount
        summary[key].taxAmount += lineTax
      })
    })
    
    return Object.values(summary)
  }

  const salesSummary = groupByTax(invoices)
  const purchasesSummary = groupByTax(bills)

  const totalOutputTax = salesSummary.reduce((sum, s) => sum + s.taxAmount, 0)
  const totalInputTax = purchasesSummary.reduce((sum, p) => sum + p.taxAmount, 0)

  return serializeDecimal({
    sales: salesSummary,
    purchases: purchasesSummary,
    totalOutputTax,
    totalInputTax,
    netVatPayable: totalOutputTax - totalInputTax
  })
}
