"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ShopifyClient = void 0;
class ShopifyClient {
    constructor(shopDomain, accessToken) {
        this.shopDomain = shopDomain;
        this.accessToken = accessToken;
    }
    // ⭐ Small helper for waiting between retries
    async wait(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
    async get(path) {
        const url = `https://${this.shopDomain}/admin/api/2024-07${path}`;
        // ⭐ Retry up to 5 times
        for (let attempt = 1; attempt <= 5; attempt++) {
            try {
                const response = await fetch(url, {
                    headers: {
                        "X-Shopify-Access-Token": this.accessToken,
                        "Content-Type": "application/json"
                    }
                });
                // ⭐ Detect Shopify rate limit (429)
                if (response.status === 429) {
                    console.log(`⚠️ Shopify rate limit hit on GET ${path}. Attempt ${attempt}/5`);
                    await this.wait(2000); // Shopify recommends ~2 seconds
                    continue; // retry
                }
                if (!response.ok) {
                    const body = await response.text();
                    console.error(`Shopify GET ${path} failed: ${response.status} - ${body}`);
                    throw new Error(`Shopify GET ${path} failed: ${response.status} - ${body}`);
                }
                return await response.json();
            }
            catch (err) {
                console.error(`Shopify GET error on attempt ${attempt}:`, err);
                if (attempt === 5)
                    throw err; // final failure
                await this.wait(1000); // small backoff for other errors
            }
        }
    }
    async post(path, body) {
        const url = `https://${this.shopDomain}/admin/api/2024-07${path}`;
        // ⭐ Retry up to 5 times
        for (let attempt = 1; attempt <= 5; attempt++) {
            try {
                const response = await fetch(url, {
                    method: "POST",
                    headers: {
                        "X-Shopify-Access-Token": this.accessToken,
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify(body)
                });
                // ⭐ Detect Shopify rate limit (429)
                if (response.status === 429) {
                    console.log(`⚠️ Shopify rate limit hit on POST ${path}. Attempt ${attempt}/5`);
                    await this.wait(2000);
                    continue;
                }
                if (!response.ok) {
                    throw new Error(`Shopify POST ${path} failed: ${response.status}`);
                }
                return await response.json();
            }
            catch (err) {
                console.error(`Shopify POST error on attempt ${attempt}:`, err);
                if (attempt === 5)
                    throw err;
                await this.wait(1000);
            }
        }
    }
}
exports.ShopifyClient = ShopifyClient;
