'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  createRecurringInvoice,
  updateRecurringInvoiceStatus,
} from '@/app/actions/recurring-invoices'
import { RefreshCw, Plus, Pause, Play, XCircle } from 'lucide-react'

interface CustomerOption {
  id: string
  companyName: string
}

interface RecurringSchedule {
  id: string
  title: string
  frequency: string
  status: string
  dueDays: number
  nextRunDate: Date | string
  lastRunDate: Date | string | null
  customer: { companyName: string; email: string }
}

export function RecurringInvoicesManager({
  schedules,
  customers,
}: {
  schedules: RecurringSchedule[]
  customers: CustomerOption[]
}) {
  const router = useRouter()
  const [title, setTitle] = useState('')
  const [customerId, setCustomerId] = useState('')
  const [frequency, setFrequency] = useState<'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'ANNUAL'>('MONTHLY')
  const [nextRunDate, setNextRunDate] = useState(() => new Date().toISOString().split('T')[0])
  const [description, setDescription] = useState('')
  const [unitPrice, setUnitPrice] = useState('')
  const [isCreating, setIsCreating] = useState(false)
  const [processingId, setProcessingId] = useState<string | null>(null)
  const [error, setError] = useState('')

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setIsCreating(true)
    try {
      await createRecurringInvoice({
        customerId,
        title,
        frequency,
        nextRunDate: new Date(nextRunDate),
        dueDays: 30,
        lineItems: [
          {
            description: description || title,
            quantity: 1,
            unitPrice: Number(unitPrice),
            taxRate: 0,
          },
        ],
      })
      setTitle('')
      setCustomerId('')
      setDescription('')
      setUnitPrice('')
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create recurring schedule')
    } finally {
      setIsCreating(false)
    }
  }

  async function handleStatus(id: string, status: 'ACTIVE' | 'PAUSED' | 'CANCELLED') {
    setError('')
    setProcessingId(id)
    try {
      await updateRecurringInvoiceStatus(id, status)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update schedule')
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
          <RefreshCw className="h-4 w-4 text-blue-400" />
          New Recurring Invoice Schedule
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <input
            type="text"
            required
            placeholder="Schedule title (e.g. Monthly Retainer)"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-blue-500 focus:outline-none"
          />
          <select
            required
            value={customerId}
            onChange={(e) => setCustomerId(e.target.value)}
            className="rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
          >
            <option value="">Select customer...</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.companyName}
              </option>
            ))}
          </select>
          <select
            value={frequency}
            onChange={(e) =>
              setFrequency(e.target.value as 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'ANNUAL')
            }
            className="rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
          >
            <option value="WEEKLY">Weekly</option>
            <option value="MONTHLY">Monthly</option>
            <option value="QUARTERLY">Quarterly</option>
            <option value="ANNUAL">Annual</option>
          </select>
        </div>
        <div className="grid gap-3 md:grid-cols-4">
          <input
            type="text"
            placeholder="Line item description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="md:col-span-2 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-blue-500 focus:outline-none"
          />
          <input
            type="number"
            required
            min="0.01"
            step="0.01"
            placeholder="Amount"
            value={unitPrice}
            onChange={(e) => setUnitPrice(e.target.value)}
            className="rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-blue-500 focus:outline-none"
          />
          <input
            type="date"
            required
            value={nextRunDate}
            onChange={(e) => setNextRunDate(e.target.value)}
            className="rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
          />
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isCreating || customers.length === 0}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            {isCreating ? 'Creating...' : 'Create Schedule'}
          </button>
        </div>
      </form>

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 overflow-hidden">
        <table className="w-full">
          <thead>
            <tr className="border-b border-zinc-800 bg-zinc-900 text-left text-xs font-medium uppercase text-zinc-500">
              <th className="px-6 py-3">Schedule</th>
              <th className="px-6 py-3">Customer</th>
              <th className="px-6 py-3">Frequency</th>
              <th className="px-6 py-3">Next Run</th>
              <th className="px-6 py-3">Status</th>
              <th className="px-6 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800">
            {schedules.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-6 py-10 text-center text-sm text-zinc-500">
                  No recurring invoice schedules yet.
                </td>
              </tr>
            ) : (
              schedules.map((schedule) => (
                <tr key={schedule.id} className="hover:bg-zinc-800/30 transition-colors">
                  <td className="px-6 py-4 text-sm font-medium text-white">{schedule.title}</td>
                  <td className="px-6 py-4 text-sm text-zinc-300">{schedule.customer.companyName}</td>
                  <td className="px-6 py-4 font-mono text-xs text-zinc-400">{schedule.frequency}</td>
                  <td className="px-6 py-4 text-sm text-zinc-400">
                    {new Date(schedule.nextRunDate).toLocaleDateString()}
                  </td>
                  <td className="px-6 py-4">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        schedule.status === 'ACTIVE'
                          ? 'bg-green-500/10 text-green-400'
                          : schedule.status === 'PAUSED'
                            ? 'bg-amber-500/10 text-amber-400'
                            : 'bg-zinc-700/50 text-zinc-400'
                      }`}
                    >
                      {schedule.status}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-right">
                    <div className="flex justify-end gap-1.5">
                      {schedule.status === 'ACTIVE' && (
                        <button
                          type="button"
                          onClick={() => handleStatus(schedule.id, 'PAUSED')}
                          disabled={processingId === schedule.id}
                          className="inline-flex items-center gap-1 rounded-lg bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-400 hover:bg-amber-500/20 disabled:opacity-40"
                        >
                          <Pause className="h-3.5 w-3.5" /> Pause
                        </button>
                      )}
                      {schedule.status === 'PAUSED' && (
                        <button
                          type="button"
                          onClick={() => handleStatus(schedule.id, 'ACTIVE')}
                          disabled={processingId === schedule.id}
                          className="inline-flex items-center gap-1 rounded-lg bg-green-500/10 px-2.5 py-1 text-xs font-medium text-green-400 hover:bg-green-500/20 disabled:opacity-40"
                        >
                          <Play className="h-3.5 w-3.5" /> Resume
                        </button>
                      )}
                      {schedule.status !== 'CANCELLED' && (
                        <button
                          type="button"
                          onClick={() => handleStatus(schedule.id, 'CANCELLED')}
                          disabled={processingId === schedule.id}
                          className="inline-flex items-center gap-1 rounded-lg bg-red-500/10 px-2.5 py-1 text-xs font-medium text-red-400 hover:bg-red-500/20 disabled:opacity-40"
                        >
                          <XCircle className="h-3.5 w-3.5" /> Cancel
                        </button>
                      )}
                    </div>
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
