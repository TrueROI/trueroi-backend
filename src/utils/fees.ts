function toCents(amount: string | number | null | undefined): number {
  if (amount == null) return 0;
  return Math.round(parseFloat(String(amount)) * 100);
}

// Generic fee parser — reads whatever fees Shopify sends back.
// Shopify Payments fees show up in transactions[].fees[].
// App / marketplace fees aren't in Shopify's order data, so they
// come in as inputs (default 0) instead of being hard-coded.
export function calculateFees(
  transactions: any[],
  appFees: number = 0,
  marketplaceFees: number = 0
) {
  const gatewayFeesCents = (transactions ?? [])
    .filter((tx: any) => tx.status === "SUCCESS" && (tx.kind === "SALE" || tx.kind === "CAPTURE"))
    .flatMap((tx: any) => tx.fees ?? [])
    .reduce((sum: number, fee: any) => sum + toCents(fee.amount?.amount), 0);

  const appFeesCents = toCents(appFees);
  const marketplaceFeesCents = toCents(marketplaceFees);
  const totalFeesCents = gatewayFeesCents + appFeesCents + marketplaceFeesCents;

  return {
    gatewayFees: gatewayFeesCents / 100,
    appFees: appFeesCents / 100,
    marketplaceFees: marketplaceFeesCents / 100,
    totalFees: totalFeesCents / 100,
    currency: (transactions ?? [])
      .flatMap((tx: any) => tx.fees ?? [])[0]?.amount?.currencyCode ?? null,
  };
}