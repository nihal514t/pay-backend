import crypto from "node:crypto";
import { identifyProduct } from "./product-catalog.js";

const sha512 = (value) =>
  crypto.createHash("sha512").update(value, "utf8").digest("hex");

const field = (body, key) => String(body?.[key] ?? "").trim();

export function verifyPayUWebhook(body) {
  const mode = process.env.PAYU_WEBHOOK_MODE || "payment_links";
  if (mode !== "payment_links") {
    throw new Error("This two-product configuration is set for PayU Payment Links");
  }

  const status = field(body, "status").toLowerCase();
  const key = field(body, "key");
  const receivedHash = field(body, "hash").toLowerCase();

  if (!receivedHash || !key || key !== process.env.PAYU_KEY) return false;
  if (!process.env.PAYU_CLIENT_SECRET) {
    throw new Error("PAYU_CLIENT_SECRET is not configured");
  }

  const reverseHash = [
    process.env.PAYU_CLIENT_SECRET,
    status,
    "", "", "", "", "",
    field(body, "udf5"),
    field(body, "udf4"),
    field(body, "udf3"),
    field(body, "udf2"),
    field(body, "udf1"),
    field(body, "email"),
    field(body, "firstname"),
    field(body, "productinfo"),
    field(body, "amount"),
    field(body, "txnid"),
    key
  ].join("|");

  const expected = sha512(reverseHash);
  if (!/^[a-f0-9]{128}$/.test(receivedHash)) return false;

  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(receivedHash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function validateSuccessfulPayment(body) {
  if (field(body, "status").toLowerCase() !== "success") {
    throw new Error("Payment is not successful");
  }

  if (!field(body, "txnid") || !field(body, "mihpayid") || !field(body, "email")) {
    throw new Error("Missing transaction ID, PayU ID, or customer email");
  }

  const product = identifyProduct(body);
  return product;
}
