import type { Prisma } from '@prisma/client'
import { Decimal } from '@prisma/client/runtime/library'
import { seedDefaultAccounts } from './finance-seed'
import { currencyFractionDigits, normalizeCurrencyCode, resolveExchangeRate, roundCurrencyAmount } from './currency'

/**
 * Double-entry accounting utility for MinaERP
 */

interface LedgerEntry {
  accountNumber: string
  debit?: number | Decimal
  credit?: number | Decimal
  baseDebit?: number | Decimal
  baseCredit?: number | Decimal
  description?: string
}

interface PostToLedgerInput {
  organizationId: string
  transactionDate: Date
  description: string
  referenceNumber?: string
  userId: string
  currencyCode?: string
  exchangeRate?: number | Decimal
  entries: LedgerEntry[]
}

/**
 * Creates a balanced transaction in the General Ledger
 */
export async function postToLedger(tx: Prisma.TransactionClient, input: PostToLedgerInput) {
  const { organizationId, transactionDate, description, referenceNumber, userId, entries } = input
  if (entries.length === 0) throw new Error('A ledger transaction must contain entries')

  let totalDebit = new Decimal(0)
  let totalCredit = new Decimal(0)

  for (const entry of entries) {
    const debit = new Decimal(entry.debit?.toString() || 0)
    const credit = new Decimal(entry.credit?.toString() || 0)
    if (debit.lessThan(0) || credit.lessThan(0) || (debit.greaterThan(0) && credit.greaterThan(0))) {
      throw new Error('Each ledger entry must contain a non-negative debit or credit, not both')
    }
    totalDebit = totalDebit.add(debit)
    totalCredit = totalCredit.add(credit)
  }

  if (!totalDebit.equals(totalCredit)) {
    throw new Error(`Transaction is not balanced. Debits: ${totalDebit}, Credits: ${totalCredit}`)
  }

  // Enforce accounting period lock if a closed period covers the transaction date
  const accountingPeriodDelegate = (tx as unknown as {
    accountingPeriod?: {
      findFirst: (args: {
        where: {
          organizationId: string
          status: string
          startDate: { lte: Date }
          endDate: { gte: Date }
        }
        select: { name: true }
      }) => Promise<{ name: string } | null>
    }
  }).accountingPeriod

  if (accountingPeriodDelegate?.findFirst) {
    const closedPeriod = await accountingPeriodDelegate.findFirst({
      where: {
        organizationId,
        status: 'CLOSED',
        startDate: { lte: transactionDate },
        endDate: { gte: transactionDate },
      },
      select: { name: true },
    })
    if (closedPeriod) {
      throw new Error(`Accounting period "${closedPeriod.name}" is closed for posting`)
    }
  }

  const organization = await tx.organization.findUnique({
    where: { id: organizationId },
    select: { currency: true },
  })
  if (!organization) throw new Error('Organization not found')
  const baseCurrency = normalizeCurrencyCode(organization.currency)
  const currencyCode = normalizeCurrencyCode(input.currencyCode || baseCurrency)
  const exchangeRate = resolveExchangeRate(currencyCode, baseCurrency, input.exchangeRate)
  const baseDigits = currencyFractionDigits(baseCurrency)

  const baseEntries = entries.map((entry) => {
    const debit = new Decimal(entry.debit?.toString() || 0)
    const credit = new Decimal(entry.credit?.toString() || 0)
    const baseDebit = entry.baseDebit === undefined
      ? roundCurrencyAmount(debit.mul(exchangeRate), baseCurrency)
      : new Decimal(entry.baseDebit.toString())
    const baseCredit = entry.baseCredit === undefined
      ? roundCurrencyAmount(credit.mul(exchangeRate), baseCurrency)
      : new Decimal(entry.baseCredit.toString())

    if (
      !baseDebit.isFinite()
      || !baseCredit.isFinite()
      || baseDebit.lessThan(0)
      || baseCredit.lessThan(0)
      || (baseDebit.greaterThan(0) && baseCredit.greaterThan(0))
    ) {
      throw new Error('Base-currency entry amounts must be valid non-negative debit or credit values')
    }

    return { entry, debit, credit, baseDebit, baseCredit }
  })

  const baseTotalDebit = baseEntries.reduce((total, entry) => total.add(entry.baseDebit), new Decimal(0))
  const baseTotalCredit = baseEntries.reduce((total, entry) => total.add(entry.baseCredit), new Decimal(0))
  if (!baseTotalDebit.equals(baseTotalCredit)) {
    throw new Error(
      `Base-currency transaction is not balanced. Debits: ${baseTotalDebit}, Credits: ${baseTotalCredit}`
    )
  }

  // Find account IDs for the provided account numbers (auto-seed if missing)
  const accountNumbers = entries.map(e => e.accountNumber)
  let accounts = await tx.account.findMany({
    where: {
      organizationId,
      accountNumber: { in: accountNumbers },
      deletedAt: null,
    },
    select: { id: true, accountNumber: true }
  })

  if (accounts.length !== new Set(accountNumbers).size) {
    // Attempt auto-seeding missing standard accounts
    await seedDefaultAccounts(tx, organizationId, userId)
    accounts = await tx.account.findMany({
      where: {
        organizationId,
        accountNumber: { in: accountNumbers },
        deletedAt: null,
      },
      select: { id: true, accountNumber: true }
    })
    
    if (accounts.length !== new Set(accountNumbers).size) {
      const foundNumbers = accounts.map(a => a.accountNumber)
      const missing = accountNumbers.filter(n => !foundNumbers.includes(n))
      throw new Error(`Missing custom accounts in Chart of Accounts: ${missing.join(', ')}. Please create them first.`)
    }
  }

  const accountMap = accounts.reduce((acc: Record<string, string>, curr: { accountNumber: string; id: string }) => {
    acc[curr.accountNumber] = curr.id
    return acc
  }, {})

  const transaction = await tx.transaction.create({
    data: {
      organizationId,
      transactionDate,
      description,
      referenceNumber,
      currencyCode,
      exchangeRate,
      currencyAmount: totalDebit,
      totalAmount: baseTotalDebit.toDecimalPlaces(baseDigits, Decimal.ROUND_HALF_UP),
      status: 'POSTED',
      createdBy: userId,
      entries: {
        create: baseEntries.map(({ entry, debit, credit, baseDebit, baseCredit }) => ({
          accountId: accountMap[entry.accountNumber],
          debit: baseDebit,
          credit: baseCredit,
          currencyDebit: debit,
          currencyCredit: credit,
          description: entry.description || description,
        }))
      }
    }
  })

  for (const { entry, baseDebit, baseCredit } of baseEntries) {
    const amount = baseDebit.sub(baseCredit)
    await tx.account.update({
      where: { 
        organizationId_accountNumber: {
          organizationId,
          accountNumber: entry.accountNumber
        }
      },
      data: {
        balance: { increment: amount }
      }
    })
  }

  return transaction
}
