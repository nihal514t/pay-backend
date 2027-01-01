
let cachedToken = null;
let tokenExpiresAt = 0;
let tokenRequestPromise = null;

function getShopDomain() {
  const domain = process.env.SHOPIFY_STORE_DOMAIN?.trim();

  if (!domain || !domain.endsWith(".myshopify.com")) {
    throw new Error("Invalid SHOPIFY_STORE_DOMAIN");
  }

  return domain;
}

async function getShopifyAccessToken() {
  // Reuse the cached token until 5 minutes before expiry.
  if (cachedToken && Date.now() < tokenExpiresAt - 5 * 60 * 1000) {
    return cachedToken;
  }

  // Avoid simultaneous token requests.
  if (tokenRequestPromise) {
    return tokenRequestPromise;
  }

  tokenRequestPromise = (async () => {
    const clientId = process.env.SHOPIFY_CLIENT_ID;
    const clientSecret = process.env.SHOPIFY_CLIENT_SECRET;

    if (!clientId || !clientSecret) {
      throw new Error("Shopify Client ID or Client Secret is missing");
    }

    const response = await fetch(
      `https://${getShopDomain()}/admin/oauth/access_token`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: new URLSearchParams({
          grant_type: "client_credentials",
          client_id: clientId,
          client_secret: clientSecret
        })
      }
    );

    const data = await response.json();

    if (!response.ok || !data.access_token) {
      throw new Error(
        `Shopify token request failed (${response.status}): ${
          data.error_description || data.error || "Unknown error"
        }`
      );
    }

    cachedToken = data.access_token;
    tokenExpiresAt = Date.now() + Number(data.expires_in) * 1000;

    console.log("Shopify access token obtained successfully");

    return cachedToken;
  })();

  try {
    return await tokenRequestPromise;
  } finally {
    tokenRequestPromise = null;
  }
}

async function shopifyGraphql(query, variables = {}) {
  const token = await getShopifyAccessToken();

  const version = process.env.SHOPIFY_API_VERSION || "2026-10";

  const response = await fetch(
    `https://${getShopDomain()}/admin/api/${version}/graphql.json`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Access-Token": token
      },
      body: JSON.stringify({ query, variables })
    }
  );

  const result = await response.json();

  if (!response.ok || result.errors?.length) {
    throw new Error(
      `Shopify GraphQL error: ${JSON.stringify(result.errors || result)}`
    );
  }

  return result.data;
}

// Connectivity test. This does not create an order.
export async function testShopifyConnection() {
  const query = `
    query {
      shop {
        name
        myshopifyDomain
      }
    }
  `;

  const data = await shopifyGraphql(query);

  return data.shop;
}

export async function createPaidShopifyOrder(payment) {
  const createMutation = `
    mutation CreateExternalOrder($order: OrderCreateOrderInput!) {
      orderCreate(order: $order) {
        order {
          id
          name
          email
          displayFinancialStatus
        }
        userErrors {
          field
          message
        }
      }
    }
  `;

  const createData = await shopifyGraphql(createMutation, {
    order: {
      email: payment.email,
      currency: "INR",
      lineItems: [
        {
          variantId: process.env.SHOPIFY_VARIANT_GID,
          quantity: 1
        }
      ],
      note: `PayU transaction: ${payment.txnid}; PayU ID: ${payment.mihpayid}`,
      tags: ["PayU", "Digital Delivery"],
      sourceName: "PayU",
      financialStatus: "PENDING"
    }
  });

  const created = createData.orderCreate;

  if (created.userErrors?.length) {
    throw new Error(
      `Shopify order creation failed: ${JSON.stringify(created.userErrors)}`
    );
  }

  if (!created.order?.id) {
    throw new Error("Shopify did not return an order ID");
  }

  const paidMutation = `
    mutation MarkExternalOrderPaid($input: OrderMarkAsPaidInput!) {
      orderMarkAsPaid(input: $input) {
        order {
          id
          name
          displayFinancialStatus
        }
        userErrors {
          field
          message
        }
      }
    }
  `;

  const paidData = await shopifyGraphql(paidMutation, {
    input: { id: created.order.id }
  });

  const paid = paidData.orderMarkAsPaid;

  if (paid.userErrors?.length) {
    throw new Error(
      `Shopify payment update failed: ${JSON.stringify(paid.userErrors)}`
    );
  }

  return paid.order;
}
