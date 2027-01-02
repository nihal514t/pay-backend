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
  if (cachedToken && Date.now() < tokenExpiresAt - 5 * 60 * 1000) {
    return cachedToken;
  }
  if (tokenRequestPromise) return tokenRequestPromise;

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
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "client_credentials",
          client_id: clientId,
          client_secret: clientSecret
        })
      }
    );
    const data = await response.json();

    if (!response.ok || !data.access_token) {
      throw new Error(`Shopify token request failed (${response.status}): ${data.error_description || data.error || "Unknown error"}`);
    }

    cachedToken = data.access_token;
    tokenExpiresAt = Date.now() + Number(data.expires_in) * 1000;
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
    throw new Error(`Shopify GraphQL error: ${JSON.stringify(result.errors || result)}`);
  }
  return result.data;
}

export async function testShopifyConnection() {
  const data = await shopifyGraphql(`
    query {
      shop {
        name
        myshopifyDomain
      }
      currentAppInstallation {
        accessScopes {
          handle
        }
      }
    }
  `);

  return {
    ...data.shop,
    scopes: data.currentAppInstallation.accessScopes.map(
      (scope) => scope.handle
    )
  };
}

export async function createPaidShopifyOrder(payment) {
  if (!payment.variantGid) throw new Error("Verified payment has no mapped Shopify variant");

  const createMutation = `
    mutation CreateExternalOrder($order: OrderCreateOrderInput!) {
      orderCreate(order: $order) {
        order { id name email displayFinancialStatus }
        userErrors { field message }
      }
    }
  `;

  const createData = await shopifyGraphql(createMutation, {
    order: {
      email: payment.email,
      currency: "INR",
      lineItems: [{ variantId: payment.variantGid, quantity: 1 }],
      note: `PayU transaction: ${payment.txnid}; PayU ID: ${payment.mihpayid}; Product: ${payment.productTitle}`,
      tags: ["PayU", "Digital Delivery", payment.productKey],
      sourceName: "PayU",
      financialStatus: "PENDING"
    }
  });

  const created = createData.orderCreate;
  if (created.userErrors?.length) {
    throw new Error(`Shopify order creation failed: ${JSON.stringify(created.userErrors)}`);
  }
  if (!created.order?.id) throw new Error("Shopify did not return an order ID");

  const paidData = await shopifyGraphql(`
    mutation MarkExternalOrderPaid($input: OrderMarkAsPaidInput!) {
      orderMarkAsPaid(input: $input) {
        order { id name displayFinancialStatus }
        userErrors { field message }
      }
    }
  `, { input: { id: created.order.id } });

  const paid = paidData.orderMarkAsPaid;
  if (paid.userErrors?.length) {
    throw new Error(`Shopify payment update failed: ${JSON.stringify(paid.userErrors)}`);
  }
  return paid.order;
}


export async function testShopifyOrderCreatePermission() {
  const mutation = `
    mutation TestOrderCreatePermission($order: OrderCreateOrderInput!) {
      orderCreate(order: $order) {
        order {
          id
          name
        }
        userErrors {
          field
          message
        }
      }
    }
  `;

  try {
    const data = await shopifyGraphql(mutation, {
      order: {
        email: "permission-test@example.invalid",
        lineItems: [
          {
            variantId: "gid://shopify/ProductVariant/0",
            quantity: 1
          }
        ],
        note: "MIKKU STORE permission probe. Invalid variant. Do not fulfill."
      }
    });

    const result = data.orderCreate;

    if (result.order?.id) {
      return {
        authorized: true,
        orderCreated: true,
        warning: "Unexpected order creation. Check Shopify immediately.",
        orderName: result.order.name
      };
    }

    return {
      authorized: true,
      orderCreated: false,
      message: "Mutation accepted; invalid variant prevented order creation.",
      userErrors: result.userErrors
    };
  } catch (error) {
    return {
      authorized: false,
      orderCreated: false,
      error: error.message
    };
  }
}
