import { Decimal } from '@prisma/client/runtime/library'

/**
 * Computes the new Weighted Average Unit Cost when receiving inventory.
 * If existing stock is <= 0, the received unit cost becomes the new cost.
 */
export function calculateWeightedAverageCost(
  currentQty: Decimal | number | string,
  currentUnitCost: Decimal | number | string,
  receivedQty: Decimal | number | string,
  receivedUnitCost: Decimal | number | string
): Decimal {
  const existingQ = new Decimal(currentQty)
  const existingC = new Decimal(currentUnitCost)
  const incomingQ = new Decimal(receivedQty)
  const incomingC = new Decimal(receivedUnitCost)

  if (incomingQ.lessThanOrEqualTo(0)) {
    return existingC.toDecimalPlaces(4, Decimal.ROUND_HALF_UP)
  }
  if (incomingC.lessThan(0)) {
    throw new Error('Received unit cost cannot be negative')
  }

  const effectiveExistingQ = existingQ.greaterThan(0) ? existingQ : new Decimal(0)
  const totalQty = effectiveExistingQ.add(incomingQ)
  const totalValue = effectiveExistingQ.mul(existingC).add(incomingQ.mul(incomingC))

  return totalValue.div(totalQty).toDecimalPlaces(4, Decimal.ROUND_HALF_UP)
}

/**
 * Computes total Cost of Goods Sold (COGS) for a given quantity and unit cost.
 */
export function calculateCogs(
  quantity: Decimal | number | string,
  unitCost: Decimal | number | string
): Decimal {
  const qty = new Decimal(quantity)
  const cost = new Decimal(unitCost)
  if (qty.lessThanOrEqualTo(0) || cost.lessThanOrEqualTo(0)) {
    return new Decimal(0)
  }
  return qty.mul(cost).toDecimalPlaces(4, Decimal.ROUND_HALF_UP)
}
