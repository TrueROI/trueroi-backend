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
    // Profit per product: allocate each order's net profit across its
    // line items by revenue share, so product totals sum to total net.
    const byProduct = new Map();
    for (const o of orders) {
        const items = o.lineItems ?? [];
        const orderRevenueCents = items.reduce((s, item) => s + toCents(item.price) * (item.quantity ?? 1) - toCents(item.totalDiscount), 0);
        for (const item of items) {
            const itemRevenueCents = toCents(item.price) * (item.quantity ?? 1) - toCents(item.totalDiscount);
            const share = orderRevenueCents > 0 ? itemRevenueCents / orderRevenueCents : 0;
            const allocatedCents = Math.round(toCents(o.netProfit) * share);
            const key = item.productId ?? item.title ?? "unknown";
            const existing = byProduct.get(key);
            if (existing) {
                existing.cents += allocatedCents;
            }
            else {
                byProduct.set(key, { productId: key, title: item.title ?? null, cents: allocatedCents });
            }
        }
    }
    return {
        totalOrders: orders.length,
        totalRevenue: dollars(totalRevenueCents),
        totalFees: dollars(totalFeesCents),
        totalShipping: dollars(totalShippingCents),
        totalNet: dollars(totalNetCents),
        averageOrderValue: dollars(averageOrderValueCents),
        profitPerProduct: [...byProduct.values()].map((p) => ({
            productId: p.productId,
            title: p.title,
            netProfit: dollars(p.cents),
        })),
        profitPerCustomer: [...byCustomer.entries()].map(([email, cents]) => ({
            email,
            netProfit: dollars(cents),
        })),
        profitPerDay: (0, profit_1.aggregateNetProfit)(orders, "day"),
        profitPerWeek: (0, profit_1.aggregateNetProfit)(orders, "week"),
        profitPerMonth: (0, profit_1.aggregateNetProfit)(orders, "month"),
    };
}
