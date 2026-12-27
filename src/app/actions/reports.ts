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

export type AgingBuckets = {
  current: number
  days1To30: number
  days31To60: number
  days61To90: number
  days90Plus: number
  total: number
}

export type AgingEntityLine = AgingBuckets & {
  entityId: string
  entityName: string
  documentCount: number
}

export type AgingReport = {
  asOfDate: string
  entities: AgingEntityLine[]
  totals: AgingBuckets
}

function buildAgingReport(
  asOfDate: Date,
  documents: Array<{
    entityId: string
    entityName: string
    dueDate: Date
    totalAmount: Decimal | number | string
    paidAmount: Decimal | number | string
    exchangeRate?: Decimal | number | string | null
  }>
): AgingReport {
  const asOfUtc = Date.UTC(asOfDate.getUTCFullYear(), asOfDate.getUTCMonth(), asOfDate.getUTCDate())
  const byEntity = new Map<string, {
    entityId: string
    entityName: string
    documentCount: number
    current: Decimal
    days1To30: Decimal
    days31To60: Decimal
    days61To90: Decimal
    days90Plus: Decimal
    total: Decimal
  }>()

  const totals = {
    current: new Decimal(0),
    days1To30: new Decimal(0),
    days31To60: new Decimal(0),
    days61To90: new Decimal(0),
    days90Plus: new Decimal(0),
    total: new Decimal(0),
  }

  for (const doc of documents) {
    const unpaid = new Decimal(doc.totalAmount).sub(new Decimal(doc.paidAmount))
    if (unpaid.lessThanOrEqualTo(0)) continue

    const rate = doc.exchangeRate ? new Decimal(doc.exchangeRate) : new Decimal(1)
    const baseAmount = unpaid.mul(rate)

    const due = new Date(doc.dueDate)
    const dueUtc = Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate())
    const daysPastDue = Math.floor((asOfUtc - dueUtc) / 86_400_000)

    const bucket: keyof typeof totals =
      daysPastDue <= 0 ? 'current'
      : daysPastDue <= 30 ? 'days1To30'
      : daysPastDue <= 60 ? 'days31To60'
      : daysPastDue <= 90 ? 'days61To90'
      : 'days90Plus'

    const existing = byEntity.get(doc.entityId) || {
      entityId: doc.entityId,
      entityName: doc.entityName,
      documentCount: 0,
      current: new Decimal(0),
      days1To30: new Decimal(0),
      days31To60: new Decimal(0),
      days61To90: new Decimal(0),
      days90Plus: new Decimal(0),
      total: new Decimal(0),
    }

    existing.documentCount += 1
    existing[bucket] = existing[bucket].add(baseAmount)
    existing.total = existing.total.add(baseAmount)
    byEntity.set(doc.entityId, existing)

    totals[bucket] = totals[bucket].add(baseAmount)
    totals.total = totals.total.add(baseAmount)
  }

  const entities: AgingEntityLine[] = Array.from(byEntity.values())
    .map(item => ({
      entityId: item.entityId,
      entityName: item.entityName,
      documentCount: item.documentCount,
      current: Number(item.current.toFixed(4)),
      days1To30: Number(item.days1To30.toFixed(4)),
      days31To60: Number(item.days31To60.toFixed(4)),
      days61To90: Number(item.days61To90.toFixed(4)),
      days90Plus: Number(item.days90Plus.toFixed(4)),
      total: Number(item.total.toFixed(4)),
    }))
    .sort((a, b) => b.total - a.total || a.entityName.localeCompare(b.entityName))

  return serializeDecimal({
    asOfDate: asOfDate.toISOString(),
    entities,
    totals: {
      current: Number(totals.current.toFixed(4)),
      days1To30: Number(totals.days1To30.toFixed(4)),
      days31To60: Number(totals.days31To60.toFixed(4)),
      days61To90: Number(totals.days61To90.toFixed(4)),
      days90Plus: Number(totals.days90Plus.toFixed(4)),
      total: Number(totals.total.toFixed(4)),
    },
  })
}

/**
 * Generates an Accounts Receivable (AR) aging report in the organization's base currency
 */
export async function getAccountsReceivableAging(asOfDate: Date = new Date()): Promise<AgingReport | null> {
  if (!(asOfDate instanceof Date) || Number.isNaN(asOfDate.getTime())) {
    throw new Error('Invalid aging report date')
  }
  const orgResult = await getOrganization()
  if (!orgResult) return null
  const { orgId } = orgResult

  const invoices = await prisma.invoice.findMany({
    where: {
      organizationId: orgId,
      deletedAt: null,
      status: { in: ['SENT', 'OVERDUE'] },
      invoiceDate: { lte: asOfDate },
    },
    include: {
      customer: { select: { id: true, companyName: true } },
    },
  })

  return buildAgingReport(
    asOfDate,
    invoices.map(inv => ({
      entityId: inv.customer.id,
      entityName: inv.customer.companyName,
      dueDate: inv.dueDate,
      totalAmount: inv.totalAmount,
      paidAmount: inv.paidAmount,
      exchangeRate: inv.exchangeRate,
    }))
  )
}

