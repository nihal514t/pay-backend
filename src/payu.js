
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


export async function verifyPayUTransaction(txnid) {
  const key = process.env.PAYU_KEY;
  const salt = process.env.PAYU_SALT;

  if (!key || !salt) {
    throw new Error("PayU credentials are missing");
  }

  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(txnid)) {
    throw new Error("Invalid transaction ID");
  }

  const command = "verify_payment";
  const hash = sha512(`${key}|${command}|${txnid}|${salt}`);

  const response = await fetch(
    "https://info.payu.in/merchant/postservice.php?form=2",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({
        key,
        command,
        var1: txnid,
        hash
      })
    }
  );

  if (!response.ok) {
    throw new Error(`PayU verification failed: HTTP ${response.status}`);
  }

  return await response.json();
}
