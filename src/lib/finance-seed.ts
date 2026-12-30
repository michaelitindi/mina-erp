import { Prisma, PrismaClient } from '@prisma/client'
import { Decimal } from '@prisma/client/runtime/library'

export interface DefaultAccount {
  accountNumber: string
  accountName: string
  accountType: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE'
  description: string
}

export const DEFAULT_CHART_OF_ACCOUNTS: DefaultAccount[] = [
  { accountNumber: '1000', accountName: 'Cash / Operating Account', accountType: 'ASSET', description: 'Primary liquid operating cash account' },
  { accountNumber: '1010', accountName: 'Checking Account', accountType: 'ASSET', description: 'Primary bank checking account for payments and deposits' },
  { accountNumber: '1100', accountName: 'Accounts Receivable', accountType: 'ASSET', description: 'Customer outstanding invoice balances' },
  { accountNumber: '1200', accountName: 'Inventory Asset', accountType: 'ASSET', description: 'Valuation of physical stock on hand' },
  { accountNumber: '1300', accountName: 'Inventory Asset (COGS)', accountType: 'ASSET', description: 'Inventory valuation account for cost of goods sold' },
  { accountNumber: '2000', accountName: 'Accounts Payable', accountType: 'LIABILITY', description: 'Vendor outstanding bill balances' },
  { accountNumber: '2100', accountName: 'Tax Payable (eTIMS/VAT)', accountType: 'LIABILITY', description: 'Accrued sales and value-added tax liability' },
  { accountNumber: '2200', accountName: 'Payroll Tax Payable', accountType: 'LIABILITY', description: 'Withheld employee payroll taxes' },
  { accountNumber: '3000', accountName: 'Retained Earnings', accountType: 'EQUITY', description: 'Accumulated business equity earnings' },
  { accountNumber: '4000', accountName: 'Sales Revenue', accountType: 'REVENUE', description: 'Income from sales of goods and services' },
  { accountNumber: '4300', accountName: 'Realized Foreign Exchange Gain', accountType: 'REVENUE', description: 'Realized gains from settling foreign-currency receivables and payables' },
  { accountNumber: '5000', accountName: 'Cost of Goods Sold', accountType: 'EXPENSE', description: 'Direct cost of inventory sold' },
  { accountNumber: '5100', accountName: 'Operating Expenses', accountType: 'EXPENSE', description: 'General operational overhead expenses' },
  { accountNumber: '5900', accountName: 'Purchases / Cost of Purchases', accountType: 'EXPENSE', description: 'Vendor bill purchases and direct expenses' },
  { accountNumber: '5901', accountName: 'Realized Foreign Exchange Loss', accountType: 'EXPENSE', description: 'Realized losses from settling foreign-currency receivables and payables' },
  { accountNumber: '6010', accountName: 'Wages & Salary Expense', accountType: 'EXPENSE', description: 'Employee wages and salary expense' },
]

/**
 * Seeds missing default Chart of Accounts for an organization inside a transaction or client.
 */
export async function seedDefaultAccounts(
  tx: Prisma.TransactionClient | PrismaClient,
  organizationId: string,
  userId: string
): Promise<void> {
  const existingAccounts = await tx.account.findMany({
    where: { organizationId, deletedAt: null },
    select: { accountNumber: true }
  })

  const existingNumbers = new Set(existingAccounts.map(a => a.accountNumber))
  const missingAccounts = DEFAULT_CHART_OF_ACCOUNTS.filter(a => !existingNumbers.has(a.accountNumber))

  if (missingAccounts.length === 0) return

  await tx.account.createMany({
    data: missingAccounts.map(a => ({
      organizationId,
      accountNumber: a.accountNumber,
      accountName: a.accountName,
      accountType: a.accountType,
      description: a.description,
      balance: new Decimal(0),
      createdBy: userId,
    }))
  })
}
