# TrueROI Backend API

Base URL (production): `https://trueroi-backend-production.up.railway.app`

All routes currently resolve the shop via `prisma.shop.findFirst()` (single-shop Phase 3 behavior). Authentication / multi-tenant shop resolution is scheduled after Phase 3 — see "Known gaps" at the bottom.

Shopify access tokens expire after 1 hour. Routes that call Shopify directly (`test-orders`, `store-orders`, `order-fees`, billing routes) may fail with an invalid-token error if the token is stale; `GET /shopify/test-orders` refreshes the token and retries, so hit it first to refresh before testing other Shopify-calling routes.

## Health

### GET /
Returns a plain-text "backend running" message.

### GET /health
Returns 200 OK when the server is up.

### GET /health/db
Checks database connectivity.

## Shopify connection

### GET /shopify/install?shop={shop}.myshopify.com
Starts Shopify OAuth install. Scopes: `read_orders,read_products,read_inventory,read_product_listings` (plus legacy `read_shop`, which is not a standalone scope).

### GET /shopify/callback
OAuth callback. Exchanges the code for an **expiring** offline token (form-encoded `expiring=1`), deletes old tokens for the shop, and saves the new access token + refresh token. Currently attaches the shop to a seeded default user (multi-tenant fix pending).

### GET /shopify/test
Pulls shop info from Shopify (`/shop.json`). 200 = auth works.

### GET /shopify/test-orders
Pulls orders (`/orders.json?limit=10&status=any`). Has refresh-and-retry on token expiry; use it to refresh the saved token before other Shopify-calling routes.

### GET /shopify/products
Pulls products from Shopify. Note: currently filters for the dev store domain (multi-tenant fix pending).

### GET /shopify/store-shop
Pulls and stores shop info in the database.

### GET /shopify/store-products
Pulls and stores products in the database.

### GET /shopify/store-orders
Pulls orders, runs revenue/shipping/profit calculation, upserts orders and line items. Preserves stored `totalFees`, `shippingCost`, and `cogs` on re-sync so real fees/COGS are not reset to $0. Returns `Orders saved`.

## Profit engine

### GET /shopify/order-fees?orderId={shopifyOrderId}
Fetches transaction fees via Admin GraphQL `OrderTransaction.fees` (2026-04; fees only exist for Shopify Payments transactions — manual orders correctly return $0). Saves `totalFees`/`appFees`/`marketplaceFees` and recalculates `netProfit`. Returns fees, net profit, currency, and raw transactions.

### GET /shopify/profit-summary?period=day|week|month
Aggregated net profit per period from stored orders. Returns `{ period, summary: [{ periodStart, netProfit }] }`.

### GET /shopify/leak-summary
Runs leak detection over stored orders, saves `leakFlags`/`hasLeak` per order, returns `{ totalOrders, ordersWithLeaks, counts, negativeNetTotal }`. Flags: `NEGATIVE_NET`, `MISSING_SHIPPING_COST`, `MISSING_FEES`, `MISSING_COGS`, `ABNORMAL_DISCOUNT` (>30% of subtotal by default).

### GET /shopify/metrics
Aggregate metrics: total revenue/fees/shipping/net, average order value, profit per product (order net allocated across line items by revenue share), profit per customer, profit per day/week/month. Saves an `AggregateMetric` snapshot on recalculation. 60-second in-memory cache; response includes `cached: true|false`.

## Dashboard APIs (section 6)

### GET /shopify/dashboard?page=1&limit=20
One-call dashboard payload: aggregated `metrics`, `leaks` summary, `profitEngine` results, `charts` (profitPerDay/Week/Month + leakCounts), `lastSync` timestamp, paginated `recentOrders`, and `pagination`. `limit` max 100. 60-second in-memory cache keyed by shop+page+limit; response includes `cached`.

### GET /shopify/orders
Fully processed orders with `raw` values, `processed` values (adjusted revenue, fees, shipping cost, COGS, tax, net profit), fresh `leakFlags`/`hasLeak`, and line items.

Query params:
- `from`, `to` — date range (ISO dates) on order creation
- `product` — product ID, or title substring (case-insensitive)
- `leak` — leak flag, e.g. `MISSING_COGS`
- `sort` — `date_desc` (default), `date_asc`, `profit_desc`, `profit_asc`, `revenue_desc`, `revenue_asc`
- `page`, `limit` — pagination, `limit` max 100

Returns `{ orders, pagination, filters }`.

### GET /shopify/profile
Returns `user` account info, connected `shop`, `subscription` (plan + status), `usage` (ordersThisMonth, totalOrders, totalProducts, per-plan limits, remainingOrdersThisMonth), and `settings` (timezone, currency). Plan limits: free 100, pro 1000, scale 10000 orders/month. Note: the user is currently the seeded default user until real signup/login lands.

### POST /shopify/billing/create
Body: `{ "plan": "pro" | "scale" }`. Creates a Shopify Billing subscription (placeholder prices: pro $29, scale $79, every 30 days) and returns `{ confirmationUrl, subscription }`. The merchant approves at `confirmationUrl` in Shopify admin. Saves plan + `subscriptionStatus: "pending"` + subscription ID. Test charges are on unless `BILLING_TEST=false`.

### GET /shopify/billing/status
Queries Shopify `currentAppInstallation.activeSubscriptions`, syncs plan status/subscription ID/current period end to the DB, returns `{ plan, status, subscriptionId, currentPeriodEnd, activeSubscription }`.

### POST /shopify/billing/cancel
Cancels the stored subscription via `appSubscriptionCancel`, resets the user to `plan: "free"`, `subscriptionStatus: "cancelled"`. Returns `{ cancelled: true, subscription }`.

### POST /shopify/billing/register-webhook
Registers the `APP_SUBSCRIPTIONS_UPDATE` webhook with Shopify pointing at `/shopify/webhooks/app-subscriptions-update`. Run once per shop.

### POST /shopify/webhooks/app-subscriptions-update
Shopify webhook receiver for subscription changes. Logs the payload and updates the matching user's `subscriptionStatus` (and resets plan to free on cancelled/expired). HMAC verification still to be added before launch.

## Error handling
All routes are wrapped in try/catch and return 500 with a plain message on failure; missing shop/token returns 404; invalid input (unknown plan, no subscription to cancel) returns 400.

## Known gaps (post-Phase-3)
- **Authentication**: endpoints have no logged-in user → shop check yet; shop resolution is `findFirst()`. This is the multi-tenant work scheduled after Phase 3, along with replacing the seeded default user and removing the dev-store filter in `/shopify/products`.
- Webhook HMAC verification not yet implemented.
- Billing prices and plan limits are placeholders.
- Several profit-engine branches are code-covered but not live-tested with non-zero data (refunds, discounts, gift cards, Shopify Payments fees, free shipping, real COGS/tax), because the dev test order is $49.95 with $0 for all of those.
