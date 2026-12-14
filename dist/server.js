"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
console.log("RUNNING SERVER.TS VERSION: 2026-09-26");
console.log("SERVER STARTING...");
const metrics_1 = require("./utils/metrics");
const leaks_1 = require("./utils/leaks");
const profit_1 = require("./utils/profit");
const shipping_1 = require("./utils/shipping");
const fees_1 = require("./utils/fees");
const revenue_1 = require("./utils/revenue");
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const index_1 = __importDefault(require("./routes/index"));
const db_1 = __importDefault(require("./utils/db"));
const shopifyClient_1 = require("./utils/shopifyClient");
const app = (0, express_1.default)();
app.use((0, cors_1.default)());
app.use(express_1.default.json());
// -----------------------------
// BASIC HEALTH ROUTES
// -----------------------------
app.get("/", (req, res) => {
    res.send("Backend is running!");
});
app.get("/health", (req, res) => {
    res.json({
        status: "ok",
        timestamp: new Date().toISOString()
    });
});
app.get("/health/db", async (req, res) => {
    try {
        await db_1.default.$queryRaw `SELECT 1`;
        res.json({ status: "ok", db: "connected" });
    }
    catch (err) {
        if (err instanceof Error) {
            console.error("DB health error:", err.message);
        }
        else {
            console.error("DB health error:", err);
        }
        res.status(500).json({ status: "error", db: "disconnected" });
    }
});
// -----------------------------
// SHOPIFY OAUTH ROUTES
// -----------------------------
// 1. START OAUTH FLOW
app.get("/shopify/install", (req, res) => {
    const shop = req.query.shop;
    if (!shop)
        return res.status(400).send("Missing shop parameter");
    const clientId = process.env.SHOPIFY_API_KEY;
    const redirectUri = "https://trueroi-backend-production.up.railway.app/shopify/callback";
    const installUrl = `https://${shop}/admin/oauth/authorize?client_id=${clientId}&scope=read_orders,read_products,read_shop,read_inventory,read_product_listings&redirect_uri=${redirectUri}&grant_options[]=offline
`;
    res.redirect(installUrl);
});
// 2. FINISH OAUTH FLOW
app.get("/shopify/callback", async (req, res) => {
    console.log("FULL CALLBACK QUERY:", req.query);
    const shopDomain = req.query.shop;
    const code = req.query.code;
    if (!code) {
        console.log("Ignoring callback without code (Shopify background request)");
        return res.send("OK");
    }
    if (!shopDomain) {
        return res.status(400).send("Missing shop parameter");
    }
    console.log("Saving shop + token now...");
    const clientId = process.env.SHOPIFY_API_KEY;
    const clientSecret = process.env.SHOPIFY_API_SECRET;
    const tokenUrl = `https://${shopDomain}/admin/oauth/access_token`;
    try {
        const response = await fetch(tokenUrl, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                client_id: clientId,
                client_secret: clientSecret,
                code,
                expiring: "1",
            }).toString(),
        });
        const text = await response.text();
        console.log("Shopify token response:", text);
        let data;
        try {
            data = JSON.parse(text);
        }
        catch {
            return res.status(500).send("Shopify returned an HTML error:\n\n" + text);
        }
        const accessToken = data.access_token;
        const refreshToken = data.refresh_token;
        const expiresIn = data.expires_in;
        const refreshTokenExpiresIn = data.refresh_token_expires_in;
        console.log("Access token:", accessToken);
        console.log("Refresh token:", refreshToken);
        const DEFAULT_USER_ID = "4dc12f02-bf5d-4690-a609-c6806711d57c";
        let shopRecord = await db_1.default.shop.findUnique({
            where: { domain: shopDomain }
        });
        if (!shopRecord) {
            shopRecord = await db_1.default.shop.create({
                data: {
                    name: shopDomain.replace(".myshopify.com", ""),
                    domain: shopDomain,
                    userId: DEFAULT_USER_ID
                }
            });
            console.log("Created new shop:", shopRecord.id);
        }
        // ⭐ Save both access + refresh tokens
        // Delete any old tokens for this shop first, so /shopify/test doesn't keep picking the dead one
        await db_1.default.token.deleteMany({
            where: { shopId: shopRecord.id }
        });
        await db_1.default.token.create({
            data: {
                type: "access",
                value: accessToken,
                refreshToken: refreshToken,
                expiresIn: expiresIn,
                refreshTokenExpiresIn: refreshTokenExpiresIn,
                userId: DEFAULT_USER_ID,
                shopId: shopRecord.id
            }
        });
        console.log("Saved Shopify token for shop:", shopRecord.domain);
        res.send("App installed successfully");
    }
    catch (err) {
        if (err instanceof Error) {
            console.error("Callback error:", err.message);
        }
        else {
            console.error("Callback error:", err);
        }
        res.status(500).send("Internal server error");
    }
});
async function refreshShopifyToken(shopDomain, token) {
    if (!token.refreshToken)
        throw new Error("No refresh token saved — reinstall to get one");
    const response = await fetch(`https://${shopDomain}/admin/oauth/access_token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
            grant_type: "refresh_token",
            client_id: process.env.SHOPIFY_API_KEY,
            client_secret: process.env.SHOPIFY_API_SECRET,
            refresh_token: token.refreshToken,
        }).toString(),
    });
    const text = await response.text();
    console.log("Shopify refresh response:", text);
    if (!response.ok)
        throw new Error("Token refresh failed: " + text);
    const data = JSON.parse(text);
    await db_1.default.token.update({
        where: { id: token.id },
        data: {
            value: data.access_token,
            refreshToken: data.refresh_token ?? token.refreshToken,
            expiresIn: data.expires_in,
            refreshTokenExpiresIn: data.refresh_token_expires_in,
        },
    });
    return data.access_token;
}
// -----------------------------
// ⭐ SHOPIFY API TEST ROUTE
// -----------------------------
app.get("/shopify/test", async (req, res) => {
    try {
        const shop = await db_1.default.shop.findFirst();
        if (!shop)
            return res.status(404).send("No shop found");
        const token = await db_1.default.token.findFirst({
            where: { shopId: shop.id },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }]
        });
        // ⭐ FIX: combined guard
        if (!token || !token.value) {
            console.log("❌ Token missing or invalid");
            return res.status(404).send("Token missing");
        }
        const shopify = new shopifyClient_1.ShopifyClient(shop.domain, token.value);
        console.log(`[AUDIT] ${new Date().toISOString()} - accessed customer data for shop ${shop.domain}`);
        const data = await shopify.get("/shop.json");
        console.log("Shopify API response:", data);
        res.json(data);
    }
    catch (err) {
        if (err instanceof Error) {
            console.error("Shopify API error:", err.message);
        }
        else {
            console.error("Shopify API error:", err);
        }
        res.status(500).send("Error calling Shopify API");
    }
});
app.get("/shopify/test-orders", async (req, res) => {
    try {
        const shop = await db_1.default.shop.findFirst();
        if (!shop)
            return res.status(404).send("No shop found");
        const token = await db_1.default.token.findFirst({ where: { shopId: shop.id } });
        if (!token || !token.value)
            return res.status(404).send("No token found");
        let shopify = new shopifyClient_1.ShopifyClient(shop.domain, token.value);
        let data;
        try {
            data = await shopify.get("/orders.json?limit=10&status=any");
        }
        catch (err) {
            console.log("First orders call failed, refreshing token and retrying once...", err);
            const freshToken = await refreshShopifyToken(shop.domain, token);
            shopify = new shopifyClient_1.ShopifyClient(shop.domain, freshToken);
            data = await shopify.get("/orders.json?limit=10&status=any");
        }
        console.log("Shopify orders response:", data);
        res.json(data);
    }
    catch (err) {
        console.error("Shopify orders error:", err);
        res.status(500).send("Error calling Shopify API");
    }
});
app.get("/shopify/order-fees", async (req, res) => {
    try {
        const orderId = req.query.orderId;
        if (!orderId)
            return res.status(400).send("Missing orderId parameter");
        const shop = await db_1.default.shop.findFirst();
        if (!shop)
            return res.status(404).send("No shop found");
        const token = await db_1.default.token.findFirst({
            where: { shopId: shop.id },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }]
        });
        if (!token || !token.value)
            return res.status(404).send("No token found");
        const query = `
      query OrderFees($id: ID!) {
        order(id: $id) {
          name
          transactions {
            kind
            status
            gateway
            fees {
              amount { amount currencyCode }
              flatFee { amount currencyCode }
              rate
              type
            }
          }
        }
      }
    `;
        const response = await fetch(`https://${shop.domain}/admin/api/2026-04/graphql.json`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-Shopify-Access-Token": token.value,
            },
            body: JSON.stringify({
                query,
                variables: { id: `gid://shopify/Order/${orderId}` },
            }),
        });
        const text = await response.text();
        console.log("Shopify GraphQL fees response:", text);
        if (!response.ok)
            return res.status(500).send("GraphQL fees call failed: " + text);
        const data = JSON.parse(text);
        if (data.errors)
            return res.status(500).json(data);
        const transactions = data.data?.order?.transactions ?? [];
        const fees = (0, fees_1.calculateFees)(transactions);
        // Recalculate net profit now that fees are known, using the
        // revenue / shipping / COGS / tax already stored on the order.
        const existingOrder = await db_1.default.order.findUnique({
            where: { shopifyId: orderId },
        });
        let netProfit = null;
        if (existingOrder) {
            const profit = (0, profit_1.calculateNetProfit)({
                adjustedRevenue: Number(existingOrder.adjustedRevenue ?? 0),
                totalFees: fees.totalFees,
                shippingCost: Number(existingOrder.shippingCost ?? 0),
                cogs: Number(existingOrder.cogs ?? 0),
                tax: Number(existingOrder.taxAdjustment ?? existingOrder.totalTax ?? 0),
            });
            netProfit = profit.netProfit;
            await db_1.default.order.update({
                where: { shopifyId: orderId },
                data: {
                    totalFees: fees.totalFees,
                    appFees: fees.appFees,
                    marketplaceFees: fees.marketplaceFees,
                    netProfit: profit.netProfit,
                },
            });
        }
        res.json({
            order: data.data?.order?.name,
            totalFees: fees.totalFees,
            gatewayFees: fees.gatewayFees,
            appFees: fees.appFees,
            marketplaceFees: fees.marketplaceFees,
            netProfit,
            currency: fees.currency ?? "USD",
            transactions,
        });
    }
    catch (err) {
        console.error("Shopify GraphQL fees error:", err);
        res.status(500).send("Error calling Shopify API");
    }
});
app.get("/shopify/profit-summary", async (req, res) => {
    try {
        const period = req.query.period || "day";
        if (!["day", "week", "month"].includes(period)) {
            return res.status(400).send("period must be day, week, or month");
        }
        const shop = await db_1.default.shop.findFirst();
        if (!shop)
            return res.status(404).send("No shop found");
        const orders = await db_1.default.order.findMany({
            where: { shopId: shop.id },
            select: { createdAt: true, netProfit: true },
            orderBy: { createdAt: "asc" },
        });
        const summary = (0, profit_1.aggregateNetProfit)(orders, period);
        res.json({ period, summary });
    }
    catch (err) {
        console.error("Profit summary error:", err);
        res.status(500).send("Error calculating profit summary");
    }
});
app.get("/shopify/leak-summary", async (req, res) => {
    try {
        const shop = await db_1.default.shop.findFirst();
        if (!shop)
            return res.status(404).send("No shop found");
        const orders = await db_1.default.order.findMany({
            where: { shopId: shop.id },
            orderBy: { createdAt: "asc" },
        });
        for (const order of orders) {
            const { leakFlags, hasLeak } = (0, leaks_1.detectLeaks)(order);
            await db_1.default.order.update({
                where: { id: order.id },
                data: { leakFlags, hasLeak },
            });
        }
        const summary = (0, leaks_1.summarizeLeaks)(orders);
        res.json(summary);
    }
    catch (err) {
        console.error("Leak summary error:", err);
        res.status(500).send("Error calculating leak summary");
    }
});
let metricsCache = null;
app.get("/shopify/metrics", async (req, res) => {
    try {
        const shop = await db_1.default.shop.findFirst();
        if (!shop)
            return res.status(404).send("No shop found");
        if (metricsCache && metricsCache.shopId === shop.id && metricsCache.expiresAt > Date.now()) {
            return res.json({ cached: true, ...metricsCache.data });
        }
        const orders = await db_1.default.order.findMany({
            where: { shopId: shop.id },
            include: { lineItems: true },
            orderBy: { createdAt: "asc" },
        });
        const data = (0, metrics_1.aggregateMetrics)(orders);
        await db_1.default.aggregateMetric.create({
            data: {
                shopId: shop.id,
                totalOrders: data.totalOrders,
                totalRevenue: data.totalRevenue,
                totalFees: data.totalFees,
                totalShipping: data.totalShipping,
                totalNet: data.totalNet,
                averageOrderValue: data.averageOrderValue,
            },
        });
        metricsCache = { shopId: shop.id, data, expiresAt: Date.now() + 60000 };
        res.json({ cached: false, ...data });
    }
    catch (err) {
        console.error("Metrics error:", err);
        res.status(500).send("Error calculating metrics");
    }
});
let dashboardCache = null;
app.get("/shopify/dashboard", async (req, res) => {
    try {
        const shop = await db_1.default.shop.findFirst();
        if (!shop)
            return res.status(404).send("Shop not found");
        const page = Math.max(1, parseInt(String(req.query.page ?? "1"), 10) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit ?? "20"), 10) || 20));
        const cacheKey = `${shop.id}:${page}:${limit}`;
        if (dashboardCache && dashboardCache.key === cacheKey && dashboardCache.expiresAt > Date.now()) {
            return res.json({ cached: true, ...dashboardCache.data });
        }
        const orders = await db_1.default.order.findMany({
            where: { shopId: shop.id },
            include: { lineItems: true },
            orderBy: { createdAt: "desc" },
        });
        // Aggregated metrics (5.6)
        const metrics = (0, metrics_1.aggregateMetrics)(orders);
        // Leak detection summary (5.5)
        const ordersWithFlags = orders.map((o) => ({ ...o, ...(0, leaks_1.detectLeaks)(o) }));
        const leaks = (0, leaks_1.summarizeLeaks)(ordersWithFlags);
        // Profit engine results (5.4)
        const profitEngine = {
            totalRevenue: metrics.totalRevenue,
            totalFees: metrics.totalFees,
            totalShipping: metrics.totalShipping,
            totalNet: metrics.totalNet,
            averageOrderValue: metrics.averageOrderValue,
            profitPerProduct: metrics.profitPerProduct,
            profitPerCustomer: metrics.profitPerCustomer,
        };
        // Charts-ready data: arrays of { periodStart, netProfit } + leak counts
        const charts = {
            profitPerDay: (0, profit_1.aggregateNetProfit)(orders, "day"),
            profitPerWeek: (0, profit_1.aggregateNetProfit)(orders, "week"),
            profitPerMonth: (0, profit_1.aggregateNetProfit)(orders, "month"),
            leakCounts: Object.entries(leaks.counts).map(([flag, count]) => ({ flag, count })),
        };
        // Last sync = most recently updated order row
        const lastSync = orders.length
            ? new Date(Math.max(...orders.map((o) => new Date(o.updatedAt).getTime()))).toISOString()
            : null;
        // Pagination over the order list (metrics above always cover ALL orders)
        const totalOrders = orders.length;
        const totalPages = Math.max(1, Math.ceil(totalOrders / limit));
        const recentOrders = orders.slice((page - 1) * limit, page * limit).map((o) => ({
            id: o.shopifyId,
            name: o.name,
            email: o.email,
            currency: o.currency,
            financialStatus: o.financialStatus,
            adjustedRevenue: Number(o.adjustedRevenue ?? 0),
            totalFees: Number(o.totalFees ?? 0),
            shippingCost: Number(o.shippingCost ?? 0),
            cogs: Number(o.cogs ?? 0),
            netProfit: Number(o.netProfit ?? 0),
            hasLeak: o.hasLeak ?? false,
            leakFlags: o.leakFlags ?? [],
            createdAt: o.createdAt,
        }));
        const data = {
            shop: { domain: shop.domain, name: shop.name },
            metrics,
            leaks,
            profitEngine,
            charts,
            lastSync,
            recentOrders,
            pagination: { page, limit, totalOrders, totalPages },
        };
        dashboardCache = { key: cacheKey, expiresAt: Date.now() + 60000, data };
        res.json({ cached: false, ...data });
    }
    catch (err) {
        console.error(err);
        res.status(500).send("Error loading dashboard");
    }
});
app.get("/shopify/orders", async (req, res) => {
    try {
        const shop = await db_1.default.shop.findFirst();
        if (!shop)
            return res.status(404).send("Shop not found");
        const page = Math.max(1, parseInt(String(req.query.page ?? "1"), 10) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit ?? "20"), 10) || 20));
        const sort = String(req.query.sort ?? "date_desc");
        const leak = req.query.leak ? String(req.query.leak) : null;
        const product = req.query.product ? String(req.query.product) : null;
        const from = req.query.from ? new Date(String(req.query.from)) : null;
        const to = req.query.to ? new Date(String(req.query.to)) : null;
        const orders = await db_1.default.order.findMany({
            where: {
                shopId: shop.id,
                ...(from || to
                    ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
                    : {}),
                ...(product
                    ? {
                        lineItems: {
                            some: {
                                OR: [
                                    { productId: product },
                                    { title: { contains: product, mode: "insensitive" } },
                                ],
                            },
                        },
                    }
                    : {}),
            },
            include: { lineItems: true },
        });
        // Fully processed orders: raw Shopify values + processed profit values + leak flags
        let processed = orders.map((o) => {
            const { leakFlags, hasLeak } = (0, leaks_1.detectLeaks)(o);
            return {
                id: o.shopifyId,
                name: o.name,
                email: o.email,
                currency: o.currency,
                financialStatus: o.financialStatus,
                createdAt: o.createdAt,
                raw: {
                    totalPrice: o.totalPrice,
                    rawRevenue: Number(o.rawRevenue ?? 0),
                    subtotal: Number(o.subtotal ?? 0),
                    totalDiscounts: Number(o.totalDiscounts ?? 0),
                    totalRefunds: Number(o.totalRefunds ?? 0),
                    totalTax: Number(o.totalTax ?? 0),
                    totalShippingCharged: Number(o.totalShipping ?? 0),
                    totalTip: Number(o.totalTip ?? 0),
                    giftCardAmount: Number(o.giftCardAmount ?? 0),
                },
                processed: {
                    adjustedRevenue: Number(o.adjustedRevenue ?? 0),
                    totalFees: Number(o.totalFees ?? 0),
                    appFees: Number(o.appFees ?? 0),
                    marketplaceFees: Number(o.marketplaceFees ?? 0),
                    shippingCost: Number(o.shippingCost ?? 0),
                    isFreeShipping: o.isFreeShipping ?? false,
                    cogs: Number(o.cogs ?? 0),
                    taxAdjustment: Number(o.taxAdjustment ?? 0),
                    netProfit: Number(o.netProfit ?? 0),
                },
                leakFlags,
                hasLeak,
                lineItems: o.lineItems.map((item) => ({
                    id: item.shopifyId,
                    productId: item.productId,
                    variantId: item.variantId,
                    title: item.title,
                    quantity: item.quantity,
                    price: Number(item.price ?? 0),
                    totalDiscount: Number(item.totalDiscount ?? 0),
                    giftCard: item.giftCard ?? false,
                })),
            };
        });
        // Leak-type filter (after flags are computed fresh)
        if (leak) {
            processed = processed.filter((o) => o.leakFlags.includes(leak));
        }
        // Sorting: date_desc | date_asc | profit_desc | profit_asc | revenue_desc | revenue_asc
        const sorters = {
            date_desc: (a, b) => +new Date(b.createdAt) - +new Date(a.createdAt),
            date_asc: (a, b) => +new Date(a.createdAt) - +new Date(b.createdAt),
            profit_desc: (a, b) => b.processed.netProfit - a.processed.netProfit,
            profit_asc: (a, b) => a.processed.netProfit - b.processed.netProfit,
            revenue_desc: (a, b) => b.processed.adjustedRevenue - a.processed.adjustedRevenue,
            revenue_asc: (a, b) => a.processed.adjustedRevenue - b.processed.adjustedRevenue,
        };
        processed.sort(sorters[sort] ?? sorters.date_desc);
        const totalOrders = processed.length;
        const totalPages = Math.max(1, Math.ceil(totalOrders / limit));
        const pageOrders = processed.slice((page - 1) * limit, page * limit);
        res.json({
            orders: pageOrders,
            pagination: { page, limit, totalOrders, totalPages },
            filters: { from, to, product, leak, sort },
        });
    }
    catch (err) {
        console.error(err);
        res.status(500).send("Error loading orders");
    }
});
app.get("/shopify/profile", async (req, res) => {
    try {
        const shop = await db_1.default.shop.findFirst({ include: { user: true } });
        if (!shop)
            return res.status(404).send("Shop not found");
        const user = shop.user;
        // Usage this month
        const startOfMonth = new Date();
        startOfMonth.setUTCDate(1);
        startOfMonth.setUTCHours(0, 0, 0, 0);
        const [ordersThisMonth, totalOrders, totalProducts] = await Promise.all([
            db_1.default.order.count({ where: { shopId: shop.id, createdAt: { gte: startOfMonth } } }),
            db_1.default.order.count({ where: { shopId: shop.id } }),
            db_1.default.product.count({ where: { shopId: shop.id } }),
        ]);
        // Usage limits per plan (change these numbers whenever pricing is decided)
        const PLAN_LIMITS = {
            free: { ordersPerMonth: 100, shops: 1 },
            pro: { ordersPerMonth: 1000, shops: 3 },
            scale: { ordersPerMonth: 10000, shops: 10 },
        };
        const limits = PLAN_LIMITS[user.plan] ?? PLAN_LIMITS.free;
        res.json({
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                createdAt: user.createdAt,
            },
            shop: {
                id: shop.id,
                name: shop.name,
                domain: shop.domain,
                email: shop.email,
                connectedAt: shop.createdAt,
            },
            subscription: {
                plan: user.plan,
                status: user.subscriptionStatus,
            },
            usage: {
                ordersThisMonth,
                totalOrders,
                totalProducts,
                limits,
                remainingOrdersThisMonth: Math.max(0, limits.ordersPerMonth - ordersThisMonth),
            },
            settings: {
                timezone: user.timezone,
                currency: user.currency,
            },
        });
    }
    catch (err) {
        console.error(err);
        res.status(500).send("Error loading profile");
    }
});
// ---------- 6.4 Billing (Shopify Billing API) ----------
// Placeholder prices — change these when you decide real pricing.
const PLAN_PRICES = { pro: 29, scale: 79 };
async function shopifyGraphQL(shopDomain, tokenValue, query, variables = {}) {
    const response = await fetch(`https://${shopDomain}/admin/api/2026-04/graphql.json`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "X-Shopify-Access-Token": tokenValue,
        },
        body: JSON.stringify({ query, variables }),
    });
    const data = await response.json();
    if (!response.ok || data.errors) {
        throw new Error(`GraphQL call failed: ${JSON.stringify(data.errors ?? data)}`);
    }
    return data.data;
}
async function getShopAndToken() {
    const shop = await db_1.default.shop.findFirst({ include: { user: true } });
    if (!shop)
        return null;
    const token = await db_1.default.token.findFirst({
        where: { shopId: shop.id },
        orderBy: [{ createdAt: "desc" }],
    });
    if (!token || !token.value)
        return null;
    return { shop, tokenValue: token.value };
}
// Create billing session: returns a confirmationUrl the merchant approves in Shopify
app.post("/shopify/billing/create", async (req, res) => {
    try {
        const plan = String(req.body?.plan ?? "pro");
        const price = PLAN_PRICES[plan];
        if (!price)
            return res.status(400).json({ error: `Unknown plan: ${plan}` });
        const ctx = await getShopAndToken();
        if (!ctx)
            return res.status(404).send("Shop or token not found");
        const data = await shopifyGraphQL(ctx.shop.domain, ctx.tokenValue, `
      mutation CreateSubscription($name: String!, $returnUrl: URL!, $test: Boolean!, $amount: Decimal!) {
        appSubscriptionCreate(
          name: $name
          returnUrl: $returnUrl
          test: $test
          lineItems: [{ plan: { appRecurringPricingDetails: {
            price: { amount: $amount, currencyCode: USD }
            interval: EVERY_30_DAYS
          } } }]
        ) {
          appSubscription { id status }
          confirmationUrl
          userErrors { field message }
        }
      }`, {
            name: `TrueROI ${plan}`,
            returnUrl: `${process.env.APP_URL ?? "https://trueroi-backend-production.up.railway.app"}/shopify/billing/status`,
            test: process.env.BILLING_TEST !== "false",
            amount: price,
        });
        const result = data.appSubscriptionCreate;
        if (result.userErrors?.length) {
            return res.status(400).json({ error: result.userErrors });
        }
        // Store billing status in DB (pending until merchant approves)
        await db_1.default.user.update({
            where: { id: ctx.shop.userId },
            data: {
                plan,
                subscriptionStatus: "pending",
                subscriptionId: result.appSubscription.id,
            },
        });
        res.json({ confirmationUrl: result.confirmationUrl, subscription: result.appSubscription });
    }
    catch (err) {
        console.error(err);
        res.status(500).send("Error creating billing session");
    }
});
// Subscription status check: asks Shopify what's active, syncs DB, returns it
app.get("/shopify/billing/status", async (req, res) => {
    try {
        const ctx = await getShopAndToken();
        if (!ctx)
            return res.status(404).send("Shop or token not found");
        const data = await shopifyGraphQL(ctx.shop.domain, ctx.tokenValue, `
      query {
        currentAppInstallation {
          activeSubscriptions {
            id
            name
            status
            currentPeriodEnd
            test
          }
        }
      }`);
        const active = data.currentAppInstallation.activeSubscriptions?.[0] ?? null;
        if (active) {
            // Handle subscription activation
            await db_1.default.user.update({
                where: { id: ctx.shop.userId },
                data: {
                    subscriptionStatus: active.status.toLowerCase(),
                    subscriptionId: active.id,
                    currentPeriodEnd: active.currentPeriodEnd ? new Date(active.currentPeriodEnd) : null,
                },
            });
        }
        const user = await db_1.default.user.findUnique({ where: { id: ctx.shop.userId } });
        res.json({
            plan: user.plan,
            status: active ? active.status.toLowerCase() : user.subscriptionStatus,
            subscriptionId: user.subscriptionId,
            currentPeriodEnd: user.currentPeriodEnd,
            activeSubscription: active,
        });
    }
    catch (err) {
        console.error(err);
        res.status(500).send("Error checking billing status");
    }
});
// Handle subscription cancellation
app.post("/shopify/billing/cancel", async (req, res) => {
    try {
        const ctx = await getShopAndToken();
        if (!ctx)
            return res.status(404).send("Shop or token not found");
        const user = await db_1.default.user.findUnique({ where: { id: ctx.shop.userId } });
        if (!user.subscriptionId)
            return res.status(400).json({ error: "No subscription to cancel" });
        const data = await shopifyGraphQL(ctx.shop.domain, ctx.tokenValue, `
      mutation CancelSubscription($id: ID!) {
        appSubscriptionCancel(id: $id) {
          appSubscription { id status }
          userErrors { field message }
        }
      }`, { id: user.subscriptionId });
        const result = data.appSubscriptionCancel;
        if (result.userErrors?.length) {
            return res.status(400).json({ error: result.userErrors });
        }
        await db_1.default.user.update({
            where: { id: ctx.shop.userId },
            data: { plan: "free", subscriptionStatus: "cancelled", currentPeriodEnd: null },
        });
        res.json({ cancelled: true, subscription: result.appSubscription });
    }
    catch (err) {
        console.error(err);
        res.status(500).send("Error cancelling subscription");
    }
});
// Register the billing webhook with Shopify (run once)
app.post("/shopify/billing/register-webhook", async (req, res) => {
    try {
        const ctx = await getShopAndToken();
        if (!ctx)
            return res.status(404).send("Shop or token not found");
        const callbackUrl = `${process.env.APP_URL ?? "https://trueroi-backend-production.up.railway.app"}/shopify/webhooks/app-subscriptions-update`;
        const data = await shopifyGraphQL(ctx.shop.domain, ctx.tokenValue, `
      mutation RegisterWebhook($callbackUrl: URL!) {
        webhookSubscriptionCreate(
          topic: APP_SUBSCRIPTIONS_UPDATE
          webhookSubscription: { callbackUrl: $callbackUrl, format: JSON }
        ) {
          webhookSubscription { id topic callbackUrl }
          userErrors { field message }
        }
      }`, { callbackUrl });
        const result = data.webhookSubscriptionCreate;
        if (result.userErrors?.length) {
            return res.status(400).json({ error: result.userErrors });
        }
        res.json({ registered: result.webhookSubscription });
    }
    catch (err) {
        console.error(err);
        res.status(500).send("Error registering webhook");
    }
});
// Webhook for billing updates: Shopify pings this when a subscription changes
app.post("/shopify/webhooks/app-subscriptions-update", async (req, res) => {
    try {
        const sub = req.body?.app_subscription;
        const subscriptionId = sub?.admin_graphql_api_id ?? sub?.id;
        console.log("[WEBHOOK] app_subscriptions/update:", JSON.stringify(req.body));
        if (subscriptionId) {
            const status = String(sub.status ?? "").toLowerCase();
            await db_1.default.user.updateMany({
                where: { subscriptionId },
                data: {
                    subscriptionStatus: status,
                    ...(status === "cancelled" || status === "expired" ? { plan: "free" } : {}),
                },
            });
        }
        res.status(200).send("OK");
    }
    catch (err) {
        console.error(err);
        res.status(500).send("Webhook error");
    }
});
app.get("/shopify/order-transactions", async (req, res) => {
    try {
        const orderId = req.query.orderId;
        if (!orderId)
            return res.status(400).send("Missing orderId parameter");
        const shop = await db_1.default.shop.findFirst();
        if (!shop)
            return res.status(404).send("No shop found");
        const token = await db_1.default.token.findFirst({
            where: { shopId: shop.id },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }]
        });
        if (!token || !token.value)
            return res.status(404).send("No token found");
        const shopify = new shopifyClient_1.ShopifyClient(shop.domain, token.value);
        const data = await shopify.get(`/orders/${orderId}/transactions.json`);
        console.log("Shopify transactions response:", data);
        res.json(data);
    }
    catch (err) {
        console.error("Shopify transactions error:", err);
        res.status(500).send("Error calling Shopify API");
    }
});
// -----------------------------
// ⭐ SHOPIFY PRODUCTS ROUTE
// -----------------------------
app.get("/shopify/products", async (req, res) => {
    try {
        const shop = await db_1.default.shop.findFirst({
            where: { domain: { contains: "trueroi-dev-store" } },
            orderBy: { createdAt: "desc" }
        });
        console.log("SHOP LOADED:", shop);
        if (!shop) {
            console.log("❌ No shop found in DB");
            return res.status(404).send("No shop found");
        }
        const token = await db_1.default.token.findFirst({
            where: { shopId: shop.id },
            orderBy: [
                { createdAt: "desc" },
                { id: "desc" }
            ]
        });
        console.log("TOKEN USED:", token?.value);
        // ⭐ FIX: combined guard
        if (!token || !token.value) {
            console.log("❌ Token missing or invalid");
            return res.status(404).send("Token missing");
        }
        const shopify = new shopifyClient_1.ShopifyClient(shop.domain, token.value);
        console.log(`[AUDIT] ${new Date().toISOString()} - accessed customer data for shop ${shop.domain}`);
        const data = await shopify.get("/products.json");
        console.log("Products:", data);
        res.json(data);
    }
    catch (err) {
        console.error("Products API error:", err);
        res.status(500).send("Error pulling products");
    }
});
// -----------------------------
// API ROUTES
// -----------------------------
app.use("/api", index_1.default);
// -----------------------------
// DATABASE + SERVER START
// -----------------------------
db_1.default.$connect()
    .then(() => console.log("Connected to database"))
    .catch((err) => {
    if (err instanceof Error) {
        console.error("DB connection error:", err.message);
    }
    else {
        console.error("DB connection error:", err);
    }
});
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});
console.log("SERVER FILE LOADED FROM:", __filename);
// -----------------------------
// ⭐ STORE SHOP INFO IN DB
// -----------------------------
app.get("/shopify/store-shop", async (req, res) => {
    try {
        const shop = await db_1.default.shop.findFirst();
        if (!shop)
            return res.status(404).send("Shop not found");
        const token = await db_1.default.token.findFirst({
            where: { shopId: shop.id },
            orderBy: [{ createdAt: "desc" }]
        });
        // ⭐ FIX: handle null token
        if (!token) {
            console.log("❌ No token found for shop:", shop.id);
            return res.status(404).send("Token not found");
        }
        const client = new shopifyClient_1.ShopifyClient(shop.domain, token.value);
        const data = await client.get("/shop.json");
        await db_1.default.shop.update({
            where: { id: shop.id },
            data: {
                name: data.shop.name,
                email: data.shop.email
            }
        });
        res.send("Shop info saved");
    }
    catch (err) {
        console.error(err);
        res.status(500).send("Error saving shop info");
    }
});
// -----------------------------
// ⭐ STORE PRODUCTS IN DB
// -----------------------------
app.get("/shopify/store-products", async (req, res) => {
    try {
        const shop = await db_1.default.shop.findFirst();
        if (!shop)
            return res.status(404).send("Shop not found");
        const token = await db_1.default.token.findFirst({
            where: { shopId: shop.id },
            orderBy: [{ createdAt: "desc" }]
        });
        // ⭐ FIX: combined guard
        if (!token || !token.value) {
            console.log("❌ Token missing or invalid");
            return res.status(404).send("Token missing");
        }
        const client = new shopifyClient_1.ShopifyClient(shop.domain, token.value);
        const data = await client.get("/products.json");
        for (const p of data.products) {
            await db_1.default.product.upsert({
                where: { shopifyId: p.id.toString() },
                update: {
                    title: p.title,
                    bodyHtml: p.body_html,
                    vendor: p.vendor,
                    productType: p.product_type
                },
                create: {
                    shopId: shop.id,
                    shopifyId: p.id.toString(),
                    title: p.title,
                    bodyHtml: p.body_html,
                    vendor: p.vendor,
                    productType: p.product_type
                }
            });
        }
        res.send("Products saved");
    }
    catch (err) {
        console.error(err);
        res.status(500).send("Error saving products");
    }
});
// -----------------------------
// ⭐ STORE ORDERS IN DB
// -----------------------------
app.get("/shopify/store-orders", async (req, res) => {
    try {
        const shop = await db_1.default.shop.findFirst();
        if (!shop)
            return res.status(404).send("Shop not found");
        const token = await db_1.default.token.findFirst({
            where: { shopId: shop.id },
            orderBy: [{ createdAt: "desc" }]
        });
        if (!token || !token.value) {
            console.log("❌ Token missing or invalid");
            return res.status(404).send("Token missing");
        }
        const client = new shopifyClient_1.ShopifyClient(shop.domain, token.value);
        console.log(`[AUDIT] ${new Date().toISOString()} - accessed customer data for shop ${shop.domain}`);
        const data = await client.get("/orders.json");
        for (const o of data.orders) {
            const rev = (0, revenue_1.calculateRevenue)(o);
            const ship = (0, shipping_1.calculateShipping)(o);
            // Load what's already stored so a re-sync doesn't wipe real fees/COGS/shipping cost back to $0.
            const existing = await db_1.default.order.findUnique({
                where: { shopifyId: o.id.toString() },
            });
            const profit = (0, profit_1.calculateNetProfit)({
                adjustedRevenue: rev.adjustedRevenue,
                totalFees: existing?.totalFees ? Number(existing.totalFees) : 0,
                shippingCost: existing?.shippingCost != null ? Number(existing.shippingCost) : ship.shippingCost,
                cogs: existing?.cogs ? Number(existing.cogs) : 0,
                tax: rev.tax,
            });
            const savedOrder = await db_1.default.order.upsert({
                where: { shopifyId: o.id.toString() },
                update: {
                    name: o.name,
                    email: o.email,
                    totalPrice: o.total_price,
                    rawRevenue: rev.rawRevenue,
                    adjustedRevenue: rev.adjustedRevenue,
                    subtotal: rev.subtotal,
                    totalDiscounts: rev.discounts,
                    totalRefunds: rev.refunds,
                    totalTax: rev.tax,
                    totalShipping: ship.shippingCharged,
                    totalTip: rev.tip,
                    giftCardAmount: rev.giftCards,
                    currency: rev.currency,
                    financialStatus: rev.financialStatus,
                    shippingCost: existing?.shippingCost ?? ship.shippingCost,
                    isFreeShipping: ship.isFreeShipping,
                    cogs: existing?.cogs ?? profit.cogs,
                    taxAdjustment: profit.taxAdjustment,
                    netProfit: profit.netProfit,
                },
                create: {
                    shopId: shop.id,
                    shopifyId: o.id.toString(),
                    name: o.name,
                    email: o.email,
                    totalPrice: o.total_price,
                    rawRevenue: rev.rawRevenue,
                    adjustedRevenue: rev.adjustedRevenue,
                    subtotal: rev.subtotal,
                    totalDiscounts: rev.discounts,
                    totalRefunds: rev.refunds,
                    totalTax: rev.tax,
                    totalShipping: ship.shippingCharged,
                    totalTip: rev.tip,
                    giftCardAmount: rev.giftCards,
                    currency: rev.currency,
                    financialStatus: rev.financialStatus,
                    shippingCost: ship.shippingCost,
                    isFreeShipping: ship.isFreeShipping,
                    cogs: profit.cogs,
                    taxAdjustment: profit.taxAdjustment,
                    netProfit: profit.netProfit,
                }
            });
            for (const item of o.line_items ?? []) {
                await db_1.default.orderLineItem.upsert({
                    where: { shopifyId: item.id.toString() },
                    update: {
                        orderId: savedOrder.id,
                        productId: item.product_id?.toString() ?? null,
                        variantId: item.variant_id?.toString() ?? null,
                        title: item.title,
                        quantity: item.quantity ?? 1,
                        price: parseFloat(item.price ?? "0"),
                        totalDiscount: parseFloat(item.total_discount ?? "0"),
                        giftCard: item.gift_card ?? false,
                    },
                    create: {
                        orderId: savedOrder.id,
                        shopifyId: item.id.toString(),
                        productId: item.product_id?.toString() ?? null,
                        variantId: item.variant_id?.toString() ?? null,
                        title: item.title,
                        quantity: item.quantity ?? 1,
                        price: parseFloat(item.price ?? "0"),
                        totalDiscount: parseFloat(item.total_discount ?? "0"),
                        giftCard: item.gift_card ?? false,
                    },
                });
            }
        }
        res.send("Orders saved");
    }
    catch (err) {
        console.error(err);
        res.status(500).send("Error saving orders");
    }
});
