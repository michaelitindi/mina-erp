import { beforeEach, describe, expect, it, vi } from 'vitest'
import { auth } from '@clerk/nextjs/server'
import { Decimal } from '@prisma/client/runtime/library'
import { prisma } from '@/lib/prisma'
import { postToLedger } from '@/lib/finance'
import { calculateCogs, calculateWeightedAverageCost } from '@/lib/inventory-costing'
import { getBalanceSheet, getTrialBalance } from '@/app/actions/reports'
import { GET as healthGet } from '@/app/api/health/route'

vi.mock('@clerk/nextjs/server', () => ({
  auth: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    $queryRaw: vi.fn(),
    organization: { findUnique: vi.fn() },
    accountingPeriod: { findFirst: vi.fn() },
    account: { findMany: vi.fn(), update: vi.fn() },
    transaction: { create: vi.fn() },
  },
}))

describe('E2E ERP Business-Loop Smoke Suite', () => {
  const accounts = [
    { id: 'acc-1000', accountNumber: '1000', accountName: 'Cash', accountType: 'ASSET' },
    { id: 'acc-1200', accountNumber: '1200', accountName: 'Accounts Receivable', accountType: 'ASSET' },
    { id: 'acc-1300', accountNumber: '1300', accountName: 'Inventory Asset', accountType: 'ASSET' },
    { id: 'acc-2000', accountNumber: '2000', accountName: 'Accounts Payable', accountType: 'LIABILITY' },
    { id: 'acc-4000', accountNumber: '4000', accountName: 'Sales Revenue', accountType: 'REVENUE' },
    { id: 'acc-5000', accountNumber: '5000', accountName: 'Cost of Goods Sold', accountType: 'EXPENSE' },
  ]

  let ledgerEntries: Array<{
    accountId: string
    debit: Decimal
    credit: Decimal
    transactionDate: Date
  }>

  beforeEach(() => {
    vi.clearAllMocks()
    ledgerEntries = []

    vi.mocked(auth).mockResolvedValue({
      userId: 'admin-1',
      orgId: 'clerk-org-1',
      orgRole: 'org:admin',
    } as never)

    vi.mocked(prisma.organization.findUnique).mockResolvedValue({
      id: 'org-1',
      currency: 'USD',
    } as never)

    vi.mocked(prisma.accountingPeriod.findFirst).mockImplementation((async (args: any) => {
      const txDate: Date = args?.where?.startDate?.lte
      // Period 2025-12 is closed
      if (txDate && txDate <= new Date('2025-12-31T23:59:59.999Z')) {
        return { name: '2025-12' }
      }
      return null
    }) as never)

    vi.mocked(prisma.account.findMany).mockImplementation((async (args: any) => {
      if (args?.where?.accountNumber?.in) {
        const wanted: string[] = args.where.accountNumber.in
        return accounts.filter((a) => wanted.includes(a.accountNumber))
      }
      return accounts.map((a) => ({
        ...a,
        entries: ledgerEntries
          .filter((e) => e.accountId === a.id)
          .map((e) => ({ debit: e.debit, credit: e.credit })),
      }))
    }) as never)

    vi.mocked(prisma.transaction.create).mockImplementation((async (args: any) => {
      const txDate = args.data.transactionDate
      for (const entry of args.data.entries.create) {
        ledgerEntries.push({
          accountId: entry.accountId,
          debit: new Decimal(entry.debit),
          credit: new Decimal(entry.credit),
          transactionDate: txDate,
        })
      }
      return { id: `tx-${ledgerEntries.length}` }
    }) as never)

    vi.mocked(prisma.account.update).mockResolvedValue({} as never)
  })

  it('runs a full Procure-to-Pay + Order-to-Cash cycle and verifies balanced GL statements', async () => {
    // 1. Receive 10 units @ $20 (Inventory Asset DR 200, Accounts Payable CR 200)
    const avgCost = calculateWeightedAverageCost(0, 0, 10, 20)
    expect(avgCost.toNumber()).toBe(20)

    await postToLedger(prisma as never, {
      organizationId: 'org-1',
      transactionDate: new Date('2026-06-01'),
      description: 'Purchase Inventory PO-000001',
      referenceNumber: 'BILL-000001',
      userId: 'admin-1',
      entries: [
        { accountNumber: '1300', debit: 200 },
        { accountNumber: '2000', credit: 200 },
      ],
    })

    // 2. Sell 4 units @ $50 each => Revenue 200 (AR DR 200, Revenue CR 200)
    await postToLedger(prisma as never, {
      organizationId: 'org-1',
      transactionDate: new Date('2026-06-05'),
      description: 'Customer Invoice INV-000001',
      referenceNumber: 'INV-000001',
      userId: 'admin-1',
      entries: [
        { accountNumber: '1200', debit: 200 },
        { accountNumber: '4000', credit: 200 },
      ],
    })

    // 3. Deliver 4 units => COGS = 4 * $20 = $80 (COGS DR 80, Inventory CR 80)
    const cogs = calculateCogs(4, avgCost)
    expect(cogs.toNumber()).toBe(80)

    await postToLedger(prisma as never, {
      organizationId: 'org-1',
      transactionDate: new Date('2026-06-06'),
      description: 'COGS Delivery DEL-000001',
      referenceNumber: 'COGS-DEL-000001',
      userId: 'admin-1',
      entries: [
        { accountNumber: '5000', debit: cogs },
        { accountNumber: '1300', credit: cogs },
      ],
    })

    // 4. Customer pays $200 cash (Cash DR 200, AR CR 200)
    await postToLedger(prisma as never, {
      organizationId: 'org-1',
      transactionDate: new Date('2026-06-10'),
      description: 'Payment Receipt PAY-000001',
      referenceNumber: 'PAY-000001',
      userId: 'admin-1',
      entries: [
        { accountNumber: '1000', debit: 200 },
        { accountNumber: '1200', credit: 200 },
      ],
    })

    // 5. Verify closed period lock rejects backdated 2025 posting
    await expect(
      postToLedger(prisma as never, {
        organizationId: 'org-1',
        transactionDate: new Date('2025-12-15'),
        description: 'Backdated adjustment',
        userId: 'admin-1',
        entries: [
          { accountNumber: '1000', debit: 10 },
          { accountNumber: '4000', credit: 10 },
        ],
      })
    ).rejects.toThrow('Accounting period "2025-12" is closed for posting')

    // 6. Verify Balance Sheet balances (Assets == Liabilities + Equity) & Trial Balance balances
    const bs = await getBalanceSheet(new Date('2026-06-30'))
    const tb = await getTrialBalance(new Date('2026-06-30'))

    // Cash 200 + Inventory 120 = 320 Assets; AP 200 Liabilities; Current Earnings (200 - 80) = 120 Equity
    expect(bs?.totalAssets).toBe(320)
    expect(bs?.totalLiabilities).toBe(200)
    expect(bs?.totalEquity).toBe(120)
    expect(bs!.totalAssets).toBe(bs!.totalLiabilities + bs!.totalEquity)
    expect(tb?.totalDebit).toBe(tb?.totalCredit)
  })

  it('responds healthy from /api/health when DB query succeeds', async () => {
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ '?column?': 1 }] as never)
    const res = await healthGet()
    expect(res.status).toBe(200)
  })
})
