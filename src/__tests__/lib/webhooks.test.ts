import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/prisma'
import {
  dispatchWebhookEvent,
  generateWebhookSecret,
  signWebhookPayload,
  validateWebhookUrl,
} from '@/lib/webhooks'

vi.mock('@/lib/prisma', () => ({
  prisma: {
    webhookEndpoint: {
      findMany: vi.fn(),
      update: vi.fn(),
    },
  },
}))

describe('outbound webhooks', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.webhookEndpoint.update).mockResolvedValue({} as never)
  })

  it('validates HTTPS webhook URLs and blocks private/loopback SSRF targets', () => {
    expect(validateWebhookUrl('https://hooks.example.com/mina')).toBe('https://hooks.example.com/mina')
    expect(() => validateWebhookUrl('http://hooks.example.com/mina')).toThrow('HTTPS')
    expect(() => validateWebhookUrl('https://localhost/hook')).toThrow('private or loopback')
    expect(() => validateWebhookUrl('https://127.0.0.1/hook')).toThrow('private or loopback')
    expect(() => validateWebhookUrl('https://169.254.169.254/latest/meta-data')).toThrow('private or loopback')
    expect(() => validateWebhookUrl('https://10.0.0.5/hook')).toThrow('private or loopback')
  })

  it('generates whsec_ secrets and produces deterministic HMAC-SHA256 signatures', () => {
    const secret = generateWebhookSecret()
    expect(secret.startsWith('whsec_')).toBe(true)
    const sig1 = signWebhookPayload('{"ok":true}', secret, '1700000000')
    const sig2 = signWebhookPayload('{"ok":true}', secret, '1700000000')
    expect(sig1).toBe(sig2)
    expect(sig1).toHaveLength(64)
  })

  it('dispatches signed events to subscribed endpoints and records delivery stats', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 })
    vi.stubGlobal('fetch', fetchMock)

    vi.mocked(prisma.webhookEndpoint.findMany).mockResolvedValueOnce([
      {
        id: 'wh-1',
        url: 'https://hooks.example.com/billing',
        secret: 'whsec_testsecret',
        events: ['invoice.paid'],
      },
      {
        id: 'wh-2',
        url: 'https://hooks.example.com/inventory',
        secret: 'whsec_other',
        events: ['inventory.low_stock'],
      },
    ] as never)

    const result = await dispatchWebhookEvent('org-1', 'invoice.paid', {
      invoiceNumber: 'INV-000001',
      amount: 250,
    })

    expect(result).toEqual({ delivered: 1, failed: 0 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://hooks.example.com/billing')
    expect(init.headers['X-Mina-Event']).toBe('invoice.paid')
    expect(init.headers['X-Mina-Signature']).toMatch(/^t=\d+,v1=[a-f0-9]{64}$/)
    expect(prisma.webhookEndpoint.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'wh-1' },
        data: expect.objectContaining({ lastStatusCode: 200, failureCount: 0 }),
      })
    )

    vi.unstubAllGlobals()
  })
})
