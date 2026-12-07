"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.calculateRevenue = calculateRevenue;
// Shopify amounts come back as strings like "49.95" — parse to cents
// so we don't get float math errors like 49.95 - 10 = 39.949999
function toCents(amount) {
    if (amount == null)
        return 0;
    return Math.round(parseFloat(String(amount)) * 100);
}
function calculateRevenue(order) {
    const rawRevenueCents = toCents(order.total_price);
    const adjustedRevenueCents = toCents(order.current_total_price ?? order.total_price);
    const refundsCents = (order.refunds ?? []).reduce((sum, refund) => {
        const txTotal = (refund.transactions ?? []).reduce((t, tx) => t + toCents(tx.amount), 0);
        return sum + txTotal;
    }, 0);
    const giftCardCents = (order.line_items ?? [])
        .filter((item) => item.gift_card)
        .reduce((sum, item) => sum + toCents(item.price) * (item.quantity ?? 1), 0);
    return {
        rawRevenue: rawRevenueCents / 100,
        adjustedRevenue: adjustedRevenueCents / 100,
        subtotal: toCents(order.subtotal_price) / 100,
        discounts: toCents(order.total_discounts) / 100,
        refunds: refundsCents / 100,
        tax: toCents(order.total_tax) / 100,
        shipping: toCents(order.total_shipping_price_set?.shop_money?.amount) / 100,
        tip: toCents(order.total_tip_received) / 100,
        giftCards: giftCardCents / 100,
        currency: order.currency ?? order.presentment_currency ?? "USD",
        financialStatus: order.financial_status,
    };
}
