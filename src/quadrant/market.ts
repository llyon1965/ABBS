// Quadrant Conflict - the market maths. PURE functions (design doc section 3).
//
//   price(s)  = base * (priceHigh - priceSlope * s / K)
// where s is the port's current stock and K its capacity: empty shelves cost
// 40% more than base, full shelves 40% less. A quantity trade is charged at
// the price averaged over the whole stretch of stock it moves through - the
// integral of the price curve - so nobody can move a huge lot at one price:
//
//   buying q from stock s   (stock falls to s-q):
//       cost = sellMargin * base * (H q - S (s q - q^2/2) / K)
//   selling q into stock s  (stock rises to s+q):
//       proceeds = buyMargin * base * (H q - S (s q + q^2/2) / K)
//
// with H = priceHigh and S = priceSlope. Buying and immediately selling back
// at the same port therefore loses the margin spread on the same integral
// (about 11%), which the self-check verifies.

import { QC } from "./config";

/** The unit price at a given stock (before the port's margin). */
export function unitPrice(base: number, stock: number, capacity: number): number {
  return base * (QC.priceHigh - (QC.priceSlope * stock) / capacity);
}

/** Whole credits the player pays to buy `qty` from a port holding `stock`. */
export function buyCost(base: number, stock: number, capacity: number, qty: number): number {
  const integral = QC.priceHigh * qty - (QC.priceSlope * (stock * qty - (qty * qty) / 2)) / capacity;
  return Math.ceil(QC.portSellMargin * base * integral);
}

/** Whole credits the player receives for selling `qty` to a port holding `stock`. */
export function sellProceeds(base: number, stock: number, capacity: number, qty: number): number {
  const integral = QC.priceHigh * qty - (QC.priceSlope * (stock * qty + (qty * qty) / 2)) / capacity;
  return Math.floor(QC.portBuyMargin * base * integral);
}

/** Does a port with this pattern SELL commodity `index` to players? */
export function portSells(pattern: string, index: number): boolean {
  const c = pattern[index];
  return c === "S" || c === "N";
}

/** Does a port with this pattern BUY commodity `index` from players? */
export function portBuys(pattern: string, index: number): boolean {
  const c = pattern[index];
  return c === "B" || c === "N";
}

/** The stock a port drifts toward, for one pattern letter. */
export function targetStock(letter: string, capacity: number): number {
  const fraction = letter === "S" ? QC.sellTarget : letter === "B" ? QC.buyTarget : QC.neutralTarget;
  return Math.round(capacity * fraction);
}

/** A port's opening stock for one pattern letter, with a small random spread. */
export function openingStock(letter: string, capacity: number, rng: () => number): number {
  const spread = 1 + (rng() * 2 - 1) * QC.openingSpread;
  return Math.max(0, Math.min(capacity, Math.round(targetStock(letter, capacity) * spread)));
}

/** Stock after `days` whole days of drifting toward its target. */
export function regenerate(stock: number, target: number, days: number): number {
  if (days <= 0) return stock;
  const remaining = Math.pow(QC.regenRetain, Math.min(days, 365));
  return Math.round(target + (stock - target) * remaining);
}

/** The most units (up to `limit`) that can be bought for `credits`. */
export function maxAffordable(
  base: number,
  stock: number,
  capacity: number,
  credits: number,
  limit: number
): number {
  for (let q = Math.min(limit, stock); q >= 1; q--) {
    if (buyCost(base, stock, capacity, q) <= credits) return q;
  }
  return 0;
}
