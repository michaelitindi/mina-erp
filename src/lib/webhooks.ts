import { createHmac, randomBytes } from 'crypto'
import { prisma } from '@/lib/prisma'

export const WEBHOOK_EVENTS = [
  'invoice.created',
  'invoice.paid',
  'bill.approved',
  'order.delivered',
  'inventory.low_stock',
] as const

export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number]

export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(24).toString('hex')}`
}

/**
 * Validates that a webhook destination URL is HTTPS and does not target private/loopback hosts (SSRF protection).
 */
export function validateWebhookUrl(rawUrl: string): string {
  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    throw new Error('Invalid webhook URL')
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Webhook URL must use HTTPS')
  }

  const host = parsed.hostname.toLowerCase()
  const blockedHosts = new Set(['localhost', '127.0.0.1', '::1', '0.0.0.0', 'metadata.google.internal'])
  if (
    blockedHosts.has(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    throw new Error('Webhook URL cannot target private or loopback networks')
  }

  return parsed.toString()
}

export function signWebhookPayload(payload: string, secret: string, timestamp: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex')
}

/**
 * Dispatches an outbound webhook event to all active subscribed endpoints for an organization.
 * Never throws so core ERP operations are not impacted by downstream webhook failures.
 */
export async function dispatchWebhookEvent(
  organizationId: string,
  event: WebhookEvent,
  data: Record<string, unknown>
): Promise<{ delivered: number; failed: number }> {
  const endpoints = await prisma.webhookEndpoint.findMany({
    where: {
      organizationId,
      isActive: true,
    },
    select: {
      id: true,
      url: true,
      secret: true,
      events: true,
    },
  })

  const subscribed = endpoints.filter(
    (ep) => ep.events.includes('*') || ep.events.includes(event)
  )

  let delivered = 0
  let failed = 0

  for (const endpoint of subscribed) {
    const timestamp = String(Math.floor(Date.now() / 1000))
    const payload = JSON.stringify({
      event,
      timestamp,
      organizationId,
      data,
    })
    const signature = signWebhookPayload(payload, endpoint.secret, timestamp)

    let statusCode: number | null = null
    let ok = false

    try {
      const response = await fetch(endpoint.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Mina-Event': event,
          'X-Mina-Timestamp': timestamp,
          'X-Mina-Signature': `t=${timestamp},v1=${signature}`,
        },
        body: payload,
        signal: AbortSignal.timeout(5000),
      })
      statusCode = response.status
      ok = response.ok
    } catch {
      ok = false
    }

    if (ok) delivered++
    else failed++

    await prisma.webhookEndpoint
      .update({
        where: { id: endpoint.id },
        data: {
          lastTriggeredAt: new Date(),
          lastStatusCode: statusCode,
          failureCount: ok ? 0 : { increment: 1 },
        },
      })
      .catch(() => {})
  }

  return { delivered, failed }
}
