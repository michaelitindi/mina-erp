import { auth } from '@clerk/nextjs/server'
import { redirect } from 'next/navigation'
import { 
  DollarSign, 
  TrendingUp, 
  TrendingDown,
  PieChart,
  BarChart3,
  FileText,
  Download,
} from 'lucide-react'
import {
  getProfitAndLoss,
  getBalanceSheet,
  getTrialBalance,
  getAccountsReceivableAging,
  getAccountsPayableAging,
  getCashFlowStatement,
} from '@/app/actions/reports'
import { checkPermission } from '@/lib/auth'
import Link from 'next/link'
import { prisma } from '@/lib/prisma'
import { formatCurrency } from '@/lib/utils'

export const dynamic = 'force-dynamic'

export default async function ReportsPage() {
  const { orgId } = await auth()
  if (!orgId) redirect('/')
  if (!(await checkPermission('reports:read'))) {
    return (
      <div className="p-6 text-center">
        <h1 className="text-xl font-semibold text-white">Reports access required</h1>
        <p className="mt-2 text-zinc-500">Ask your organization administrator for reports access.</p>
      </div>
    )
  }

  const org = orgId ? await prisma.organization.findUnique({
    where: { clerkOrgId: orgId },
    select: { currency: true }
  }) : null
  const currency = org?.currency || 'USD'

  // Fetch real GL data for the current year-to-date
  const now = new Date()
  const startOfYear = new Date(now.getFullYear(), 0, 1)
  
  const [pnl, balanceSheet, trialBalance, arAging, apAging, cashFlow] = await Promise.all([
    getProfitAndLoss(startOfYear, now),
    getBalanceSheet(now),
    getTrialBalance(now),
    getAccountsReceivableAging(now),
    getAccountsPayableAging(now),
    getCashFlowStatement(startOfYear, now),
  ])

  // Handle case where organization is not yet set up or ledger is empty
  if (!pnl || !balanceSheet || !trialBalance) {
    return (
      <div className="p-4 md:p-6 flex min-h-[400px] flex-col items-center justify-center space-y-4 text-center">
        <div className="p-4 rounded-full bg-blue-500/10 text-blue-400">
          <BarChart3 className="h-12 w-12" />
        </div>
        <h2 className="text-xl font-bold text-white">No Financial Data Available</h2>
        <p className="text-zinc-500 max-w-md mx-auto">
          Start recording invoices and payments to generate professional accounting reports. 
          Your General Ledger will automatically aggregate data as you operate.
        </p>
        <Link 
          href="/dashboard/finance/invoices" 
          className="mt-4 px-6 py-2 rounded-lg bg-blue-600 text-white font-bold hover:bg-blue-700 transition-all"
        >
          Create First Invoice
        </Link>
      </div>
    )
  }

  const profitMargin = pnl.totalRevenue > 0 ? ((pnl.netIncome / pnl.totalRevenue) * 100).toFixed(1) : '0'

  return (
    <div className="p-4 md:p-6 space-y-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white">Financial Center</h1>
          <p className="text-zinc-500">Professional accounting reports from General Ledger</p>
        </div>
        <div className="flex gap-3">
          <button className="inline-flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800 transition-all shadow-sm">
            <Download className="h-4 w-4" />Export GL
          </button>
        </div>
      </div>

      {/* High-Level Overview */}
      <div className="grid gap-4 md:grid-cols-4">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-green-500/10 p-3"><TrendingUp className="h-6 w-6 text-green-400" /></div>
            <div>
              <p className="text-sm text-zinc-500 font-medium">YTD Revenue</p>
              <p className="text-2xl font-bold text-green-400">{formatCurrency(pnl.totalRevenue, currency)}</p>
            </div>
          </div>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-red-500/10 p-3"><TrendingDown className="h-6 w-6 text-red-400" /></div>
            <div>
              <p className="text-sm text-zinc-500 font-medium">YTD Expenses</p>
              <p className="text-2xl font-bold text-red-400">{formatCurrency(pnl.totalExpenses, currency)}</p>
            </div>
          </div>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-blue-500/10 p-3"><DollarSign className="h-6 w-6 text-blue-400" /></div>
            <div>
              <p className="text-sm text-zinc-500 font-medium">Net Income</p>
              <p className={`text-2xl font-bold ${pnl.netIncome >= 0 ? 'text-blue-400' : 'text-red-400'}`}>{formatCurrency(pnl.netIncome, currency)}</p>
            </div>
          </div>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-purple-500/10 p-3"><PieChart className="h-6 w-6 text-purple-400" /></div>
            <div>
              <p className="text-sm text-zinc-500 font-medium">Profit Margin</p>
              <p className="text-2xl font-bold text-purple-400">{profitMargin}%</p>
            </div>
          </div>
        </div>
      </div>

      <div className="grid gap-8 lg:grid-cols-2">
        {/* Profit & Loss Statement */}
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/30 overflow-hidden shadow-xl">
          <div className="border-b border-zinc-800 bg-zinc-900/50 p-6 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-blue-500/10"><BarChart3 className="h-5 w-5 text-blue-400" /></div>
              <h2 className="text-lg font-bold text-white uppercase tracking-tight">Profit & Loss</h2>
            </div>
            <span className="text-xs font-black bg-zinc-800 text-zinc-400 px-2 py-1 rounded">YTD</span>
          </div>
          <div className="p-6 space-y-6">
            {/* Revenue Section */}
            <div>
              <h3 className="text-xs font-black text-zinc-500 uppercase tracking-widest mb-3">Operating Revenue</h3>
              <div className="space-y-2">
                {pnl.revenue.map(line => (
                  <div key={line.accountNumber} className="flex justify-between text-sm py-1 border-b border-zinc-800/50">
                    <span className="text-zinc-300">{line.accountName}</span>
                    <span className="text-white font-mono">{formatCurrency(line.balance, currency)}</span>
                  </div>
                ))}
                <div className="flex justify-between text-sm font-black pt-2 text-green-400">
                  <span>Total Revenue</span>
                  <span className="font-mono">{formatCurrency(pnl.totalRevenue, currency)}</span>
                </div>
              </div>
            </div>

            {/* Expenses Section */}
            <div>
              <h3 className="text-xs font-black text-zinc-500 uppercase tracking-widest mb-3">Operating Expenses</h3>
              <div className="space-y-2 max-h-[300px] overflow-y-auto pr-2">
                {pnl.expenses.map(line => (
                  <div key={line.accountNumber} className="flex justify-between text-sm py-1 border-b border-zinc-800/50">
                    <span className="text-zinc-400">{line.accountName}</span>
                    <span className="text-zinc-200 font-mono">{formatCurrency(line.balance, currency)}</span>
                  </div>
                ))}
              </div>
              <div className="flex justify-between text-sm font-black pt-4 text-red-400 border-t border-zinc-800 mt-2">
                <span>Total Expenses</span>
                <span className="font-mono">{formatCurrency(pnl.totalExpenses, currency)}</span>
              </div>
            </div>

            <div className="pt-6 border-t-2 border-zinc-800 flex justify-between items-center">
              <span className="text-lg font-black text-white">Net Income</span>
              <span className={`text-2xl font-black font-mono ${pnl.netIncome >= 0 ? 'text-blue-400' : 'text-red-400'}`}>
                {formatCurrency(pnl.netIncome, currency)}
              </span>
            </div>
          </div>
        </div>

        {/* Balance Sheet */}
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/30 overflow-hidden shadow-xl">
          <div className="border-b border-zinc-800 bg-zinc-900/50 p-6 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-purple-500/10"><FileText className="h-5 w-5 text-purple-400" /></div>
              <h2 className="text-lg font-bold text-white uppercase tracking-tight">Balance Sheet</h2>
            </div>
            <span className="text-xs font-black bg-zinc-800 text-zinc-400 px-2 py-1 rounded">As of Today</span>
          </div>
          <div className="p-6 space-y-6">
            {/* Assets */}
            <div>
              <h3 className="text-xs font-black text-zinc-500 uppercase tracking-widest mb-3">Assets</h3>
              <div className="space-y-2">
                {balanceSheet.assets.map(line => (
                  <div key={line.accountNumber} className="flex justify-between text-sm py-1 border-b border-zinc-800/50">
                    <span className="text-zinc-300">{line.accountName}</span>
                    <span className="text-white font-mono">{formatCurrency(line.balance, currency)}</span>
                  </div>
                ))}
                <div className="flex justify-between text-sm font-black pt-2 text-blue-400">
                  <span>Total Assets</span>
                  <span className="font-mono">{formatCurrency(balanceSheet.totalAssets, currency)}</span>
                </div>
              </div>
            </div>

            {/* Liabilities & Equity */}
            <div>
              <h3 className="text-xs font-black text-zinc-500 uppercase tracking-widest mb-3">Liabilities & Equity</h3>
              <div className="space-y-2">
                {balanceSheet.liabilities.map(line => (
                  <div key={line.accountNumber} className="flex justify-between text-sm py-1 border-b border-zinc-800/50">
                    <span className="text-zinc-400">{line.accountName}</span>
                    <span className="text-zinc-200 font-mono">{formatCurrency(line.balance, currency)}</span>
                  </div>
                ))}
                {balanceSheet.equity.map(line => (
                  <div key={line.accountNumber} className="flex justify-between text-sm py-1 border-b border-zinc-800/50">
                    <span className="text-zinc-400">{line.accountName}</span>
                    <span className="text-zinc-200 font-mono">{formatCurrency(line.balance, currency)}</span>
                  </div>
                ))}
                <div className="flex justify-between text-sm font-black pt-2 text-purple-400 border-t border-zinc-800 mt-2">
                  <span>Total Liabilities & Equity</span>
                  <span className="font-mono">{formatCurrency(balanceSheet.totalLiabilities + balanceSheet.totalEquity, currency)}</span>
                </div>
              </div>
            </div>

            {/* Reconciliation Check */}
            <div className="pt-4 border-t border-zinc-800 flex justify-center">
              <div className={`text-[10px] font-black px-3 py-1 rounded-full flex items-center gap-2 ${
                Math.abs(balanceSheet.totalAssets - (balanceSheet.totalLiabilities + balanceSheet.totalEquity)) < 1
                ? 'bg-green-500/10 text-green-500'
                : 'bg-red-500/10 text-red-500'
              }`}>
                {Math.abs(balanceSheet.totalAssets - (balanceSheet.totalLiabilities + balanceSheet.totalEquity)) < 1 ? (
                  <>BOOKS BALANCED ✓</>
                ) : (
                  <>IMBALANCE DETECTED ⚠</>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Cash Flow Statement */}
      {cashFlow && (
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/30 overflow-hidden shadow-xl">
          <div className="border-b border-zinc-800 bg-zinc-900/50 p-6 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-emerald-500/10"><DollarSign className="h-5 w-5 text-emerald-400" /></div>
              <h2 className="text-lg font-bold text-white uppercase tracking-tight">Cash Flow Statement</h2>
            </div>
            <span className="text-xs font-black bg-zinc-800 text-zinc-400 px-2 py-1 rounded">YTD</span>
          </div>
          <div className="p-6 grid gap-4 md:grid-cols-6">
            <div>
              <p className="text-xs uppercase text-zinc-500">Opening Cash</p>
              <p className="mt-1 font-mono text-lg font-bold text-zinc-200">{formatCurrency(cashFlow.openingCash, currency)}</p>
            </div>
            <div>
              <p className="text-xs uppercase text-zinc-500">Operating</p>
              <p className={`mt-1 font-mono text-lg font-bold ${cashFlow.operating >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                {formatCurrency(cashFlow.operating, currency)}
              </p>
            </div>
            <div>
              <p className="text-xs uppercase text-zinc-500">Investing</p>
              <p className={`mt-1 font-mono text-lg font-bold ${cashFlow.investing >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                {formatCurrency(cashFlow.investing, currency)}
              </p>
            </div>
            <div>
              <p className="text-xs uppercase text-zinc-500">Financing</p>
              <p className={`mt-1 font-mono text-lg font-bold ${cashFlow.financing >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                {formatCurrency(cashFlow.financing, currency)}
              </p>
            </div>
            <div>
              <p className="text-xs uppercase text-zinc-500">Net Change</p>
              <p className={`mt-1 font-mono text-lg font-bold ${cashFlow.netChange >= 0 ? 'text-blue-400' : 'text-red-400'}`}>
                {formatCurrency(cashFlow.netChange, currency)}
              </p>
            </div>
            <div>
              <p className="text-xs uppercase text-zinc-500">Closing Cash</p>
              <p className="mt-1 font-mono text-lg font-bold text-white">{formatCurrency(cashFlow.closingCash, currency)}</p>
            </div>
          </div>
        </section>
      )}

      {/* Trial Balance */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/30 overflow-hidden shadow-xl">
        <div className="border-b border-zinc-800 bg-zinc-900/50 p-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-cyan-500/10"><FileText className="h-5 w-5 text-cyan-400" /></div>
            <h2 className="text-lg font-bold text-white uppercase tracking-tight">Trial Balance</h2>
          </div>
          <span className="text-xs font-black bg-zinc-800 text-zinc-400 px-2 py-1 rounded">
            As of {now.toLocaleDateString()}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-zinc-800 text-left text-xs uppercase text-zinc-500">
                <th className="px-6 py-3">Account</th>
                <th className="px-6 py-3 text-right">Debit</th>
                <th className="px-6 py-3 text-right">Credit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70">
              {trialBalance.lines.map(line => (
                <tr key={line.accountNumber}>
                  <td className="px-6 py-3 text-sm text-zinc-300">
                    <span className="mr-3 font-mono text-zinc-500">{line.accountNumber}</span>{line.accountName}
                  </td>
                  <td className="px-6 py-3 text-right font-mono text-sm text-white">
                    {line.debit ? formatCurrency(line.debit, currency) : '—'}
                  </td>
                  <td className="px-6 py-3 text-right font-mono text-sm text-white">
                    {line.credit ? formatCurrency(line.credit, currency) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-zinc-700 bg-zinc-900/50">
              <tr className="font-bold text-white">
                <td className="px-6 py-4">Totals</td>
                <td className="px-6 py-4 text-right font-mono">{formatCurrency(trialBalance.totalDebit, currency)}</td>
                <td className="px-6 py-4 text-right font-mono">{formatCurrency(trialBalance.totalCredit, currency)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {/* AR & AP Aging Reports */}
      {(arAging || apAging) && (
        <div className="grid gap-8 lg:grid-cols-2">
          {[
            { title: 'Accounts Receivable Aging', subtitle: 'Customer', accent: 'text-emerald-400', report: arAging },
            { title: 'Accounts Payable Aging', subtitle: 'Vendor', accent: 'text-amber-400', report: apAging },
          ].map(({ title, subtitle, accent, report }) => report && (
            <section key={title} className="rounded-2xl border border-zinc-800 bg-zinc-900/30 overflow-hidden shadow-xl">
              <div className="border-b border-zinc-800 bg-zinc-900/50 p-6 flex items-center justify-between">
                <h2 className="text-lg font-bold text-white uppercase tracking-tight">{title}</h2>
                <span className={`text-sm font-mono font-bold ${accent}`}>
                  {formatCurrency(report.totals.total, currency)}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-zinc-800 text-left uppercase text-zinc-500">
                      <th className="px-4 py-3">{subtitle}</th>
                      <th className="px-3 py-3 text-right">Current</th>
                      <th className="px-3 py-3 text-right">1-30d</th>
                      <th className="px-3 py-3 text-right">31-60d</th>
                      <th className="px-3 py-3 text-right">61-90d</th>
                      <th className="px-3 py-3 text-right">90+d</th>
                      <th className="px-4 py-3 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/70">
                    {report.entities.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-6 text-center text-zinc-500">No open balances</td>
                      </tr>
                    ) : report.entities.map(entity => (
                      <tr key={entity.entityId}>
                        <td className="px-4 py-3 text-zinc-200 font-medium">{entity.entityName}</td>
                        <td className="px-3 py-3 text-right font-mono text-zinc-300">{formatCurrency(entity.current, currency)}</td>
                        <td className="px-3 py-3 text-right font-mono text-zinc-300">{formatCurrency(entity.days1To30, currency)}</td>
                        <td className="px-3 py-3 text-right font-mono text-zinc-300">{formatCurrency(entity.days31To60, currency)}</td>
                        <td className="px-3 py-3 text-right font-mono text-zinc-300">{formatCurrency(entity.days61To90, currency)}</td>
                        <td className="px-3 py-3 text-right font-mono text-red-400">{formatCurrency(entity.days90Plus, currency)}</td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-white">{formatCurrency(entity.total, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t border-zinc-700 bg-zinc-900/50 font-bold text-white">
                    <tr>
                      <td className="px-4 py-3">Totals</td>
                      <td className="px-3 py-3 text-right font-mono">{formatCurrency(report.totals.current, currency)}</td>
                      <td className="px-3 py-3 text-right font-mono">{formatCurrency(report.totals.days1To30, currency)}</td>
                      <td className="px-3 py-3 text-right font-mono">{formatCurrency(report.totals.days31To60, currency)}</td>
                      <td className="px-3 py-3 text-right font-mono">{formatCurrency(report.totals.days61To90, currency)}</td>
                      <td className="px-3 py-3 text-right font-mono text-red-400">{formatCurrency(report.totals.days90Plus, currency)}</td>
                      <td className="px-4 py-3 text-right font-mono">{formatCurrency(report.totals.total, currency)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
