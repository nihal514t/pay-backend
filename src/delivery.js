import { Resend } from "resend";
import { getDb } from "./db.js";
import { getDownloadUrl } from "./product-catalog.js";

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );
}

export async function sendDigitalDelivery(payment, order) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("RESEND_API_KEY is not configured");
  if (!process.env.DELIVERY_FROM_EMAIL) throw new Error("DELIVERY_FROM_EMAIL is not configured");

  const downloadUrl = getDownloadUrl(payment.productKey);
  const resend = new Resend(apiKey);
  const deliveries = getDb().collection("deliveries");

  try {
    await deliveries.insertOne({
      txnid: payment.txnid,
      email: payment.email,
      productKey: payment.productKey,
      shopifyOrderId: order.id,
      status: "sending",
      createdAt: new Date()
    });
  } catch (error) {
    if (error.code === 11000) return { alreadySent: true };
    throw error;
  }

  try {
    const result = await resend.emails.send({
      from: process.env.DELIVERY_FROM_EMAIL,
      to: payment.email,
      subject: `Your ${payment.productTitle} from MIKKU STORE`,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto">
          <h2>Your digital product is ready</h2>
          <p>Thank you for purchasing ${escapeHtml(payment.productTitle)} from MIKKU STORE.</p>
          <p>Order: <strong>${escapeHtml(order.name)}</strong></p>
          <p><a href="${escapeHtml(downloadUrl)}">Download your product</a></p>
        </div>
      `
    });
    if (result.error) throw new Error(result.error.message || "Resend email failed");

    await deliveries.updateOne(
      { txnid: payment.txnid },
      { $set: { status: "sent", resendId: result.data?.id, sentAt: new Date() } }
    );
    return { sent: true };
  } catch (error) {
    await deliveries.updateOne(
      { txnid: payment.txnid },
      { $set: { status: "failed", error: error.message, failedAt: new Date() } }
    );
    throw error;
  }
}
