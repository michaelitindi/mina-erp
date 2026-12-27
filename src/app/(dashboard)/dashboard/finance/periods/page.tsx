export const dynamic = 'force-dynamic'

import { getAccountingPeriods } from '@/app/actions/accounting-periods'
import { PeriodsManager } from '@/components/finance/periods-manager'

export default async function AccountingPeriodsPage() {
  const periods = await getAccountingPeriods()

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Accounting Periods</h1>
        <p className="text-zinc-500">
          Lock closed fiscal periods to prevent backdated General Ledger postings.
        </p>
      </div>

      <PeriodsManager periods={periods} />
    </div>
  )
}
