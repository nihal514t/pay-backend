import { Resend } from "resend";
import { getDb } from "./db.js";

const resend = new Resend(process.env.RESEND_API_KEY);

export async function sendDigitalDelivery(payment, order) {
  const db = getDb();
  const deliveries = db.collection("deliveries");

  // Claim delivery once. If email send fails, record failure for safe manual retry.
  try {
    await deliveries.insertOne({
      txnid: payment.txnid,
      email: payment.email,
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
      subject: process.env.DELIVERY_EMAIL_SUBJECT || "Your digital product is ready",
      html: `
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto">
          <h2>Your digital product is ready</h2>
          <p>Thank you for your purchase from MIKKU STORE.</p>
          <p>Order: <strong>${escapeHtml(order.name)}</strong></p>
          <p><a href="${escapeAttribute(process.env.PRODUCT_DOWNLOAD_URL)}"
             style="display:inline-block;padding:12px 20px;background:#111;color:#fff;text-decoration:none">
             Download your product
          </a></p>
          <p>If you have trouble accessing the file, reply to this email.</p>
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

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );
}
function escapeAttribute(value = "") {
  return escapeHtml(value);
}
