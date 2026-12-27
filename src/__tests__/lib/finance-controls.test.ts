import { beforeEach, describe, expect, it, vi } from 'vitest'
import { auth } from '@clerk/nextjs/server'
import { Decimal } from '@prisma/client/runtime/library'
import { prisma } from '@/lib/prisma'
import { postToLedger } from '@/lib/finance'
import {
  closeAccountingPeriod,
  createAccountingPeriod,
} from '@/app/actions/accounting-periods'
import { updateBillStatus } from '@/app/actions/bills'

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
    accountingPeriod: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    bill: {
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
    purchaseOrder: {
      findFirst: vi.fn(),
    },
    transaction: {
      findFirst: vi.fn(),
      create: vi.fn(),
    },
    account: {
      findMany: vi.fn(),
      update: vi.fn(),
    },
    $transaction: vi.fn(),
  },
}))

describe('accounting period locking & 3-way matching', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(auth).mockResolvedValue({
      userId: 'approver-1',
      orgId: 'clerk-org-1',
      orgRole: 'org:accountant',
    } as never)
    vi.mocked(prisma.organization.findUnique).mockResolvedValue({
      id: 'org-1',
      currency: 'USD',
      enabledModules: ['FINANCE', 'PROCUREMENT', 'INVENTORY'],
    } as never)
    vi.mocked(prisma.employee.findFirst).mockResolvedValue({
      allowedModules: ['FINANCE', 'PROCUREMENT', 'INVENTORY'],
    } as never)
  })

  it('blocks postToLedger when the transaction date falls in a closed accounting period', async () => {
    const tx = {
      accountingPeriod: {
        findFirst: vi.fn().mockResolvedValue({ name: '2026-01' }),
      },
      organization: {
        findUnique: vi.fn().mockResolvedValue({ currency: 'USD' }),
      },
    }

    await expect(
      postToLedger(tx as never, {
        organizationId: 'org-1',
        transactionDate: new Date('2026-01-15'),
        description: 'Backdated entry',
        userId: 'user-1',
        entries: [
          { accountNumber: '1000', debit: 100 },
          { accountNumber: '4000', credit: 100 },
        ],
      })
    ).rejects.toThrow('Accounting period "2026-01" is closed for posting')
  })

  it('rejects overlapping or invalid accounting periods and enforces finance:approve', async () => {
    await expect(
      createAccountingPeriod({
        name: 'Bad Range',
        startDate: new Date('2026-02-01'),
        endDate: new Date('2026-01-01'),
      })
    ).rejects.toThrow('Period start date must be on or before end date')

    vi.mocked(prisma.accountingPeriod.findFirst).mockResolvedValueOnce({ name: '2026-Q1' } as never)
    await expect(
      createAccountingPeriod({
        name: '2026-02',
        startDate: new Date('2026-02-01'),
        endDate: new Date('2026-02-28'),
      })
    ).rejects.toThrow('Date range overlaps with existing accounting period "2026-Q1"')

    vi.mocked(auth).mockResolvedValueOnce({
      userId: 'member-1',
      orgId: 'clerk-org-1',
      orgRole: 'org:member',
    } as never)
    await expect(closeAccountingPeriod('period-1')).rejects.toThrow('Forbidden')
  })

  it('blocks approving a PO-linked bill when no completed goods receipt exists', async () => {
    vi.mocked(prisma.bill.findFirst).mockResolvedValueOnce({
      id: 'bill-1',
      billNumber: 'BILL-000001',
      vendorId: 'vend-1',
      purchaseOrderId: 'po-1',
      billDate: new Date('2026-05-10'),
      subtotal: new Decimal('100'),
      taxAmount: new Decimal('0'),
      totalAmount: new Decimal('100'),
      status: 'PENDING_APPROVAL',
      createdBy: 'creator-1',
      vendor: { companyName: 'Supply Co' },
      lineItems: [{ quantity: new Decimal('10') }],
    } as never)

    vi.mocked(prisma.$transaction).mockImplementation(async (fn) => fn(prisma as never))
    vi.mocked(prisma.purchaseOrder.findFirst).mockResolvedValueOnce({
      id: 'po-1',
      poNumber: 'PO-000001',
      vendorId: 'vend-1',
      status: 'SENT',
      totalAmount: new Decimal('100'),
      goodsReceipts: [],
      bills: [],
    } as never)

    await expect(updateBillStatus('bill-1', 'APPROVED')).rejects.toThrow(
      'Three-way match failed: no completed goods receipt found for Purchase Order PO-000001'
    )
  })

  it('blocks approving a PO-linked bill when billed quantity exceeds accepted receipt quantity', async () => {
    vi.mocked(prisma.bill.findFirst).mockResolvedValueOnce({
      id: 'bill-2',
      billNumber: 'BILL-000002',
      vendorId: 'vend-1',
      purchaseOrderId: 'po-1',
      billDate: new Date('2026-05-10'),
      subtotal: new Decimal('120'),
      taxAmount: new Decimal('0'),
      totalAmount: new Decimal('120'),
      status: 'PENDING_APPROVAL',
      createdBy: 'creator-1',
      vendor: { companyName: 'Supply Co' },
      lineItems: [{ quantity: new Decimal('12') }],
    } as never)

    vi.mocked(prisma.$transaction).mockImplementation(async (fn) => fn(prisma as never))
    vi.mocked(prisma.purchaseOrder.findFirst).mockResolvedValueOnce({
      id: 'po-1',
      poNumber: 'PO-000001',
      vendorId: 'vend-1',
      status: 'RECEIVED',
      totalAmount: new Decimal('200'),
      goodsReceipts: [{ items: [{ acceptedQty: new Decimal('10') }] }],
      bills: [],
    } as never)

    await expect(updateBillStatus('bill-2', 'APPROVED')).rejects.toThrow(
      'Three-way match failed: billed quantity (12.00) exceeds accepted goods receipt quantity (10.00)'
    )
  })

  it('approves a PO-linked bill when PO, completed goods receipt, quantity, and amount match', async () => {
    vi.mocked(prisma.bill.findFirst)
      .mockResolvedValueOnce({
        id: 'bill-3',
        billNumber: 'BILL-000003',
        vendorId: 'vend-1',
        purchaseOrderId: 'po-1',
        billDate: new Date('2026-05-10'),
        currencyCode: 'USD',
        exchangeRate: new Decimal('1'),
        subtotal: new Decimal('100'),
        taxAmount: new Decimal('0'),
        totalAmount: new Decimal('100'),
        status: 'PENDING_APPROVAL',
        createdBy: 'creator-1',
        vendor: { companyName: 'Supply Co' },
        lineItems: [{ quantity: new Decimal('10') }],
      } as never)
      .mockResolvedValueOnce({
        id: 'bill-3',
        status: 'APPROVED',
      } as never)

    vi.mocked(prisma.$transaction).mockImplementation(async (fn) => fn(prisma as never))
    vi.mocked(prisma.purchaseOrder.findFirst).mockResolvedValueOnce({
      id: 'po-1',
      poNumber: 'PO-000001',
      vendorId: 'vend-1',
      status: 'RECEIVED',
      totalAmount: new Decimal('100'),
      goodsReceipts: [{ items: [{ acceptedQty: new Decimal('10') }] }],
      bills: [],
    } as never)
    vi.mocked(prisma.bill.updateMany).mockResolvedValueOnce({ count: 1 } as never)
    vi.mocked(prisma.transaction.findFirst).mockResolvedValueOnce(null)
    vi.mocked(prisma.accountingPeriod.findFirst).mockResolvedValueOnce(null)
    vi.mocked(prisma.account.findMany).mockResolvedValueOnce([
      { id: 'acc-5900', accountNumber: '5900' },
      { id: 'acc-2000', accountNumber: '2000' },
    ] as never)
    vi.mocked(prisma.transaction.create).mockResolvedValueOnce({ id: 'tx-1' } as never)
    vi.mocked(prisma.account.update).mockResolvedValue({} as never)

    const result = await updateBillStatus('bill-3', 'APPROVED')
    expect(result).toMatchObject({ id: 'bill-3', status: 'APPROVED' })
  })
})
