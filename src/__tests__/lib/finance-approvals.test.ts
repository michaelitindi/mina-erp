import { beforeEach, describe, expect, it, vi } from 'vitest'
import { updateBillStatus } from '@/app/actions/bills'
import { prisma } from '@/lib/prisma'
import { postToLedger } from '@/lib/finance'
import { getOrgWithModuleCheck } from '@/lib/module-access'
import { requirePermission } from '@/lib/auth'
import { Decimal } from '@prisma/client/runtime/library'

vi.mock('@/lib/prisma', () => {
  const prisma = {
    bill: {
      findFirst: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    organization: { findUnique: vi.fn() },
    transaction: { findFirst: vi.fn() },
    $transaction: vi.fn(),
  }
  prisma.$transaction.mockImplementation(async (callback) => callback(prisma))
  return { prisma }
})

vi.mock('@/lib/finance', () => ({
  postToLedger: vi.fn(() => Promise.resolve()),
}))

vi.mock('@/lib/auth', () => ({
  requirePermission: vi.fn(() => Promise.resolve()),
}))

vi.mock('@/lib/module-access', () => ({
  getOrgWithModuleCheck: vi.fn(() => Promise.resolve({ userId: 'approver', orgId: 'org-1' })),
}))

vi.mock('@/lib/audit', () => ({
  logAudit: vi.fn(() => Promise.resolve()),
}))

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}))

const pendingBill = {
  id: 'bill-1',
  organizationId: 'org-1',
  billNumber: 'BILL-000001',
  billDate: new Date('2026-02-01'),
  currencyCode: 'EUR',
  exchangeRate: new Decimal('1.1'),
  subtotal: new Decimal('100'),
  taxAmount: new Decimal('16'),
  totalAmount: new Decimal('116'),
  status: 'PENDING_APPROVAL',
  createdBy: 'submitter',
  vendor: { companyName: 'Vendor Inc' },
}

describe('bill approval workflow', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getOrgWithModuleCheck).mockResolvedValue({ userId: 'approver', orgId: 'org-1' } as never)
    vi.mocked(prisma.bill.findFirst)
      .mockResolvedValueOnce(pendingBill as never)
      .mockResolvedValueOnce({ ...pendingBill, status: 'APPROVED' } as never)
    vi.mocked(prisma.bill.updateMany).mockResolvedValue({ count: 1 } as never)
    vi.mocked(prisma.transaction.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.organization.findUnique).mockResolvedValue({ currency: 'USD' } as never)
  })

  it('posts the payable to the ledger only after an authorized approval', async () => {
    await updateBillStatus(pendingBill.id, 'APPROVED')

    expect(requirePermission).toHaveBeenCalledWith('finance:approve')
    expect(prisma.bill.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: pendingBill.id, organizationId: 'org-1', status: 'PENDING_APPROVAL', deletedAt: null },
    }))
    expect(postToLedger).toHaveBeenCalledWith(prisma, expect.objectContaining({
      organizationId: 'org-1',
      currencyCode: 'EUR',
      exchangeRate: pendingBill.exchangeRate,
      entries: expect.arrayContaining([
        expect.objectContaining({ accountNumber: '5900', debit: pendingBill.subtotal }),
        expect.objectContaining({ accountNumber: '2000', credit: pendingBill.totalAmount }),
      ]),
    }))
  })

  it('prevents a submitter from approving their own bill', async () => {
    vi.mocked(prisma.bill.findFirst).mockReset().mockResolvedValue({
      ...pendingBill,
      createdBy: 'approver',
    } as never)

    await expect(updateBillStatus(pendingBill.id, 'APPROVED'))
      .rejects.toThrow('You cannot approve or reject a bill you submitted')

    expect(prisma.bill.updateMany).not.toHaveBeenCalled()
    expect(postToLedger).not.toHaveBeenCalled()
  })
})
