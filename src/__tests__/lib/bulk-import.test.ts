import { beforeEach, describe, expect, it, vi } from 'vitest'
import { auth } from '@clerk/nextjs/server'
import { prisma } from '@/lib/prisma'
import {
  importCustomersCsv,
  importProductsCsv,
  importVendorsCsv,
} from '@/app/actions/bulk-import'

vi.mock('@clerk/nextjs/server', () => ({
  auth: vi.fn(),
}))

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}))

vi.mock('@/lib/audit', () => ({
  logAudit: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    organization: { findUnique: vi.fn() },
    employee: { findFirst: vi.fn() },
    customer: { findFirst: vi.fn(), createMany: vi.fn() },
    vendor: { findFirst: vi.fn(), createMany: vi.fn() },
    product: { createMany: vi.fn() },
  },
}))

describe('CSV bulk importers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(auth).mockResolvedValue({
      userId: 'admin-1',
      orgId: 'clerk-org-1',
      orgRole: 'org:admin',
    } as never)
    vi.mocked(prisma.organization.findUnique).mockResolvedValue({
      id: 'org-1',
      enabledModules: ['CRM', 'INVENTORY'],
    } as never)
  })

  it('imports customers with sequential customer numbers and validates emails', async () => {
    vi.mocked(prisma.customer.findFirst).mockResolvedValueOnce({ customerNumber: 'CUST-000005' } as never)
    vi.mocked(prisma.customer.createMany).mockResolvedValueOnce({ count: 2 } as never)

    const csv = [
      'companyName,email,contactName,phone,country,taxId',
      '"Acme, Inc.",billing@acme.com,Jane,+15550001,US,TAX-1',
      'Beta LLC,ap@beta.io,Bob,+15550002,KE,P051234',
    ].join('\n')

    const result = await importCustomersCsv(csv)
    expect(result).toEqual({ importedCount: 2 })
    const rows = vi.mocked(prisma.customer.createMany).mock.calls[0][0]?.data as Array<{
      customerNumber: string
      companyName: string
    }>
    expect(rows[0]).toMatchObject({ customerNumber: 'CUST-000006', companyName: 'Acme, Inc.' })
    expect(rows[1]).toMatchObject({ customerNumber: 'CUST-000007', companyName: 'Beta LLC' })

    await expect(importCustomersCsv('companyName,email\nBad Co,not-an-email')).rejects.toThrow(
      'valid email is required'
    )
  })

  it('imports vendors and enforces procurement:write permission', async () => {
    vi.mocked(auth).mockResolvedValueOnce({
      userId: 'member-1',
      orgId: 'clerk-org-1',
      orgRole: 'org:employee',
    } as never)
    await expect(importVendorsCsv('companyName,email\nSupp,ap@supp.com')).rejects.toThrow('Forbidden')

    vi.mocked(prisma.vendor.findFirst).mockResolvedValueOnce(null)
    vi.mocked(prisma.vendor.createMany).mockResolvedValueOnce({ count: 1 } as never)

    const result = await importVendorsCsv('companyName,email\nSupp Co,ap@supp.com')
    expect(result).toEqual({ importedCount: 1 })
  })

  it('imports products and rejects duplicate SKUs or invalid prices', async () => {
    await expect(
      importProductsCsv('sku,name,costPrice,sellingPrice\nSKU-1,Item A,10,20\nsku-1,Item B,5,10')
    ).rejects.toThrow('duplicate SKU')

    await expect(
      importProductsCsv('sku,name,costPrice,sellingPrice\nSKU-1,Item A,-5,20')
    ).rejects.toThrow('invalid costPrice')

    vi.mocked(prisma.product.createMany).mockResolvedValueOnce({ count: 1 } as never)
    const result = await importProductsCsv('sku,name,costPrice,sellingPrice,category,unit,taxRate,reorderLevel\nSKU-10,Mouse,12.5,25,Hardware,EACH,16,5')
    expect(result).toEqual({ importedCount: 1 })
  })
})
