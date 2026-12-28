'use server'

import { prisma } from '@/lib/prisma'
import { requirePermission } from '@/lib/auth'
import { getOrgWithModuleCheck } from '@/lib/module-access'
import { serializeDecimal } from '@/lib/utils'

export async function getStockLots(options?: { expiringWithinDays?: number }) {
  await requirePermission('inventory:read')
  const { orgId } = await getOrgWithModuleCheck('INVENTORY')

  const now = new Date()
  const expiryCutoff = options?.expiringWithinDays
    ? new Date(now.getTime() + options.expiringWithinDays * 86_400_000)
    : undefined

  const lots = await prisma.stockLot.findMany({
    where: {
      organizationId: orgId,
      quantity: { gt: 0 },
      ...(expiryCutoff ? { expiryDate: { lte: expiryCutoff } } : {}),
    },
    include: {
      product: { select: { id: true, sku: true, name: true } },
      warehouse: { select: { id: true, name: true } },
    },
    orderBy: [{ expiryDate: 'asc' }, { createdAt: 'desc' }],
    take: 200,
  })

  const warningWindowMs = 30 * 86_400_000
  return serializeDecimal(
    lots.map((lot) => ({
      ...lot,
      isExpired: Boolean(lot.expiryDate && lot.expiryDate < now),
      isExpiringSoon: Boolean(
        lot.expiryDate &&
          lot.expiryDate >= now &&
          lot.expiryDate.getTime() - now.getTime() <= warningWindowMs
      ),
    }))
  )
}
