"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.detectLeaks = detectLeaks;
exports.summarizeLeaks = summarizeLeaks;
// Generic leak detector — thresholds are parameters, not hard-coded
// to any one shop, so different merchants can tune them later.
function detectLeaks(order, options = {}) {
    const abnormalDiscountRate = options.abnormalDiscountRate ?? 0.3; // 30%
    const flags = [];
    const netProfit = order.netProfit == null ? null : Number(order.netProfit);
    const shippingCost = order.shippingCost == null ? null : Number(order.shippingCost);
    const totalFees = order.totalFees == null ? null : Number(order.totalFees);
    const cogs = order.cogs == null ? null : Number(order.cogs);
    const subtotal = Number(order.subtotal ?? 0);
    const totalDiscounts = Number(order.totalDiscounts ?? 0);
    if (netProfit != null && netProfit < 0)
        flags.push("NEGATIVE_NET");
    if (shippingCost == null)
        flags.push("MISSING_SHIPPING_COST");
    if (totalFees == null || totalFees === 0)
        flags.push("MISSING_FEES");
    if (cogs == null || cogs === 0)
        flags.push("MISSING_COGS");
    if (subtotal > 0 && totalDiscounts / subtotal > abnormalDiscountRate) {
        flags.push("ABNORMAL_DISCOUNT");
    }
    return {
        leakFlags: flags,
        hasLeak: flags.length > 0,
    };
}
function summarizeLeaks(orders) {
    const counts = {};
    let ordersWithLeaks = 0;
    let negativeNetTotal = 0;
    for (const order of orders) {
        const { leakFlags, hasLeak } = detectLeaks(order);
        if (hasLeak)
            ordersWithLeaks++;
        for (const flag of leakFlags) {
            counts[flag] = (counts[flag] ?? 0) + 1;
        }
        const net = Number(order.netProfit ?? 0);
        if (net < 0)
            negativeNetTotal += net;
    }
    return {
        totalOrders: orders.length,
        ordersWithLeaks,
        counts,
        negativeNetTotal: Math.round(negativeNetTotal * 100) / 100,
    };
}
