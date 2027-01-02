import crypto from "node:crypto";

let cachedToken = null;
let tokenExpiresAt = 0;
let tokenRequestPromise = null;

function getShopDomain() {
  const domain = process.env.SHOPIFY_STORE_DOMAIN?.trim();
  if (!domain || !domain.endsWith(".myshopify.com")) throw new Error("Invalid SHOPIFY_STORE_DOMAIN");
  return domain;
}

async function getShopifyAccessToken() {
  if (cachedToken && Date.now() < tokenExpiresAt - 5 * 60 * 1000) return cachedToken;
  if (tokenRequestPromise) return tokenRequestPromise;
  tokenRequestPromise = (async () => {
    const clientId = process.env.SHOPIFY_CLIENT_ID;
    const clientSecret = process.env.SHOPIFY_CLIENT_SECRET;
    if (!clientId || !clientSecret) throw new Error("Shopify Client ID or Client Secret is missing");
    const response = await fetch(`https://${getShopDomain()}/admin/oauth/access_token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret })
    });
    const data = await response.json();
    if (!response.ok || !data.access_token) {
      throw new Error(`Shopify token request failed (${response.status}): ${data.error_description || data.error || "Unknown error"}`);
    }
    cachedToken = data.access_token;
    tokenExpiresAt = Date.now() + Number(data.expires_in || 86400) * 1000;
    return cachedToken;
  })();
  try { return await tokenRequestPromise; } finally { tokenRequestPromise = null; }
}

async function shopifyGraphql(query, variables = {}) {
  const token = await getShopifyAccessToken();
  const version = process.env.SHOPIFY_API_VERSION || "2026-10";
  const response = await fetch(`https://${getShopDomain()}/admin/api/${version}/graphql.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": token },
    body: JSON.stringify({ query, variables })
  });
  const result = await response.json();
  if (!response.ok || result.errors?.length) throw new Error(`Shopify GraphQL error: ${JSON.stringify(result.errors || result)}`);
  return result.data;
}

export async function testShopifyConnection() {
  const data = await shopifyGraphql(`query { shop { name myshopifyDomain } currentAppInstallation { accessScopes { handle } } }`);
  return { ...data.shop, scopes: data.currentAppInstallation.accessScopes.map((scope) => scope.handle) };
}

function transactionTag(txnid) {
  const digest = crypto.createHash("sha256").update(String(txnid)).digest("hex").slice(0, 24);
  return `payu_${digest}`;
}

async function findOrderByTransactionTag(tag) {
  const data = await shopifyGraphql(`
    query FindPayUOrder($query: String!) {
      orders(first: 2, query: $query) {
        nodes { id name displayFinancialStatus tags }
      }
    }
  `, { query: `tag:${tag}` });
  const matches = data.orders.nodes || [];
  if (matches.length > 1) throw new Error("Multiple Shopify orders found for this PayU transaction. Manual review required.");
  return matches[0] || null;
}

export async function createPaidShopifyOrder(payment) {
  if (!payment.variantGid) throw new Error("Verified payment has no mapped Shopify variant");
  if (!payment.txnid) throw new Error("Payment has no PayU transaction ID");
  const tag = transactionTag(payment.txnid);
  let order = await findOrderByTransactionTag(tag);

  if (!order) {
    const createData = await shopifyGraphql(`
      mutation CreateExternalOrder($order: OrderCreateOrderInput!) {
        orderCreate(order: $order) {
          order { id name displayFinancialStatus }
          userErrors { field message }
        }
      }
    `, { order: {
      email: payment.email,
      currency: "INR",
      lineItems: [{ variantId: payment.variantGid, quantity: 1 }],
      note: `PayU transaction: ${payment.txnid}; PayU ID: ${payment.mihpayid}; Product: ${payment.productTitle}`,
      tags: ["PayU", "Digital Delivery", payment.productKey, tag],
      sourceName: "PayU",
      financialStatus: "PENDING"
    } });
    const created = createData.orderCreate;
    if (created.userErrors?.length) throw new Error(`Shopify order creation failed: ${JSON.stringify(created.userErrors)}`);
    if (!created.order?.id) throw new Error("Shopify did not return an order ID");
    order = created.order;
  }

  if (String(order.displayFinancialStatus).toUpperCase() !== "PAID") {
    const paidData = await shopifyGraphql(`
      mutation MarkExternalOrderPaid($input: OrderMarkAsPaidInput!) {
        orderMarkAsPaid(input: $input) {
          order { id name displayFinancialStatus }
          userErrors { field message }
        }
      }
    `, { input: { id: order.id } });
    const paid = paidData.orderMarkAsPaid;
    if (paid.userErrors?.length) throw new Error(`Shopify payment update failed: ${JSON.stringify(paid.userErrors)}`);
    order = paid.order;
  }
  if (String(order.displayFinancialStatus).toUpperCase() !== "PAID") {
    throw new Error(`Shopify order ${order.name} is not marked paid`);
  }
  return order;
}
