import { beforeEach, describe, expect, it, vi } from 'vitest'
import { auth } from '@clerk/nextjs/server'
import { prisma } from '@/lib/prisma'
import { getBalanceSheet, getProfitAndLoss, getTrialBalance } from '@/app/actions/reports'
import { Decimal } from '@prisma/client/runtime/library'

vi.mock('@clerk/nextjs/server', () => ({
  auth: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    organization: { findUnique: vi.fn() },
    account: { findMany: vi.fn() },
  },
}))

describe('financial statements', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(auth).mockResolvedValue({ userId: 'user-1', orgId: 'clerk-org-1', orgRole: 'org:accountant' } as never)
    vi.mocked(prisma.organization.findUnique).mockResolvedValue({ id: 'org-1' } as never)
  })

  it('calculates profit and loss from posted ledger entries using decimal arithmetic', async () => {
    vi.mocked(prisma.account.findMany).mockResolvedValue([
      {
        accountNumber: '4000',
        accountName: 'Sales',
        accountType: 'REVENUE',
        entries: [{ debit: new Decimal('5'), credit: new Decimal('100') }],
      },
      {
        accountNumber: '5000',
        accountName: 'Expenses',
        accountType: 'EXPENSE',
        entries: [{ debit: new Decimal('40'), credit: new Decimal('0') }],
      },
    ] as never)

    const report = await getProfitAndLoss(new Date('2026-01-01'), new Date('2026-12-31'))

    expect(report).toMatchObject({
      totalRevenue: 95,
      totalExpenses: 40,
      netIncome: 55,
      revenue: [{ accountNumber: '4000', balance: 95 }],
      expenses: [{ accountNumber: '5000', balance: 40 }],
    })
    expect(vi.mocked(prisma.account.findMany).mock.calls[0][0]).toMatchObject({
      where: { organizationId: 'org-1' },
      include: {
        entries: {
          where: {
            transaction: {
              organizationId: 'org-1',
              transactionDate: { gte: new Date('2026-01-01'), lte: new Date('2026-12-31') },
              status: 'POSTED',
              deletedAt: null,
            },
          },
        },
      },
    })
  })

  it('builds a balance sheet as of the requested date and includes unclosed earnings', async () => {
    vi.mocked(prisma.account.findMany).mockResolvedValue([
      { accountNumber: '1000', accountName: 'Cash', accountType: 'ASSET', entries: [{ debit: new Decimal(100), credit: new Decimal(0) }] },
      { accountNumber: '2000', accountName: 'Payables', accountType: 'LIABILITY', entries: [{ debit: new Decimal(0), credit: new Decimal(25) }] },
      { accountNumber: '3000', accountName: 'Capital', accountType: 'EQUITY', entries: [{ debit: new Decimal(0), credit: new Decimal(10) }] },
      { accountNumber: '4000', accountName: 'Sales', accountType: 'REVENUE', entries: [{ debit: new Decimal(0), credit: new Decimal(80) }] },
      { accountNumber: '5000', accountName: 'Expenses', accountType: 'EXPENSE', entries: [{ debit: new Decimal(15), credit: new Decimal(0) }] },
    ] as never)
    const asOfDate = new Date('2026-06-30T23:59:59.999Z')

    const report = await getBalanceSheet(asOfDate)

    expect(report).toMatchObject({
      totalAssets: 100,
      totalLiabilities: 25,
      totalEquity: 75,
      equity: [
        { accountNumber: '3000', balance: 10 },
        { accountNumber: 'CURRENT_EARNINGS', balance: 65 },
      ],
    })
    expect(report!.totalAssets).toBe(report!.totalLiabilities + report!.totalEquity)
    expect(vi.mocked(prisma.account.findMany).mock.calls[0][0]).toMatchObject({
      include: {
        entries: {
          where: {
            transaction: {
              organizationId: 'org-1',
              transactionDate: { lte: asOfDate },
              status: 'POSTED',
              deletedAt: null,
            },
          },
        },
      },
    })
  })

  it('rejects invalid report date ranges', async () => {
    await expect(getProfitAndLoss(new Date('2026-12-31'), new Date('2026-01-01')))
      .rejects.toThrow('Invalid financial report date range')
  })

  it('calculates debit and credit balances from posted entries through the report date', async () => {
    vi.mocked(prisma.account.findMany).mockResolvedValue([
      {
        accountNumber: '1000',
        accountName: 'Cash',
        entries: [{ debit: new Decimal('100.25'), credit: new Decimal('0') }],
      },
      {
        accountNumber: '4000',
        accountName: 'Sales',
        entries: [{ debit: new Decimal('0'), credit: new Decimal('100.25') }],
      },
      {
        accountNumber: '5000',
        accountName: 'No activity',
        entries: [],
      },
    ] as never)
    const asOfDate = new Date('2026-04-30T23:59:59.999Z')

    const report = await getTrialBalance(asOfDate)

    expect(report).toEqual({
      lines: [
        { accountNumber: '1000', accountName: 'Cash', debit: 100.25, credit: 0 },
        { accountNumber: '4000', accountName: 'Sales', debit: 0, credit: 100.25 },
      ],
      totalDebit: 100.25,
      totalCredit: 100.25,
    })
    expect(vi.mocked(prisma.account.findMany).mock.calls[0][0]).toMatchObject({
      include: {
        entries: {
          where: {
            transaction: {
              transactionDate: { lte: asOfDate },
              status: 'POSTED',
              deletedAt: null,
            },
          },
        },
      },
    })
  })
})
