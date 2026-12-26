import { describe, expect, it, vi } from 'vitest'
import { Decimal } from '@prisma/client/runtime/library'
import type { Prisma } from '@prisma/client'
import { postToLedger } from '@/lib/finance'
import {
  currencyFractionDigits,
  normalizeCurrencyCode,
  resolveExchangeRate,
  roundCurrencyAmount,
} from '@/lib/currency'

vi.mock('@/lib/finance-seed', () => ({
  seedDefaultAccounts: vi.fn(),
}))

function createTransactionClient(baseCurrency = 'USD') {
  const tx = {
    organization: {
      findUnique: vi.fn().mockResolvedValue({ currency: baseCurrency }),
    },
    account: {
      findMany: vi.fn().mockResolvedValue([
        { id: 'receivable', accountNumber: '1100' },
        { id: 'revenue', accountNumber: '4000' },
      ]),
      update: vi.fn().mockResolvedValue(undefined),
    },
    transaction: {
      create: vi.fn(({ data }) => Promise.resolve(data)),
    },
  }
  return tx as unknown as Prisma.TransactionClient & typeof tx
}

describe('currency utilities', () => {
  it('normalizes and validates ISO currency codes', () => {
    expect(normalizeCurrencyCode('kes')).toBe('KES')
    expect(() => normalizeCurrencyCode('US')).toThrow('three-letter ISO 4217')
    expect(() => normalizeCurrencyCode('ZZZ')).toThrow('Unsupported currency')
  })

  it('uses the currency-specific minor-unit precision', () => {
    expect(currencyFractionDigits('JPY')).toBe(0)
    expect(currencyFractionDigits('KWD')).toBe(3)
    expect(roundCurrencyAmount(new Decimal('12.3456'), 'KWD').toString()).toBe('12.346')
  })

  it('requires an exchange rate only when currencies differ', () => {
    expect(resolveExchangeRate('USD', 'USD').toString()).toBe('1')
    expect(() => resolveExchangeRate('EUR', 'USD')).toThrow('exchange rate is required')
    expect(() => resolveExchangeRate('USD', 'USD', 2)).toThrow('must be 1')
  })
})

describe('multi-currency ledger posting', () => {
  it('records source currency values and posts converted base-currency balances', async () => {
    const tx = createTransactionClient()

    await postToLedger(tx, {
      organizationId: 'org-1',
      transactionDate: new Date('2026-01-01'),
      description: 'Foreign currency invoice',
      userId: 'user-1',
      currencyCode: 'EUR',
      exchangeRate: 1.25,
      entries: [
        { accountNumber: '1100', debit: 100 },
        { accountNumber: '4000', credit: 100 },
      ],
    })

    const transaction = vi.mocked(tx.transaction.create).mock.calls[0][0]
    expect(transaction.data.currencyCode).toBe('EUR')
    expect(transaction.data.exchangeRate.toString()).toBe('1.25')
    expect(transaction.data.currencyAmount.toString()).toBe('100')
    expect(transaction.data.totalAmount.toString()).toBe('125')
    expect(transaction.data.entries.create).toEqual([
      expect.objectContaining({ debit: new Decimal(125), currencyDebit: new Decimal(100) }),
      expect.objectContaining({ credit: new Decimal(125), currencyCredit: new Decimal(100) }),
    ])
    expect(tx.account.update).toHaveBeenCalledWith(expect.objectContaining({
      data: { balance: { increment: new Decimal(125) } },
    }))
  })

  it('rejects foreign-currency postings without a supplied exchange rate', async () => {
    const tx = createTransactionClient()

    await expect(postToLedger(tx, {
      organizationId: 'org-1',
      transactionDate: new Date('2026-01-01'),
      description: 'Missing rate',
      userId: 'user-1',
      currencyCode: 'EUR',
      entries: [
        { accountNumber: '1100', debit: 100 },
        { accountNumber: '4000', credit: 100 },
      ],
    })).rejects.toThrow('exchange rate is required')

    expect(tx.transaction.create).not.toHaveBeenCalled()
  })
})
