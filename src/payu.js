
import crypto from "node:crypto";
import { identifyProduct } from "./product-catalog.js";

const sha512 = (value) =>
  crypto.createHash("sha512").update(value, "utf8").digest("hex");

const field = (body, key) => String(body?.[key] ?? "").trim();

export function verifyPayUWebhook(body) {
  const key = field(body, "key");
  const receivedHash = field(body, "hash").toLowerCase();

  if (!key || key !== process.env.PAYU_KEY) return false;

  const salt = process.env.PAYU_SALT;
  if (!salt) throw new Error("PAYU_SALT is not configured");

  if (!/^[a-f0-9]{128}$/.test(receivedHash)) return false;

  const reverseHash = [
    salt,
    field(body, "status").toLowerCase(),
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

  return crypto.timingSafeEqual(
    Buffer.from(expected, "hex"),
    Buffer.from(receivedHash, "hex")
  );
}

export function validateSuccessfulPayment(body) {
  if (field(body, "status").toLowerCase() !== "success") {
    throw new Error("Payment is not successful");
  }

  if (field(body, "unmappedstatus").toLowerCase() !== "captured") {
    throw new Error("Payment is not captured");
  }

  if (
    !field(body, "txnid") ||
    !field(body, "mihpayid") ||
    !field(body, "email")
  ) {
    throw new Error("Missing transaction ID, PayU ID, or customer email");
  }

  if (field(body, "payment_source").toLowerCase() !== "button") {
    throw new Error("Unexpected PayU payment source");
  }

  return identifyProduct(body);
}
