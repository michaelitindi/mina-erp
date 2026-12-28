export const dynamic = 'force-dynamic'

import { getApiKeys } from '@/app/actions/api-keys'
import { ApiKeysManager } from '@/components/settings/api-keys-manager'

export default async function ApiKeysSettingsPage() {
  const apiKeys = await getApiKeys()

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">API Keys</h1>
        <p className="text-zinc-500">
          Create scoped API keys for external integrations using the <code>/api/v1</code> REST API.
        </p>
      </div>

      <ApiKeysManager apiKeys={apiKeys} />
    </div>
  )
}
