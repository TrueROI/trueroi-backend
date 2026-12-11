"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.aggregateMetrics = aggregateMetrics;
const profit_1 = require("./profit");
function toCents(amount) {
    if (amount == null)
        return 0;
    return Math.round(parseFloat(String(amount)) * 100);
}
const dollars = (cents) => cents / 100;
// Generic aggregate metrics from stored orders — no shop-specific
// numbers, everything is summed from whatever orders exist.
function aggregateMetrics(orders) {
    const totalRevenueCents = orders.reduce((s, o) => s + toCents(o.adjustedRevenue), 0);
    const totalFeesCents = orders.reduce((s, o) => s + toCents(o.totalFees), 0);
    const totalShippingCents = orders.reduce((s, o) => s + toCents(o.shippingCost), 0);
    const totalNetCents = orders.reduce((s, o) => s + toCents(o.netProfit), 0);
    const averageOrderValueCents = orders.length > 0 ? Math.round(totalRevenueCents / orders.length) : 0;
    // Profit per customer, grouped by email. Orders with no email
    // (like a manual draft order) go in an "unknown" bucket.
    const byCustomer = new Map();
    for (const o of orders) {
        const key = o.email && o.email.trim() !== "" ? o.email : "unknown";
        byCustomer.set(key, (byCustomer.get(key) ?? 0) + toCents(o.netProfit));
    }
    return {
        totalOrders: orders.length,
        totalRevenue: dollars(totalRevenueCents),
        totalFees: dollars(totalFeesCents),
        totalShipping: dollars(totalShippingCents),
        totalNet: dollars(totalNetCents),
        averageOrderValue: dollars(averageOrderValueCents),
        profitPerProduct: [],
        profitPerCustomer: [...byCustomer.entries()].map(([email, cents]) => ({
            email,
            netProfit: dollars(cents),
        })),
        profitPerDay: (0, profit_1.aggregateNetProfit)(orders, "day"),
        profitPerWeek: (0, profit_1.aggregateNetProfit)(orders, "week"),
        profitPerMonth: (0, profit_1.aggregateNetProfit)(orders, "month"),
    };
}
