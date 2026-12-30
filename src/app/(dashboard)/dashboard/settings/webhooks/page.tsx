export const dynamic = 'force-dynamic'

import { getWebhookEndpoints } from '@/app/actions/webhooks'
import { WebhooksManager } from '@/components/settings/webhooks-manager'

export default async function WebhooksSettingsPage() {
  const endpoints = await getWebhookEndpoints()

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Outbound Webhooks</h1>
        <p className="text-zinc-500">
          Deliver HMAC-SHA256 signed real-time ERP events to Slack, Zapier, or custom backends.
        </p>
      </div>

      <WebhooksManager endpoints={endpoints} />
    </div>
  )
}