/**
 * Generates an Accounts Payable (AP) aging report in the organization's base currency
 */
export async function getAccountsPayableAging(asOfDate: Date = new Date()): Promise<AgingReport | null> {
  if (!(asOfDate instanceof Date) || Number.isNaN(asOfDate.getTime())) {
    throw new Error('Invalid aging report date')
  }
  const orgResult = await getOrganization()
  if (!orgResult) return null
  const { orgId } = orgResult

  const bills = await prisma.bill.findMany({
    where: {
      organizationId: orgId,
      deletedAt: null,
      status: { in: ['APPROVED', 'OVERDUE'] },
      billDate: { lte: asOfDate },
    },
    include: {
      vendor: { select: { id: true, companyName: true } },
    },
  })

  return buildAgingReport(
    asOfDate,
    bills.map(bill => ({
      entityId: bill.vendor.id,
      entityName: bill.vendor.companyName,
      dueDate: bill.dueDate,
      totalAmount: bill.totalAmount,
      paidAmount: bill.paidAmount,
      exchangeRate: bill.exchangeRate,
    }))
  )
}

export type CashFlowStatement = {
  startDate: string
  endDate: string
  openingCash: number
  operating: number
  investing: number
  financing: number
  netChange: number
  closingCash: number
}

function isCashAccount(accountNumber: string): boolean {
  return accountNumber.startsWith('10')
}

function classifyCashFlowCategory(
  counterparts: Array<{ accountNumber: string; accountType: string }>
): 'operating' | 'investing' | 'financing' {
  for (const acc of counterparts) {
    const num = parseInt(acc.accountNumber, 10)
    if (!Number.isNaN(num) && num >= 1500 && num < 2000) {
      return 'investing'
    }
  }
  for (const acc of counterparts) {
    const num = parseInt(acc.accountNumber, 10)
    if (acc.accountType === 'EQUITY' || (!Number.isNaN(num) && num >= 2500 && num < 4000)) {
      return 'financing'
    }
  }
  return 'operating'
}

/**
 * Generates a Cash Flow Statement (Operating, Investing, Financing) from posted GL transactions
 */
export async function getCashFlowStatement(
  startDate: Date,
  endDate: Date
): Promise<CashFlowStatement | null> {
  assertDateRange(startDate, endDate)
  const orgResult = await getOrganization()
  if (!orgResult) return null
  const { orgId } = orgResult

  const [openingCashAccounts, periodTransactions] = await Promise.all([
    prisma.account.findMany({
      where: {
        organizationId: orgId,
        accountNumber: { startsWith: '10' },
      },
      include: {
        entries: {
          where: {
            transaction: {
              organizationId: orgId,
              transactionDate: { lt: startDate },
              status: 'POSTED',
              deletedAt: null,
            },
          },
        },
      },
    }),
    prisma.transaction.findMany({
      where: {
        organizationId: orgId,
        transactionDate: { gte: startDate, lte: endDate },
        status: 'POSTED',
        deletedAt: null,
        entries: {
          some: {
            account: {
              accountNumber: { startsWith: '10' },
            },
          },
        },
      },
      include: {
        entries: {
          include: {
            account: {
              select: { accountNumber: true, accountName: true, accountType: true },
            },
          },
        },
      },
    }),
  ])

  let openingCash = new Decimal(0)
  for (const acc of openingCashAccounts) {
    for (const entry of acc.entries) {
      openingCash = openingCash.add(new Decimal(entry.debit)).sub(new Decimal(entry.credit))
    }
  }

  let operating = new Decimal(0)
  let investing = new Decimal(0)
  let financing = new Decimal(0)

  for (const tx of periodTransactions) {
    let netCash = new Decimal(0)
    const counterparts: Array<{ accountNumber: string; accountType: string }> = []

    for (const entry of tx.entries) {
      if (isCashAccount(entry.account.accountNumber)) {
        netCash = netCash.add(new Decimal(entry.debit)).sub(new Decimal(entry.credit))
      } else {
        counterparts.push({
          accountNumber: entry.account.accountNumber,
          accountType: entry.account.accountType,
        })
      }
    }

    if (netCash.isZero()) continue

    const category = classifyCashFlowCategory(counterparts)
    if (category === 'investing') {
      investing = investing.add(netCash)
    } else if (category === 'financing') {
      financing = financing.add(netCash)
    } else {
      operating = operating.add(netCash)
    }
  }

  const netChange = operating.add(investing).add(financing)
  const closingCash = openingCash.add(netChange)

  return serializeDecimal({
    startDate: startDate.toISOString(),
    endDate: endDate.toISOString(),
    openingCash: Number(openingCash.toFixed(4)),
    operating: Number(operating.toFixed(4)),
    investing: Number(investing.toFixed(4)),
    financing: Number(financing.toFixed(4)),
    netChange: Number(netChange.toFixed(4)),
    closingCash: Number(closingCash.toFixed(4)),
  })
}
