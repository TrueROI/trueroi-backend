"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.calculateShipping = calculateShipping;
function toCents(amount) {
    if (amount == null)
        return 0;
    return Math.round(parseFloat(String(amount)) * 100);
}
// Generic shipping parser.
// - shippingCharged: what the customer paid, from Shopify shipping_lines
// - shippingCost: what it cost the merchant, from a fulfillment provider
//   if there is one. Shopify's order JSON doesn't contain that, so it
//   comes in as an input (default: same as charged, so profit isn't
//   silently overstated) instead of being hard-coded.
// - isFreeShipping: a shipping line exists but the customer paid $0,
//   or a discount covered the full shipping price.
function calculateShipping(order, fulfillmentShippingCost) {
    const shippingLines = order.shipping_lines ?? [];
    const chargedCents = shippingLines.length > 0
        ? shippingLines.reduce((sum, line) => sum + toCents(line.discounted_price ?? line.price), 0)
        : toCents(order.total_shipping_price_set?.shop_money?.amount);
    const originalCents = shippingLines.reduce((sum, line) => sum + toCents(line.price), 0);
    const isFreeShipping = shippingLines.length > 0 && chargedCents === 0 && originalCents >= 0;
    const costCents = fulfillmentShippingCost != null
        ? toCents(fulfillmentShippingCost)
        : chargedCents;
    return {
        shippingCharged: chargedCents / 100,
        shippingCost: costCents / 100,
        isFreeShipping,
        currency: order.currency ?? order.presentment_currency ?? null,
    };
}
