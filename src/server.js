import express from "express";
import { validateConfig } from "./config.js";
import { connectDb, getDb, claimPayment, releasePaymentClaim } from "./db.js";
import {
  verifyPayUWebhook,
  validateSuccessfulPayment,
  verifyPayUTransaction
} from "./payu.js";
import { createPaidShopifyOrder, testShopifyConnection } from "./shopify.js";
import { sendDigitalDelivery } from "./delivery.js";

validateConfig();
const app = express();
app.use(express.urlencoded({ extended: false, limit: "100kb" }));
app.use(express.json({ limit: "100kb" }));

app.get("/health", (_req, res) => res.status(200).json({ ok: true }));

app.get("/test-shopify", async (_req, res) => {
  try {
    const shop = await testShopifyConnection();
    res.json({ success: true, shop: shop.name, domain: shop.myshopifyDomain, scopes: shop.scopes });
  } catch (error) {
    console.error("Shopify connection test failed:", error.message);
    res.status(500).json({ success: false, error: error.message });
  }
});


app.get("/admin/verify-payu/:txnid", async (req, res) => {
  if (!requireAdmin(req, res)) return;

  try {
    const result = await verifyPayUTransaction(req.params.txnid);
    res.json(result);
  } catch (error) {
    console.error("PayU transaction verification failed:", error.message);
    res.status(502).json({ error: "PayU verification request failed" });
  }
});


async function processPayment(txnid) {
  const payments = getDb().collection("payments");
  const payment = await claimPayment(txnid);
  if (!payment) {
    const current = await payments.findOne({ txnid });
    return { skipped: true, status: current?.status || "not_found" };
  }

  try {
    let order;
    if (payment.shopifyOrderId && payment.shopifyOrderName) {
      order = { id: payment.shopifyOrderId, name: payment.shopifyOrderName, displayFinancialStatus: "PAID" };
    } else {
      order = await createPaidShopifyOrder(payment);
      await payments.updateOne({ txnid }, { $set: {
        status: "shopify_order_paid", shopifyOrderId: order.id, shopifyOrderName: order.name,
        shopifyFinancialStatus: order.displayFinancialStatus, shopifyCompletedAt: new Date(), updatedAt: new Date()
      } });
    }

    await payments.updateOne({ txnid }, { $set: { status: "delivery_processing", updatedAt: new Date() } });
    await sendDigitalDelivery(payment, order);
    await payments.updateOne({ txnid }, {
      $set: { status: "completed", completedAt: new Date(), updatedAt: new Date() },
      $unset: { processingError: "", nextRetryAt: "" }
    });
    return { processed: true, status: "completed", shopifyOrderName: order.name };
  } catch (error) {
    await payments.updateOne({ txnid }, { $set: {
      status: "processing_error", processingError: error.message,
      updatedAt: new Date(), nextRetryAt: new Date(Date.now() + 60000)
    } });
    console.error("Post-payment processing failed", { txnid, error: error.message });
    throw error;
  } finally {
    await releasePaymentClaim(txnid);
  }
}

app.post("/api/webhooks/payu", async (req, res) => {
  const body = req.body || {};
  try {
    if (!verifyPayUWebhook(body)) return res.status(400).send("Invalid PayU signature");
    if (String(body.status || "").toLowerCase() !== "success") return res.status(200).send("Notification received");

    const product = validateSuccessfulPayment(body);
    const txnid = String(body.txnid).trim();
    const paymentDoc = {
      txnid, mihpayid: String(body.mihpayid), email: String(body.email).trim().toLowerCase(),
      amount: String(body.amount), productInfo: String(body.productinfo || ""),
      productKey: product.key, productTitle: product.title, variantGid: product.variantGid,
      status: "verified", createdAt: new Date(), updatedAt: new Date()
    };

    try {
      await getDb().collection("payments").updateOne({ txnid }, { $setOnInsert: paymentDoc }, { upsert: true });
    } catch (error) {
      if (error.code !== 11000) throw error;
    }

    const existing = await getDb().collection("payments").findOne({ txnid });
    if (!existing) throw new Error("Verified payment record could not be loaded");
    if (existing.mihpayid !== paymentDoc.mihpayid || existing.email !== paymentDoc.email || existing.productKey !== paymentDoc.productKey) {
      throw new Error("PayU transaction ID conflicts with an existing payment record");
    }

    const result = await processPayment(txnid);
    return res.status(200).send(result.processed ? "Payment processed" : "Payment already processing or completed");
  } catch (error) {
    console.error("PayU webhook error:", error.message);
    return res.status(500).send("Payment received; processing requires retry");
  }
});

