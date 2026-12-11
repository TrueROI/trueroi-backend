"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.calculateNetProfit = calculateNetProfit;
exports.aggregateNetProfit = aggregateNetProfit;
function toCents(amount) {
    if (amount == null)
        return 0;
    return Math.round(parseFloat(String(amount)) * 100);
}
// Net = Adjusted Revenue - Fees - Shipping Cost - COGS - Tax
// COGS and tax are inputs/defaults, not hard-coded, so any shop
// can use this whether or not they've entered product costs.
function calculateNetProfit(input) {
    const revenueCents = toCents(input.adjustedRevenue);
    const feesCents = toCents(input.totalFees);
    const shippingCents = toCents(input.shippingCost);
    const cogsCents = toCents(input.cogs);
    const taxCents = toCents(input.tax);
    const netCents = revenueCents - feesCents - shippingCents - cogsCents - taxCents;
    return {
        netProfit: netCents / 100,
        cogs: cogsCents / 100,
        taxAdjustment: taxCents / 100,
    };
}
// Aggregated net profit per day / week / month, from stored orders.
// Computed from the per-order netProfit so the totals always match.
function aggregateNetProfit(orders, period) {
    const buckets = new Map();
    for (const order of orders) {
        const date = new Date(order.createdAt);
        let key;
        if (period === "month") {
            key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
        }
        else if (period === "week") {
            const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
            const day = d.getUTCDay() || 7;
            d.setUTCDate(d.getUTCDate() - day + 1); // Monday of that week
            key = d.toISOString().slice(0, 10);
        }
        else {
            key = date.toISOString().slice(0, 10);
        }
        buckets.set(key, (buckets.get(key) ?? 0) + toCents(order.netProfit));
    }
    return [...buckets.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([periodStart, cents]) => ({
        periodStart,
        netProfit: cents / 100,
    }));
}
