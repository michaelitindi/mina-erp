'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  closeAccountingPeriod,
  createAccountingPeriod,
  reopenAccountingPeriod,
} from '@/app/actions/accounting-periods'
import { Lock, Unlock, Plus, Calendar } from 'lucide-react'

interface AccountingPeriod {
  id: string
  name: string
  startDate: Date | string
  endDate: Date | string
  status: string
  closedAt: Date | string | null
}

export function PeriodsManager({ periods }: { periods: AccountingPeriod[] }) {
  const router = useRouter()
  const [name, setName] = useState('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [processingId, setProcessingId] = useState<string | null>(null)
  const [error, setError] = useState('')

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setIsSubmitting(true)
    try {
      await createAccountingPeriod({
        name,
        startDate: new Date(startDate),
        endDate: new Date(endDate),
      })
      setName('')
      setStartDate('')
      setEndDate('')
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create period')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleToggle(period: AccountingPeriod) {
    setError('')
    setProcessingId(period.id)
    try {
      if (period.status === 'OPEN') {
        await closeAccountingPeriod(period.id)
      } else {
        await reopenAccountingPeriod(period.id)
      }
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update period')
    } finally {
      setProcessingId(null)
    }
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-400">
          {error}
        </div>
      )}

      <form
        onSubmit={handleCreate}
        className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-4"
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Calendar className="h-4 w-4 text-blue-400" />
          New Accounting Period
        </div>
        <div className="grid gap-4 md:grid-cols-4">
          <input
            type="text"
            required
            placeholder="e.g. 2026-Q1 or 2026-01"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-blue-500 focus:outline-none"
          />
          <input
            type="date"
            required
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
          />
          <input
            type="date"
            required
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 transition-colors disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            {isSubmitting ? 'Creating...' : 'Create Period'}
          </button>
        </div>
      </form>

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 overflow-hidden">
        <table className="w-full">
          <thead>
            <tr className="border-b border-zinc-800 bg-zinc-900 text-left text-xs font-medium uppercase text-zinc-500">
              <th className="px-6 py-3">Period</th>
              <th className="px-6 py-3">Start Date</th>
              <th className="px-6 py-3">End Date</th>
              <th className="px-6 py-3">Status</th>
              <th className="px-6 py-3">Closed At</th>
              <th className="px-6 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800">
            {periods.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-6 py-10 text-center text-sm text-zinc-500">
                  No accounting periods defined yet. Create a period to lock historical General Ledger dates.
                </td>
              </tr>
            ) : (
              periods.map((period) => (
                <tr key={period.id} className="hover:bg-zinc-800/30 transition-colors">
                  <td className="px-6 py-4 text-sm font-medium text-white">{period.name}</td>
                  <td className="px-6 py-4 text-sm text-zinc-400">
                    {new Date(period.startDate).toLocaleDateString()}
                  </td>
                  <td className="px-6 py-4 text-sm text-zinc-400">
                    {new Date(period.endDate).toLocaleDateString()}
                  </td>
                  <td className="px-6 py-4">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        period.status === 'CLOSED'
                          ? 'bg-red-500/10 text-red-400'
                          : 'bg-green-500/10 text-green-400'
                      }`}
                    >
                      {period.status === 'CLOSED' ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                      {period.status}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-sm text-zinc-500">
                    {period.closedAt ? new Date(period.closedAt).toLocaleString() : '—'}
                  </td>
                  <td className="px-6 py-4 text-right">
                    <button
                      onClick={() => handleToggle(period)}
                      disabled={processingId === period.id}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                        period.status === 'OPEN'
                          ? 'bg-red-500/10 text-red-400 hover:bg-red-500/20'
                          : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700 hover:text-white'
                      }`}
                    >
                      {period.status === 'OPEN' ? (
                        <>
                          <Lock className="h-3.5 w-3.5" /> Close Period
                        </>
                      ) : (
                        <>
                          <Unlock className="h-3.5 w-3.5" /> Reopen
                        </>
                      )}
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
