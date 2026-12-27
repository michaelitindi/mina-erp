import { beforeEach, describe, expect, it, vi } from 'vitest'
import { auth } from '@clerk/nextjs/server'
import { prisma } from '@/lib/prisma'
import {
  getAccountsPayableAging,
  getAccountsReceivableAging,
  getBalanceSheet,
  getCashFlowStatement,
  getProfitAndLoss,
  getTrialBalance,
} from '@/app/actions/reports'
import { Decimal } from '@prisma/client/runtime/library'

vi.mock('@clerk/nextjs/server', () => ({
  auth: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    organization: { findUnique: vi.fn() },
    account: { findMany: vi.fn() },
    transaction: { findMany: vi.fn() },
    invoice: { findMany: vi.fn() },
    bill: { findMany: vi.fn() },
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

  it('buckets AR aging in base currency with partial payments and foreign exchange rates', async () => {
    const asOfDate = new Date('2026-06-30T00:00:00.000Z')
    vi.mocked(prisma.invoice.findMany).mockResolvedValue([
      {
        dueDate: new Date('2026-07-10T00:00:00.000Z'), // current
        totalAmount: new Decimal('100'),
        paidAmount: new Decimal('20'),
        exchangeRate: new Decimal('1.5'), // unpaid 80 * 1.5 = 120
        customer: { id: 'cust-1', companyName: 'Acme Corp' },
      },
      {
        dueDate: new Date('2026-06-15T00:00:00.000Z'), // 15 days past due (1-30)
        totalAmount: new Decimal('50'),
        paidAmount: new Decimal('0'),
        exchangeRate: null, // defaults to 1 => 50
        customer: { id: 'cust-1', companyName: 'Acme Corp' },
      },
      {
        dueDate: new Date('2026-03-01T00:00:00.000Z'), // >90 days past due
        totalAmount: new Decimal('200'),
        paidAmount: new Decimal('0'),
        exchangeRate: new Decimal('1'),
        customer: { id: 'cust-2', companyName: 'Beta Ltd' },
      },
    ] as never)

    const aging = await getAccountsReceivableAging(asOfDate)

    expect(aging).toEqual({
      asOfDate: asOfDate.toISOString(),
      entities: [
        {
          entityId: 'cust-2',
          entityName: 'Beta Ltd',
          documentCount: 1,
          current: 0,
          days1To30: 0,
          days31To60: 0,
          days61To90: 0,
          days90Plus: 200,
          total: 200,
        },
        {
          entityId: 'cust-1',
          entityName: 'Acme Corp',
          documentCount: 2,
          current: 120,
          days1To30: 50,
          days31To60: 0,
          days61To90: 0,
          days90Plus: 0,
          total: 170,
        },
      ],
      totals: {
        current: 120,
        days1To30: 50,
        days31To60: 0,
        days61To90: 0,
        days90Plus: 200,
        total: 370,
      },
    })
  })

  it('buckets AP aging for approved and overdue bills only and rejects invalid dates', async () => {
    await expect(getAccountsPayableAging(new Date('invalid'))).rejects.toThrow('Invalid aging report date')

    const asOfDate = new Date('2026-06-30T00:00:00.000Z')
    vi.mocked(prisma.bill.findMany).mockResolvedValue([
      {
        dueDate: new Date('2026-05-15T00:00:00.000Z'), // 46 days past due (31-60)
        totalAmount: new Decimal('300'),
        paidAmount: new Decimal('100'),
        exchangeRate: new Decimal('1'),
        vendor: { id: 'vend-1', companyName: 'Supply Co' },
      },
      {
        dueDate: new Date('2026-04-20T00:00:00.000Z'), // 71 days past due (61-90)
        totalAmount: new Decimal('75'),
        paidAmount: new Decimal('0'),
        exchangeRate: new Decimal('2'), // 150
        vendor: { id: 'vend-1', companyName: 'Supply Co' },
      },
    ] as never)

    const aging = await getAccountsPayableAging(asOfDate)

    expect(aging?.totals).toEqual({
      current: 0,
      days1To30: 0,
      days31To60: 200,
      days61To90: 150,
      days90Plus: 0,
      total: 350,
    })
    expect(vi.mocked(prisma.bill.findMany).mock.calls[0][0]).toMatchObject({
      where: {
        organizationId: 'org-1',
        deletedAt: null,
        status: { in: ['APPROVED', 'OVERDUE'] },
        billDate: { lte: asOfDate },
      },
    })
  })

  it('computes cash flow statement across operating, investing, and financing activities', async () => {
    vi.mocked(prisma.account.findMany).mockResolvedValueOnce([
      {
        accountNumber: '1000',
        entries: [{ debit: new Decimal('500'), credit: new Decimal('0') }],
      },
    ] as never)

    vi.mocked(prisma.transaction.findMany).mockResolvedValueOnce([
      // Operating inflow: customer payment +300
      {
        entries: [
          { debit: new Decimal('300'), credit: new Decimal('0'), account: { accountNumber: '1000', accountType: 'ASSET' } },
          { debit: new Decimal('0'), credit: new Decimal('300'), account: { accountNumber: '1200', accountType: 'ASSET' } },
        ],
      },
      // Investing outflow: equipment purchase -120
      {
        entries: [
          { debit: new Decimal('120'), credit: new Decimal('0'), account: { accountNumber: '1500', accountType: 'ASSET' } },
          { debit: new Decimal('0'), credit: new Decimal('120'), account: { accountNumber: '1010', accountType: 'ASSET' } },
        ],
      },
      // Financing inflow: owner equity +200
      {
        entries: [
          { debit: new Decimal('200'), credit: new Decimal('0'), account: { accountNumber: '1010', accountType: 'ASSET' } },
          { debit: new Decimal('0'), credit: new Decimal('200'), account: { accountNumber: '3000', accountType: 'EQUITY' } },
        ],
      },
      // Internal cash transfer (should net to 0 and be ignored)
      {
        entries: [
          { debit: new Decimal('50'), credit: new Decimal('0'), account: { accountNumber: '1010', accountType: 'ASSET' } },
          { debit: new Decimal('0'), credit: new Decimal('50'), account: { accountNumber: '1000', accountType: 'ASSET' } },
        ],
      },
    ] as never)

    const cf = await getCashFlowStatement(new Date('2026-01-01'), new Date('2026-06-30'))

    expect(cf).toMatchObject({
      openingCash: 500,
      operating: 300,
      investing: -120,
      financing: 200,
      netChange: 380,
      closingCash: 880,
    })
  })
})
