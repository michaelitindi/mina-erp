export const dynamic = 'force-dynamic'

import { auth } from '@clerk/nextjs/server'
import { prisma } from '@/lib/prisma'
import { getBankReconciliationData } from '@/app/actions/bank-reconciliation'
import { BankReconciliationClient } from '@/components/finance/bank-reconciliation-client'
import { formatCurrency } from '@/lib/utils'

export default async function BankReconciliationPage() {
  const { orgId } = await auth()
  const org = orgId
    ? await prisma.organization.findUnique({
        where: { clerkOrgId: orgId },
        select: { currency: true },
      })
    : null
  const currency = org?.currency || 'USD'

  const data = await getBankReconciliationData('1010')

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Bank Reconciliation</h1>
        <p className="text-zinc-500">
          Import bank statement CSV lines and match them against posted General Ledger entries.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
          <p className="text-xs uppercase text-zinc-500">Statement Balance</p>
          <p className="mt-1 font-mono text-2xl font-bold text-white">
            {formatCurrency(data.summary.statementBalance, currency)}
          </p>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
          <p className="text-xs uppercase text-zinc-500">Matched Lines</p>
          <p className="mt-1 font-mono text-2xl font-bold text-green-400">
            {data.summary.matchedCount}
          </p>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
          <p className="text-xs uppercase text-zinc-500">Unmatched Lines</p>
          <p className="mt-1 font-mono text-2xl font-bold text-amber-400">
            {data.summary.unmatchedCount}
          </p>
        </div>
      </div>

      <BankReconciliationClient
        accountNumber={data.accountNumber}
        lines={data.lines}
        openGlTransactions={data.openGlTransactions}
        currency={currency}
      />
    </div>
  )
}
