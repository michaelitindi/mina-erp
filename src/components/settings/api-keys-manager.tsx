'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createApiKey, revokeApiKey } from '@/app/actions/api-keys'
import { KeyRound, Plus, Copy, Check, Ban } from 'lucide-react'

const AVAILABLE_SCOPES = [
  'read:customers',
  'write:customers',
  'read:products',
  'read:invoices',
  'read:orders',
] as const

interface ApiKeyRow {
  id: string
  name: string
  keyPrefix: string
  scopes: string[]
  isActive: boolean
  lastUsedAt: Date | string | null
  expiresAt: Date | string | null
  createdAt: Date | string
}

export function ApiKeysManager({ apiKeys }: { apiKeys: ApiKeyRow[] }) {
  const router = useRouter()
  const [name, setName] = useState('')
  const [selectedScopes, setSelectedScopes] = useState<string[]>([
    'read:customers',
    'read:products',
    'read:invoices',
    'read:orders',
  ])
  const [newKeyPlaintext, setNewKeyPlaintext] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [isCreating, setIsCreating] = useState(false)
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [error, setError] = useState('')

  function toggleScope(scope: string) {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
    )
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setIsCreating(true)
    try {
      const result = await createApiKey({
        name,
        scopes: selectedScopes as (typeof AVAILABLE_SCOPES)[number][],
      })
      setNewKeyPlaintext(result.plaintextKey)
      setCopied(false)
      setName('')
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create API key')
    } finally {
      setIsCreating(false)
    }
  }

  async function handleCopy() {
    if (!newKeyPlaintext) return
    await navigator.clipboard.writeText(newKeyPlaintext)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  async function handleRevoke(id: string) {
    if (!confirm('Revoke this API key? Integrations using it will immediately stop working.')) return
    setError('')
    setRevokingId(id)
    try {
      await revokeApiKey(id)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke API key')
    } finally {
      setRevokingId(null)
    }
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-400">
          {error}
        </div>
      )}

      {newKeyPlaintext && (
        <div className="rounded-xl border border-green-500/30 bg-green-500/10 p-4 space-y-2">
          <p className="text-sm font-semibold text-green-400">
            API Key Created — Copy it now! It will not be shown again.
          </p>
          <div className="flex items-center gap-2">
            <code className="flex-1 rounded-lg bg-zinc-950 px-3 py-2 font-mono text-xs text-white break-all">
              {newKeyPlaintext}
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
          <KeyRound className="h-4 w-4 text-blue-400" />
          Generate New API Key
        </div>
        <div className="flex flex-col md:flex-row gap-3">
          <input
            type="text"
            required
            placeholder="Key name (e.g. Zapier Production)"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="flex-1 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-blue-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={isCreating || selectedScopes.length === 0}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            {isCreating ? 'Generating...' : 'Generate Key'}
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          {AVAILABLE_SCOPES.map((scope) => {
            const active = selectedScopes.includes(scope)
            return (
              <button
                key={scope}
                type="button"
                onClick={() => toggleScope(scope)}
                className={`rounded-full px-3 py-1 font-mono text-xs transition-colors ${
                  active
                    ? 'bg-blue-500/20 text-blue-300 border border-blue-500/40'
                    : 'bg-zinc-800 text-zinc-500 border border-zinc-700 hover:text-zinc-300'
                }`}
              >
                {scope}
              </button>
            )
          })}
        </div>
      </form>

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 overflow-hidden">
        <table className="w-full">
          <thead>
            <tr className="border-b border-zinc-800 bg-zinc-900 text-left text-xs font-medium uppercase text-zinc-500">
              <th className="px-6 py-3">Name</th>
              <th className="px-6 py-3">Prefix</th>
              <th className="px-6 py-3">Scopes</th>
              <th className="px-6 py-3">Last Used</th>
              <th className="px-6 py-3">Status</th>
              <th className="px-6 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800">
            {apiKeys.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-6 py-10 text-center text-sm text-zinc-500">
                  No API keys created yet. Generate one to integrate with <code>/api/v1/*</code>.
                </td>
              </tr>
            ) : (
              apiKeys.map((key) => (
                <tr key={key.id} className="hover:bg-zinc-800/30 transition-colors">
                  <td className="px-6 py-4 text-sm font-medium text-white">{key.name}</td>
                  <td className="px-6 py-4 font-mono text-xs text-zinc-400">{key.keyPrefix}…</td>
                  <td className="px-6 py-4">
                    <div className="flex flex-wrap gap-1">
                      {key.scopes.map((s) => (
                        <span
                          key={s}
                          className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[11px] text-zinc-300"
                        >
                          {s}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-6 py-4 text-xs text-zinc-400">
                    {key.lastUsedAt ? new Date(key.lastUsedAt).toLocaleString() : 'Never'}
                  </td>
                  <td className="px-6 py-4">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        key.isActive
                          ? 'bg-green-500/10 text-green-400'
                          : 'bg-red-500/10 text-red-400'
                      }`}
                    >
                      {key.isActive ? 'ACTIVE' : 'REVOKED'}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-right">
                    {key.isActive && (
                      <button
                        type="button"
                        onClick={() => handleRevoke(key.id)}
                        disabled={revokingId === key.id}
                        className="inline-flex items-center gap-1 rounded-lg bg-red-500/10 px-2.5 py-1 text-xs font-medium text-red-400 hover:bg-red-500/20 disabled:opacity-40"
                      >
                        <Ban className="h-3.5 w-3.5" /> Revoke
                      </button>
                    )}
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
