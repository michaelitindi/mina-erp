import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Decimal } from '@prisma/client/runtime/library'
import { prisma } from '@/lib/prisma'
import { authenticateApiRequest, generateApiKey, hashApiKey } from '@/lib/api-auth'
import { GET as getCustomers, POST as createCustomer } from '@/app/api/v1/customers/route'
import { GET as getProducts } from '@/app/api/v1/products/route'

vi.mock('@/lib/prisma', () => ({
  prisma: {
    apiKey: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    customer: {
      findMany: vi.fn(),
      count: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
    },
    product: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
  },
}))

describe('External REST API v1 & API key auth', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.apiKey.update).mockResolvedValue({} as never)
  })

  it('generates prefixed API keys and hashes them deterministically with SHA-256', () => {
    const generated = generateApiKey()
    expect(generated.plaintext.startsWith('mina_live_')).toBe(true)
    expect(generated.keyPrefix).toBe(generated.plaintext.slice(0, 18))
    expect(generated.keyHash).toBe(hashApiKey(generated.plaintext))
    expect(generated.keyHash).toHaveLength(64)
  })

  it('rejects missing, revoked, expired, or under-scoped API keys', async () => {
    const missing = await authenticateApiRequest(new Request('http://localhost/api/v1/customers'), 'read:customers')
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.response.status).toBe(401)

    vi.mocked(prisma.apiKey.findUnique).mockResolvedValueOnce({
      id: 'key-1',
      organizationId: 'org-1',
      scopes: ['read:customers'],
      isActive: false,
      expiresAt: null,
    } as never)
    const revoked = await authenticateApiRequest(
      new Request('http://localhost/api/v1/customers', {
        headers: { authorization: 'Bearer mina_live_revoked' },
      }),
      'read:customers'
    )
    expect(revoked.ok).toBe(false)
    if (!revoked.ok) expect(revoked.response.status).toBe(401)

    vi.mocked(prisma.apiKey.findUnique).mockResolvedValueOnce({
      id: 'key-2',
      organizationId: 'org-1',
      scopes: ['read:customers'],
      isActive: true,
      expiresAt: new Date('2020-01-01'),
    } as never)
    const expired = await authenticateApiRequest(
      new Request('http://localhost/api/v1/customers', {
        headers: { 'x-api-key': 'mina_live_expired' },
      }),
      'read:customers'
    )
    expect(expired.ok).toBe(false)
    if (!expired.ok) expect(expired.response.status).toBe(401)

    vi.mocked(prisma.apiKey.findUnique).mockResolvedValueOnce({
      id: 'key-3',
      organizationId: 'org-1',
      scopes: ['read:customers'],
      isActive: true,
      expiresAt: null,
    } as never)
    const forbidden = await authenticateApiRequest(
      new Request('http://localhost/api/v1/customers', {
        headers: { authorization: 'Bearer mina_live_readonly' },
      }),
      'write:customers'
    )
    expect(forbidden.ok).toBe(false)
    if (!forbidden.ok) expect(forbidden.response.status).toBe(403)
  })

  it('lists and creates customers via /api/v1/customers and lists products via /api/v1/products', async () => {
    const validKey = {
      id: 'key-ok',
      organizationId: 'org-1',
      scopes: ['read:customers', 'write:customers', 'read:products'],
      isActive: true,
      expiresAt: null,
    }

    vi.mocked(prisma.apiKey.findUnique).mockResolvedValueOnce(validKey as never)
    vi.mocked(prisma.customer.findMany).mockResolvedValueOnce([
      { id: 'c1', customerNumber: 'CUST-000001', companyName: 'Acme' },
    ] as never)
    vi.mocked(prisma.customer.count).mockResolvedValueOnce(1)

    const listRes = await getCustomers(
      new Request('http://localhost/api/v1/customers?page=1&limit=10', {
        headers: { authorization: 'Bearer mina_live_valid' },
      })
    )
    expect(listRes.status).toBe(200)
    const listBody = await listRes.json()
    expect(listBody.data).toHaveLength(1)
    expect(listBody.pagination.total).toBe(1)

    vi.mocked(prisma.apiKey.findUnique).mockResolvedValueOnce(validKey as never)
    vi.mocked(prisma.customer.findFirst).mockResolvedValueOnce({ customerNumber: 'CUST-000001' } as never)
    vi.mocked(prisma.customer.create).mockResolvedValueOnce({
      id: 'c2',
      customerNumber: 'CUST-000002',
      companyName: 'Beta',
      email: 'beta@example.com',
    } as never)

    const createRes = await createCustomer(
      new Request('http://localhost/api/v1/customers', {
        method: 'POST',
        headers: {
          authorization: 'Bearer mina_live_valid',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ companyName: 'Beta', email: 'beta@example.com' }),
      })
    )
    expect(createRes.status).toBe(201)

    vi.mocked(prisma.apiKey.findUnique).mockResolvedValueOnce(validKey as never)
    vi.mocked(prisma.product.findMany).mockResolvedValueOnce([
      {
        id: 'p1',
        sku: 'SKU-1',
        name: 'Widget',
        category: 'Hardware',
        unit: 'EACH',
        costPrice: new Decimal('10'),
        sellingPrice: new Decimal('25'),
        taxRate: new Decimal('16'),
        isActive: true,
        stockLevels: [{ quantity: new Decimal('5') }, { quantity: new Decimal('7') }],
      },
    ] as never)
    vi.mocked(prisma.product.count).mockResolvedValueOnce(1)

    const prodRes = await getProducts(
      new Request('http://localhost/api/v1/products', {
        headers: { 'x-api-key': 'mina_live_valid' },
      })
    )
    expect(prodRes.status).toBe(200)
    const prodBody = await prodRes.json()
    expect(prodBody.data[0].totalStock).toBe(12)
  })
})
