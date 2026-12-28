'use client'

import { ModuleNav } from '@/components/shared/module-nav'
import { FileText, Receipt, CreditCard, DollarSign, PiggyBank, Lock, BookOpen, Scale, RefreshCw } from 'lucide-react'

const financeNavItems = [
  { name: 'Chart of Accounts', href: '/dashboard/finance/accounts', icon: FileText },
  { name: 'Journal', href: '/dashboard/finance/journal', icon: BookOpen },
  { name: 'Invoices', href: '/dashboard/finance/invoices', icon: Receipt },
  { name: 'Recurring', href: '/dashboard/finance/recurring', icon: RefreshCw },
  { name: 'Bills', href: '/dashboard/finance/bills', icon: CreditCard },
  { name: 'Payments', href: '/dashboard/finance/payments', icon: DollarSign },
  { name: 'Reconciliation', href: '/dashboard/finance/reconciliation', icon: Scale },
  { name: 'Budgets', href: '/dashboard/finance/budgets', icon: PiggyBank },
  { name: 'Periods', href: '/dashboard/finance/periods', icon: Lock },
]

export function FinanceModuleNav() {
  return <ModuleNav moduleName="Finance" items={financeNavItems} />
}
