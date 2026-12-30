'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  createWebhookEndpoint,
  deleteWebhookEndpoint,
  toggleWebhookEndpoint,
} from '@/app/actions/webhooks'
import { Webhook, Plus, Copy, Check, Trash2, Power } from 'lucide-react'

const EVENTS = [
  'invoice.created',
  'invoice.paid',
  'bill.approved',
  'order.delivered',
  'inventory.low_stock',
] as const

interface WebhookRow {
  id: string
  name: string
  url: string
  events: string[]
  isActive: boolean
  lastTriggeredAt: Date | string | null
  lastStatusCode: number | null
  failureCount: number
}

export function WebhooksManager({ endpoints }: { endpoints: WebhookRow[] }) {
  const router = useRouter()
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [selectedEvents, setSelectedEvents] = useState<string[]>([
    'invoice.created',
    'invoice.paid',
  ])
  const [newSecret, setNewSecret] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [isCreating, setIsCreating] = useState(false)
  const [processingId, setProcessingId] = useState<string | null>(null)
  const [error, setError] = useState('')

  function toggleEvent(ev: string) {
    setSelectedEvents((prev) =>
      prev.includes(ev) ? prev.filter((e) => e !== ev) : [...prev, ev]
    )
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setIsCreating(true)
    try {
      const result = await createWebhookEndpoint({
        name,
        url,
        events: selectedEvents as (typeof EVENTS)[number][],
      })
      setNewSecret(result.signingSecret)
      setCopied(false)
      setName('')
      setUrl('')
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create webhook')
    } finally {
      setIsCreating(false)
    }
  }

  async function handleCopy() {
    if (!newSecret) return
    await navigator.clipboard.writeText(newSecret)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  async function handleToggle(ep: WebhookRow) {
    setError('')
    setProcessingId(ep.id)
    try {
      await toggleWebhookEndpoint(ep.id, !ep.isActive)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update webhook')
    } finally {
      setProcessingId(null)
    }
  }

  async function handleDelete(id: string) {
    if (!confirm('Delete this webhook endpoint?')) return
    setError('')
    setProcessingId(id)
    try {
      await deleteWebhookEndpoint(id)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete webhook')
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

      {newSecret && (
        <div className="rounded-xl border border-green-500/30 bg-green-500/10 p-4 space-y-2">
          <p className="text-sm font-semibold text-green-400">
            Webhook Created — Copy the HMAC-SHA256 signing secret now (shown once):
          </p>
          <div className="flex items-center gap-2">
            <code className="flex-1 rounded-lg bg-zinc-950 px-3 py-2 font-mono text-xs text-white break-all">
              {newSecret}
            </code>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-green-600 px-3 py-2 text-xs font-medium text-white hover:bg-green-700"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      )}

      <form
        onSubmit={handleCreate}
        className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-4"
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Webhook className="h-4 w-4 text-blue-400" />
          Add Outbound Webhook Endpoint
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <input
            type="text"
            required
            placeholder="Endpoint name (e.g. Slack Billing)"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-blue-500 focus:outline-none"
          />
          <input
            type="url"
            required
            placeholder="https://hooks.example.com/mina"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className="md:col-span-2 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-blue-500 focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {EVENTS.map((ev) => {
              const active = selectedEvents.includes(ev)
              return (
                <button
                  key={ev}
                  type="button"
                  onClick={() => toggleEvent(ev)}
                  className={`rounded-full px-3 py-1 font-mono text-xs transition-colors ${
                    active
                      ? 'bg-blue-500/20 text-blue-300 border border-blue-500/40'
                      : 'bg-zinc-800 text-zinc-500 border border-zinc-700 hover:text-zinc-300'
                  }`}
                >
                  {ev}
                </button>
              )
            })}
          </div>
          <button
            type="submit"
            disabled={isCreating || selectedEvents.length === 0}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            {isCreating ? 'Adding...' : 'Add Endpoint'}
          </button>
        </div>
      </form>

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 overflow-hidden">
        <table className="w-full">
          <thead>
            <tr className="border-b border-zinc-800 bg-zinc-900 text-left text-xs font-medium uppercase text-zinc-500">
              <th className="px-6 py-3">Endpoint</th>
              <th className="px-6 py-3">Events</th>
              <th className="px-6 py-3">Last Delivery</th>
              <th className="px-6 py-3">Status</th>
              <th className="px-6 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800">
            {endpoints.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-6 py-10 text-center text-sm text-zinc-500">
                  No outbound webhooks registered yet.
                </td>
              </tr>
            ) : (
              endpoints.map((ep) => (
                <tr key={ep.id} className="hover:bg-zinc-800/30 transition-colors">
                  <td className="px-6 py-4">
                    <p className="text-sm font-medium text-white">{ep.name}</p>
                    <p className="font-mono text-xs text-zinc-500 truncate max-w-xs">{ep.url}</p>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex flex-wrap gap-1">
                      {ep.events.map((ev) => (
                        <span
                          key={ev}
                          className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[11px] text-zinc-300"
                        >
                          {ev}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-6 py-4 text-xs text-zinc-400">
                    {ep.lastTriggeredAt ? (
                      <>
                        <span>{new Date(ep.lastTriggeredAt).toLocaleString()}</span>
                        {ep.lastStatusCode && (
                          <span className="ml-2 font-mono text-zinc-300">HTTP {ep.lastStatusCode}</span>
                        )}
                      </>
                    ) : (
                      'Never'
                    )}
                  </td>
                  <td className="px-6 py-4">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        ep.isActive
                          ? 'bg-green-500/10 text-green-400'
                          : 'bg-zinc-700/50 text-zinc-400'
                      }`}
                    >
                      {ep.isActive ? 'ACTIVE' : 'PAUSED'}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-right">
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleToggle(ep)}
                        disabled={processingId === ep.id}
                        className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white disabled:opacity-40"
                        title={ep.isActive ? 'Pause' : 'Resume'}
                      >
                        <Power className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(ep.id)}
                        disabled={processingId === ep.id}
                        className="rounded-lg p-1.5 text-zinc-400 hover:bg-red-600/20 hover:text-red-400 disabled:opacity-40"
                        title="Delete"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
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
