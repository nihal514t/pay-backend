import express from "express";
import { validateConfig } from "./config.js";
import { connectDb, getDb } from "./db.js";
import { verifyPayUWebhook, validateSuccessfulPayment } from "./payu.js";
import { createPaidShopifyOrder } from "./shopify.js";
import { sendDigitalDelivery } from "./delivery.js";
import { testShopifyConnection } from "./shopify.js";

validateConfig();
const app = express();

// PayU sends form-urlencoded callback/webhook data.
app.use(express.urlencoded({ extended: false, limit: "100kb" }));
app.use(express.json({ limit: "100kb" }));

app.get("/health", (_req, res) => res.status(200).json({ ok: true }));

app.get("/test-shopify", async (_req, res) => {
  try {
    const shop = await testShopifyConnection();

    res.json({
      success: true,
      shop: shop.name,
      domain: shop.myshopifyDomain
    });
  } catch (error) {
    console.error("Shopify connection test failed:", error.message);

    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

app.post("/api/webhooks/payu", async (req, res) => {
  const body = req.body || {};
  try {
    if (!verifyPayUWebhook(body)) {
      console.warn("Rejected PayU notification: invalid hash or merchant key");
      return res.status(400).send("Invalid PayU signature");
    }

    // A verified failure/pending event is acknowledged but never creates an order.
    if (String(body.status || "").toLowerCase() !== "success") {
      return res.status(200).send("Notification received");
    }

    validateSuccessfulPayment(body);

    const db = getDb();
    const payments = db.collection("payments");
    const txnid = String(body.txnid).trim();

    // Atomic insert makes repeated webhook deliveries idempotent.
    try {
      await payments.insertOne({
        txnid,
        mihpayid: String(body.mihpayid),
        email: String(body.email).trim().toLowerCase(),
        amount: String(body.amount),
        productinfo: String(body.productinfo || ""),
        status: "verified",
        rawStatus: String(body.status),
        createdAt: new Date()
      });
    } catch (error) {
      if (error.code === 11000) return res.status(200).send("Already processed");
      throw error;
    }

    const payment = await payments.findOne({ txnid });
    try {
      const order = await createPaidShopifyOrder(payment);
      await payments.updateOne(
        { txnid },
        { $set: { status: "shopify_order_paid", shopifyOrderId: order.id, shopifyOrderName: order.name } }
      );

      await sendDigitalDelivery(payment, order);
      await payments.updateOne(
        { txnid },
        { $set: { status: "completed", completedAt: new Date() } }
      );
      return res.status(200).send("Payment processed");
    } catch (processingError) {
      await payments.updateOne(
        { txnid },
        { $set: { status: "processing_error", processingError: processingError.message, updatedAt: new Date() } }
      );
      console.error("Post-payment processing failed", { txnid, error: processingError.message });
      // Return 500 so PayU may retry. Idempotency prevents duplicate Shopify orders only
      // for the initial event, so reconcile processing_error records before retrying.
      return res.status(500).send("Payment verified; processing requires retry");
    }
  } catch (error) {
    console.error("PayU webhook rejected/failed:", error.message);
    return res.status(400).send("Invalid or incomplete notification");
  }
});

// Operational endpoint: reports incomplete payments for manual reconciliation.
app.get("/admin/failed-payments", async (req, res) => {
  const token = process.env.INTERNAL_ADMIN_TOKEN;
  if (!token || req.get("x-admin-token") !== token) return res.sendStatus(401);
  const items = await getDb().collection("payments")
    .find({ status: { $in: ["verified", "processing_error", "shopify_order_paid"] } })
    .project({ _id: 0, txnid: 1, email: 1, status: 1, processingError: 1, shopifyOrderName: 1 })
    .limit(100).toArray();
  res.json(items);
});

const port = Number(process.env.PORT || 3000);
await connectDb();
app.listen(port, () => console.log(`MIKKU PayU backend listening on ${port}`));