function requireAdmin(req, res) {
  const token = process.env.INTERNAL_ADMIN_TOKEN;
  if (!token || req.get("x-admin-token") !== token) {
    res.sendStatus(401);
    return false;
  }
  return true;
}

app.post("/admin/recover-payu/:txnid", async (req, res) => {
  if (!requireAdmin(req, res)) return;

  const txnid = req.params.txnid;
  const email = String(req.body?.email || "").trim().toLowerCase();

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: "Valid customer email required" });
  }

  try {
    const result = await verifyPayUTransaction(txnid);

    if (Number(result.status) !== 1) {
      return res.status(400).json({ error: "PayU verification failed" });
    }

    const tx = result.transaction_details?.[txnid];

    if (!tx || tx.status !== "success" || tx.unmappedstatus !== "captured") {
      return res.status(400).json({ error: "Payment is not captured" });
    }

    const paymentBody = {
      txnid: tx.txnid,
      mihpayid: tx.mihpayid,
      email,
      amount: tx.amt,
      productinfo: tx.productinfo,
      payment_source: tx.payment_source,
      status: tx.status,
      unmappedstatus: tx.unmappedstatus
    };

    const product = validateSuccessfulPayment(paymentBody);

    const paymentDoc = {
      txnid,
      mihpayid: String(tx.mihpayid),
      email,
      amount: String(tx.amt),
      productInfo: String(tx.productinfo),
      productKey: product.key,
      productTitle: product.title,
      variantGid: product.variantGid,
      status: "verified",
      createdAt: new Date(),
      updatedAt: new Date()
    };

    const payments = getDb().collection("payments");

    await payments.updateOne(
      { txnid },
      { $setOnInsert: paymentDoc },
      { upsert: true }
    );

    const existing = await payments.findOne({ txnid });

    if (
      existing.mihpayid !== paymentDoc.mihpayid ||
      existing.email !== email ||
      existing.productKey !== product.key
    ) {
      return res.status(409).json({ error: "Payment record conflict" });
    }

    const processing = await processPayment(txnid);

    res.json({ success: true, product: product.title, processing });

  } catch (error) {
    console.error("Recovery failed:", error.message);
    res.status(500).json({ error: "Recovery failed. Check Render logs." });
  }
});

app.get("/admin/failed-payments", async (req, res) => {
  if (!requireAdmin(req, res)) return;
  try {
    const items = await getDb().collection("payments")
      .find({ status: { $in: ["verified", "processing_error", "shopify_order_paid", "delivery_processing"] } })
      .project({ _id: 0, txnid: 1, email: 1, productKey: 1, status: 1, processingError: 1, shopifyOrderName: 1, nextRetryAt: 1 })
      .sort({ updatedAt: -1 }).limit(100).toArray();
    res.json(items);
  } catch (error) {
    console.error("Failed-payment listing failed:", error.message);
    res.status(500).json({ error: "Could not load payment records" });
  }
});

app.post("/admin/retry-payment/:txnid", async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const txnid = String(req.params.txnid || "").trim();
  if (!txnid || txnid.length > 200) return res.status(400).json({ error: "Invalid transaction ID" });
  try {
    const payment = await getDb().collection("payments").findOne({ txnid });
    if (!payment) return res.status(404).json({ error: "Payment not found" });
    if (payment.status === "completed") return res.json({ success: true, status: "completed" });
    const result = await processPayment(txnid);
    return res.json({ success: true, ...result });
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message });
  }
});

const port = Number(process.env.PORT || 3000);
await connectDb();
app.listen(port, () => console.log(`MIKKU PayU backend listening on ${port}`));
