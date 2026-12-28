import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Decimal } from '@prisma/client/runtime/library'
import { prisma } from '@/lib/prisma'
import {
  calculateNextRunDate,
  processDueRecurringInvoices,
  processOverdueInvoices,
} from '@/lib/cron-jobs'
import { GET } from '@/app/api/cron/finance/route'

vi.mock('@/lib/prisma', () => ({
  prisma: {
    recurringInvoice: {
      findMany: vi.fn(),
      update: vi.fn(),
    },
    invoice: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    organization: { findUnique: vi.fn() },
    accountingPeriod: { findFirst: vi.fn() },
    account: { findMany: vi.fn(), update: vi.fn() },
    transaction: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}))

vi.mock('@/lib/email', () => ({
  sendOverdueInvoiceReminder: vi.fn().mockResolvedValue({ success: true }),
}))

describe('recurring invoices, overdue reminders, and finance cron', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    delete process.env.CRON_SECRET
    vi.mocked(prisma.$transaction).mockImplementation(async (fn) => fn(prisma as never))
  })

  it('calculates next run date for WEEKLY, MONTHLY, QUARTERLY, and ANNUAL schedules', () => {
    const base = new Date('2026-01-15T00:00:00.000Z')
    expect(calculateNextRunDate(base, 'WEEKLY').toISOString()).toBe('2026-01-22T00:00:00.000Z')
    expect(calculateNextRunDate(base, 'MONTHLY').toISOString()).toBe('2026-02-15T00:00:00.000Z')
    expect(calculateNextRunDate(base, 'QUARTERLY').toISOString()).toBe('2026-04-15T00:00:00.000Z')
    expect(calculateNextRunDate(base, 'ANNUAL').toISOString()).toBe('2027-01-15T00:00:00.000Z')
  })

  it('rejects /api/cron/finance when CRON_SECRET is missing (503) or invalid (401)', async () => {
    const resUnconfigured = await GET(new Request('http://localhost/api/cron/finance'))
    expect(resUnconfigured.status).toBe(503)

    process.env.CRON_SECRET = 'super-secret-cron'
    const resInvalid = await GET(
      new Request('http://localhost/api/cron/finance', {
        headers: { authorization: 'Bearer wrong-token' },
      })
    )
    expect(resInvalid.status).toBe(401)

    vi.mocked(prisma.recurringInvoice.findMany).mockResolvedValueOnce([])
    vi.mocked(prisma.invoice.findMany).mockResolvedValueOnce([])
    const resOk = await GET(
      new Request('http://localhost/api/cron/finance', {
        headers: { authorization: 'Bearer super-secret-cron' },
      })
    )
    expect(resOk.status).toBe(200)
    const body = await resOk.json()
    expect(body.ok).toBe(true)
  })

  it('generates invoices for due recurring schedules, posts to GL, and advances nextRunDate', async () => {
    const now = new Date('2026-06-01T10:00:00.000Z')
    const scheduled = new Date('2026-06-01T00:00:00.000Z')

    vi.mocked(prisma.recurringInvoice.findMany).mockResolvedValueOnce([
      {
        id: 'rec-1',
        organizationId: 'org-1',
        customerId: 'cust-1',
        title: 'Monthly Retainer',
        frequency: 'MONTHLY',
        currencyCode: 'USD',
        exchangeRate: new Decimal('1'),
        dueDays: 15,
        lineItemsJson: [{ description: 'Retainer Fee', quantity: 1, unitPrice: 500, taxRate: 10 }],
        notes: null,
        nextRunDate: scheduled,
        createdBy: 'user-1',
        organization: { id: 'org-1', currency: 'USD' },
        customer: { id: 'cust-1', companyName: 'Acme Corp' },
      },
    ] as never)

    vi.mocked(prisma.invoice.findFirst).mockResolvedValueOnce({ invoiceNumber: 'INV-000009' } as never)
    vi.mocked(prisma.organization.findUnique).mockResolvedValueOnce({ currency: 'USD' } as never)
    vi.mocked(prisma.accountingPeriod.findFirst).mockResolvedValueOnce(null)
    vi.mocked(prisma.account.findMany).mockResolvedValueOnce([
      { id: 'acc-1200', accountNumber: '1200' },
      { id: 'acc-4000', accountNumber: '4000' },
      { id: 'acc-2100', accountNumber: '2100' },
    ] as never)
    vi.mocked(prisma.transaction.create).mockResolvedValueOnce({ id: 'tx-rec-1' } as never)

    const result = await processDueRecurringInvoices(now)

    expect(result).toEqual({ checkedCount: 1, generatedCount: 1, errors: [] })
    expect(prisma.invoice.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          invoiceNumber: 'INV-000010',
          subtotal: new Decimal('500'),
          taxAmount: new Decimal('50'),
          totalAmount: new Decimal('550'),
          status: 'SENT',
        }),
      })
    )
    expect(prisma.recurringInvoice.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'rec-1' },
        data: expect.objectContaining({
          lastRunDate: now,
          nextRunDate: new Date('2026-07-01T00:00:00.000Z'),
        }),
      })
    )
  })

  it('marks past-due SENT invoices as OVERDUE and sends reminders', async () => {
    const now = new Date('2026-06-10T00:00:00.000Z')
    vi.mocked(prisma.invoice.findMany).mockResolvedValueOnce([
      {
        id: 'inv-1',
        invoiceNumber: 'INV-000001',
        totalAmount: new Decimal('200'),
        paidAmount: new Decimal('50'),
        currencyCode: 'USD',
        dueDate: new Date('2026-06-01T00:00:00.000Z'),
        organization: { name: 'MinaERP', currency: 'USD' },
        customer: { companyName: 'Acme Corp', email: 'billing@acme.com' },
      },
    ] as never)

    const result = await processOverdueInvoices(now)

    expect(result).toEqual({
      checkedCount: 1,
      markedOverdueCount: 1,
      remindersSent: 1,
    })
    expect(prisma.invoice.update).toHaveBeenCalledWith({
      where: { id: 'inv-1' },
      data: { status: 'OVERDUE' },
    })
  })
})
