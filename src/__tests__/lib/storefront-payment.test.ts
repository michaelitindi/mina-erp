import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Decimal } from '@prisma/client/runtime/library'
import { prisma } from '@/lib/prisma'
import { verifyFlutterwavePayment } from '@/lib/payment'
import { verifyAndCompletePayment } from '@/app/actions/storefront'

vi.mock('@/lib/prisma', () => ({
  prisma: {
    onlineOrder: {
      findFirst: vi.fn(),
      update: vi.fn(),
    },
  },
}))

vi.mock('@/lib/payment', () => ({
  verifyFlutterwavePayment: vi.fn(),
}))

const order = {
  id: 'order-1',
  paymentStatus: 'PENDING',
  paymentReference: 'FLW-ORD-000001-123',
  totalAmount: new Decimal('100.00'),
  store: {
    paymentProvider: 'FLUTTERWAVE',
    flutterwaveSecretKey: 'secret',
    currency: 'KES',
  },
}

describe('Flutterwave storefront payment verification', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.onlineOrder.findFirst).mockResolvedValue(order as never)
  })

  it('marks an order paid only when reference, amount, and currency all match', async () => {
    vi.mocked(verifyFlutterwavePayment).mockResolvedValue({
      success: true,
      txRef: order.paymentReference,
      amount: 100,
      currency: 'KES',
    })
    vi.mocked(prisma.onlineOrder.update).mockResolvedValue({ ...order, paymentStatus: 'PAID' } as never)

    await verifyAndCompletePayment(order.id, 'provider-transaction-id')

    expect(verifyFlutterwavePayment).toHaveBeenCalledWith('provider-transaction-id', 'secret')
    expect(prisma.onlineOrder.update).toHaveBeenCalled()
  })

  it.each([
    { txRef: 'another-order', amount: 100, currency: 'KES' },
    { txRef: order.paymentReference, amount: 99, currency: 'KES' },
    { txRef: order.paymentReference, amount: 100, currency: 'USD' },
  ])('does not complete an order when provider details do not match', async (verification) => {
    vi.mocked(verifyFlutterwavePayment).mockResolvedValue({
      success: true,
      ...verification,
    })

    const result = await verifyAndCompletePayment(order.id, 'provider-transaction-id')

    expect(prisma.onlineOrder.update).not.toHaveBeenCalled()
    expect(result).toEqual(order)
  })
})
