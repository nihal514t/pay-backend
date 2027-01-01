const endpoint = () =>
  `https://${process.env.SHOPIFY_STORE_DOMAIN}/admin/api/${process.env.SHOPIFY_API_VERSION || "2026-10"}/graphql.json`;

async function shopifyGraphql(query, variables) {
  const response = await fetch(endpoint(), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Shopify-Access-Token": process.env.SHOPIFY_ADMIN_ACCESS_TOKEN,
    },
    body: JSON.stringify({ query, variables }),
  });
  const json = await response.json();
  if (!response.ok || json.errors?.length) {
    throw new Error(`Shopify API error: ${JSON.stringify(json.errors || json)}`);
  }
  return json.data;
}

export async function createPaidShopifyOrder(payment) {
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
      lineItems: [{
        variantId: process.env.SHOPIFY_VARIANT_GID,
        quantity: 1
      }],
      note: `PayU transaction: ${payment.txnid}; PayU ID: ${payment.mihpayid}`,
      tags: ["PayU", "Digital Delivery"],
      sourceName: "PayU",
      financialStatus: "PENDING"
    }
  });

  const created = createData.orderCreate;
  if (created.userErrors?.length) {
    throw new Error(`Shopify orderCreate rejected: ${JSON.stringify(created.userErrors)}`);
  }
  if (!created.order?.id) throw new Error("Shopify did not return an order ID");

  const paidMutation = `
    mutation MarkExternalOrderPaid($input: OrderMarkAsPaidInput!) {
      orderMarkAsPaid(input: $input) {
        order { id name displayFinancialStatus }
        userErrors { field message }
      }
    }
  `;
  const paidData = await shopifyGraphql(paidMutation, {
    input: { id: created.order.id }
  });
  const paid = paidData.orderMarkAsPaid;
  if (paid.userErrors?.length) {
    throw new Error(`Shopify orderMarkAsPaid rejected: ${JSON.stringify(paid.userErrors)}`);
  }
  return paid.order;
}
