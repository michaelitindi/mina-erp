import { beforeEach, describe, expect, it, vi } from 'vitest'
import { auth } from '@clerk/nextjs/server'
import { Decimal } from '@prisma/client/runtime/library'
import { prisma } from '@/lib/prisma'
import { calculateCogs, calculateWeightedAverageCost } from '@/lib/inventory-costing'
import { updateGoodsReceiptStatus } from '@/app/actions/goods-receipts'
import { updateDeliveryStatus } from '@/app/actions/deliveries'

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
    warehouse: { findFirst: vi.fn() },
    goodsReceipt: { findFirst: vi.fn(), update: vi.fn(), findUnique: vi.fn() },
    purchaseOrder: { update: vi.fn() },
    delivery: { findFirst: vi.fn(), update: vi.fn(), findUnique: vi.fn() },
    salesOrder: { update: vi.fn() },
    product: { findUnique: vi.fn(), update: vi.fn() },
    stockLevel: { aggregate: vi.fn(), upsert: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    stockMovement: { findFirst: vi.fn(), create: vi.fn() },
    stockLot: { upsert: vi.fn() },
    accountingPeriod: { findFirst: vi.fn() },
    account: { findMany: vi.fn(), update: vi.fn() },
    transaction: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}))

describe('weighted average costing, COGS GL posting, and lot tracking', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(auth).mockResolvedValue({
      userId: 'admin-1',
      orgId: 'clerk-org-1',
      orgRole: 'org:admin',
    } as never)
    vi.mocked(prisma.organization.findUnique).mockResolvedValue({
      id: 'org-1',
      currency: 'USD',
      enabledModules: ['INVENTORY', 'SALES', 'FINANCE'],
    } as never)
    vi.mocked(prisma.$transaction).mockImplementation(async (fn) => fn(prisma as never))
  })

  it('computes weighted average unit cost and COGS with Decimal precision', () => {
    // 10 units @ $10 + 10 units @ $20 => 20 units @ $15
    expect(calculateWeightedAverageCost(10, 10, 10, 20).toNumber()).toBe(15)
    // Zero existing stock => received cost becomes new cost
    expect(calculateWeightedAverageCost(0, 10, 5, 18.25).toNumber()).toBe(18.25)
    // Rejects negative received cost
    expect(() => calculateWeightedAverageCost(10, 10, 5, -1)).toThrow('cannot be negative')
    // COGS
    expect(calculateCogs(4, 15.125).toNumber()).toBe(60.5)
  })

  it('updates product weighted average cost and upserts stock lot on goods receipt completion', async () => {
    const expiryDate = new Date('2027-06-01')
    vi.mocked(prisma.goodsReceipt.findFirst).mockResolvedValueOnce({
      id: 'gr-1',
      receiptNumber: 'GR-000001',
      purchaseOrderId: 'po-1',
      warehouseId: 'wh-1',
      status: 'DRAFT',
      items: [
        {
          productId: 'prod-1',
          acceptedQty: new Decimal('10'),
          unitCost: new Decimal('20'),
          lotNumber: 'LOT-2026-A',
          expiryDate,
        },
      ],
    } as never)
    vi.mocked(prisma.stockMovement.findFirst).mockResolvedValueOnce(null)
    vi.mocked(prisma.product.findUnique).mockResolvedValueOnce({ costPrice: new Decimal('10') } as never)
    vi.mocked(prisma.stockLevel.aggregate).mockResolvedValueOnce({ _sum: { quantity: new Decimal('10') } } as never)
    vi.mocked(prisma.goodsReceipt.findUnique).mockResolvedValueOnce({ id: 'gr-1', status: 'COMPLETED' } as never)

    await updateGoodsReceiptStatus('gr-1', 'COMPLETED')

    expect(prisma.product.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'prod-1' },
        data: expect.objectContaining({ costPrice: new Decimal('15') }),
      })
    )
    expect(prisma.stockLot.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId_productId_warehouseId_lotNumber: {
            organizationId: 'org-1',
            productId: 'prod-1',
            warehouseId: 'wh-1',
            lotNumber: 'LOT-2026-A',
          },
        },
      })
    )
  })

  it('posts balanced COGS (DR 5000 / CR 1300) when a sales delivery is marked DELIVERED', async () => {
    vi.mocked(prisma.delivery.findFirst)
      .mockResolvedValueOnce({
        id: 'del-1',
        deliveryNumber: 'DEL-000001',
        salesOrderId: 'so-1',
        status: 'SHIPPED',
      } as never)
      .mockResolvedValueOnce({
        id: 'del-1',
        deliveryNumber: 'DEL-000001',
        salesOrderId: 'so-1',
        items: [{ productId: 'prod-1', description: 'Widget', quantity: new Decimal('4') }],
      } as never)
    vi.mocked(prisma.warehouse.findFirst).mockResolvedValueOnce({ id: 'wh-1' } as never)
    vi.mocked(prisma.stockMovement.findFirst).mockResolvedValueOnce(null)
    vi.mocked(prisma.stockLevel.findUnique).mockResolvedValueOnce({ quantity: new Decimal('20') } as never)
    vi.mocked(prisma.product.findUnique).mockResolvedValueOnce({ costPrice: new Decimal('15') } as never)
    vi.mocked(prisma.accountingPeriod.findFirst).mockResolvedValueOnce(null)
    vi.mocked(prisma.account.findMany).mockResolvedValueOnce([
      { id: 'acc-5000', accountNumber: '5000' },
      { id: 'acc-1300', accountNumber: '1300' },
    ] as never)
    vi.mocked(prisma.transaction.create).mockResolvedValueOnce({ id: 'tx-cogs-1' } as never)
    vi.mocked(prisma.delivery.findUnique).mockResolvedValueOnce({ id: 'del-1', status: 'DELIVERED' } as never)

    await updateDeliveryStatus('del-1', 'DELIVERED')

    const txCreate = vi.mocked(prisma.transaction.create).mock.calls[0][0]
    expect(txCreate.data.referenceNumber).toBe('COGS-DEL-000001')
    expect(txCreate.data.entries?.create).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: 'acc-5000', debit: new Decimal('60'), credit: new Decimal('0') }),
        expect.objectContaining({ accountId: 'acc-1300', debit: new Decimal('0'), credit: new Decimal('60') }),
      ])
    )
  })
})
