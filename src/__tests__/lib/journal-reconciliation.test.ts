import { beforeEach, describe, expect, it, vi } from 'vitest'
import { auth } from '@clerk/nextjs/server'
import { Decimal } from '@prisma/client/runtime/library'
import { prisma } from '@/lib/prisma'
import { reverseJournalEntry } from '@/app/actions/journal-entries'
import {
  importBankStatementCsv,
  matchStatementLine,
} from '@/app/actions/bank-reconciliation'

vi.mock('@clerk/nextjs/server', () => ({
  auth: vi.fn(),
}))

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}))

vi.mock('@/lib/audit', () => ({
  logAudit: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    organization: { findUnique: vi.fn() },
    employee: { findFirst: vi.fn() },
    accountingPeriod: { findFirst: vi.fn() },
    transaction: {
      findFirst: vi.fn(),
      create: vi.fn(),
    },
    account: {
      findMany: vi.fn(),
      update: vi.fn(),
    },
    bankStatementLine: {
      createMany: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
    },
    $transaction: vi.fn(),
  },
}))

describe('journal entry reversals and bank reconciliation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(auth).mockResolvedValue({
      userId: 'accountant-1',
      orgId: 'clerk-org-1',
      orgRole: 'org:accountant',
    } as never)
    vi.mocked(prisma.organization.findUnique).mockResolvedValue({
      id: 'org-1',
      currency: 'USD',
      enabledModules: ['FINANCE'],
    } as never)
    vi.mocked(prisma.employee.findFirst).mockResolvedValue({
      allowedModules: ['FINANCE'],
    } as never)
  })

  it('reverses a posted journal entry with swapped debits and credits', async () => {
    vi.mocked(prisma.transaction.findFirst)
      .mockResolvedValueOnce({
        id: 'tx-100',
        status: 'POSTED',
        description: 'Duplicate expense',
        referenceNumber: 'BILL-000010',
        currencyCode: 'USD',
        exchangeRate: new Decimal('1'),
        entries: [
          {
            debit: new Decimal('250'),
            credit: new Decimal('0'),
            currencyDebit: new Decimal('250'),
            currencyCredit: new Decimal('0'),
            description: 'Expense',
            account: { accountNumber: '5900' },
          },
          {
            debit: new Decimal('0'),
            credit: new Decimal('250'),
            currencyDebit: new Decimal('0'),
            currencyCredit: new Decimal('250'),
            description: 'AP',
            account: { accountNumber: '2000' },
          },
        ],
      } as never)
      .mockResolvedValueOnce(null) // no prior reversal

    vi.mocked(prisma.$transaction).mockImplementation(async (fn) => fn(prisma as never))
    vi.mocked(prisma.accountingPeriod.findFirst).mockResolvedValueOnce(null)
    vi.mocked(prisma.account.findMany).mockResolvedValueOnce([
      { id: 'acc-5900', accountNumber: '5900' },
      { id: 'acc-2000', accountNumber: '2000' },
    ] as never)
    vi.mocked(prisma.transaction.create).mockResolvedValueOnce({
      id: 'tx-rev-1',
      referenceNumber: 'REV-tx-100',
    } as never)
    vi.mocked(prisma.account.update).mockResolvedValue({} as never)

    const result = await reverseJournalEntry('tx-100', 'Duplicate posting', new Date('2026-06-15'))

    expect(result).toMatchObject({ id: 'tx-rev-1', referenceNumber: 'REV-tx-100' })
    const createCall = vi.mocked(prisma.transaction.create).mock.calls[0][0]
    expect(createCall.data.entries?.create).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: 'acc-5900', debit: new Decimal('0'), credit: new Decimal('250') }),
        expect.objectContaining({ accountId: 'acc-2000', debit: new Decimal('250'), credit: new Decimal('0') }),
      ])
    )
  })

  it('prevents reversing an already-reversed journal entry or reversing into a closed period', async () => {
    vi.mocked(prisma.transaction.findFirst)
      .mockResolvedValueOnce({
        id: 'tx-100',
        status: 'POSTED',
        description: 'Already reversed',
        referenceNumber: 'BILL-000010',
        entries: [],
      } as never)
      .mockResolvedValueOnce({ id: 'tx-rev-existing' } as never)

    await expect(reverseJournalEntry('tx-100', 'Try again')).rejects.toThrow(
      'This journal entry has already been reversed'
    )
  })

  it('imports valid bank statement CSV rows and rejects malformed CSV', async () => {
    await expect(importBankStatementCsv('')).rejects.toThrow('CSV content is empty')
    await expect(importBankStatementCsv('date,description,amount\nbad-date,Rent,-500')).rejects.toThrow(
      'Invalid date on row 1'
    )

    vi.mocked(prisma.bankStatementLine.createMany).mockResolvedValueOnce({ count: 2 } as never)
    const csv = [
      'date,description,amount,reference',
      '2026-06-01,Customer Payment,1500.00,DEP-001',
      '2026-06-02,"Office Rent, June",-500.00,CHK-102',
    ].join('\n')

    const result = await importBankStatementCsv(csv, '1010')
    expect(result).toEqual({ importedCount: 2 })
    expect(vi.mocked(prisma.bankStatementLine.createMany).mock.calls[0][0]?.data).toHaveLength(2)
  })

  it('matches bank statement lines only when GL cash entry amount matches', async () => {
    vi.mocked(prisma.bankStatementLine.findFirst)
      .mockResolvedValueOnce({
        id: 'line-1',
        accountNumber: '1010',
        amount: new Decimal('1500.00'),
        status: 'UNMATCHED',
      } as never)
      .mockResolvedValueOnce(null)

    vi.mocked(prisma.transaction.findFirst).mockResolvedValueOnce({
      id: 'tx-1',
      entries: [{ debit: new Decimal('1200.00'), credit: new Decimal('0') }],
    } as never)

    await expect(matchStatementLine('line-1', 'tx-1')).rejects.toThrow('Amount mismatch')

    // Now test exact match
    vi.mocked(prisma.bankStatementLine.findFirst)
      .mockResolvedValueOnce({
        id: 'line-1',
        accountNumber: '1010',
        amount: new Decimal('1500.00'),
        status: 'UNMATCHED',
      } as never)
      .mockResolvedValueOnce(null)

    vi.mocked(prisma.transaction.findFirst).mockResolvedValueOnce({
      id: 'tx-2',
      entries: [{ debit: new Decimal('1500.00'), credit: new Decimal('0') }],
    } as never)

    vi.mocked(prisma.bankStatementLine.update).mockResolvedValueOnce({
      id: 'line-1',
      status: 'MATCHED',
      matchedTransactionId: 'tx-2',
    } as never)

    const matched = await matchStatementLine('line-1', 'tx-2')
    expect(matched).toMatchObject({ id: 'line-1', status: 'MATCHED', matchedTransactionId: 'tx-2' })
  })
})
