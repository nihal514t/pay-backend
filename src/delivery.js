
import { Resend } from "resend";
import { getDb } from "./db.js";

export async function sendDigitalDelivery(payment, order) {
  const apiKey = process.env.RESEND_API_KEY;

  if (!apiKey) {
    throw new Error("RESEND_API_KEY is not configured");
  }

  const resend = new Resend(apiKey);
  const db = getDb();
  const deliveries = db.collection("deliveries");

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
      subject: process.env.DELIVERY_EMAIL_SUBJECT ||
        "Your MIKKU STORE digital product is ready",
      html: `
        <h2>Your digital product is ready</h2>
        <p>Thank you for purchasing from MIKKU STORE.</p>
        <p>Order: ${order.name}</p>
        <p>
          <a href="${process.env.PRODUCT_DOWNLOAD_URL}">
            Download your product
          </a>
        </p>
      `
    });

    if (result.error) {
      throw new Error(result.error.message);
    }

    await deliveries.updateOne(
      { txnid: payment.txnid },
      {
        $set: {
          status: "sent",
          resendId: result.data?.id,
          sentAt: new Date()
        }
      }
    );

    return { sent: true };
  } catch (error) {
    await deliveries.updateOne(
      { txnid: payment.txnid },
      {
        $set: {
          status: "failed",
          error: error.message,
          failedAt: new Date()
        }
      }
    );

    throw error;
  }
}
