import crypto from "node:crypto";

const sha512 = (value) =>
  crypto.createHash("sha512").update(value, "utf8").digest("hex");

const field = (body, key) => String(body?.[key] ?? "").trim();

export function verifyPayUWebhook(body) {
  const mode = process.env.PAYU_WEBHOOK_MODE || "classic";
  const status = field(body, "status").toLowerCase();
  const key = field(body, "key");
  const receivedHash = field(body, "hash").toLowerCase();

  if (!receivedHash || !key || key !== process.env.PAYU_KEY) return false;

  // PayU Payment Links uses CLIENT_SECRET. Standard PayU callbacks use merchant SALT.
  const secret =
    mode === "payment_links"
      ? process.env.PAYU_CLIENT_SECRET
      : process.env.PAYU_SALT;

  const reverseHash = [
    secret,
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
    key,
  ].join("|");

  const expected = sha512(reverseHash);
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(receivedHash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function validateSuccessfulPayment(body) {
  const status = field(body, "status").toLowerCase();
  if (status !== "success") throw new Error("Payment is not successful");

  const expectedAmount = process.env.EXPECTED_AMOUNT;
  const actualAmount = field(body, "amount");
  if (expectedAmount && Number(actualAmount).toFixed(2) !== Number(expectedAmount).toFixed(2)) {
    throw new Error(`Amount mismatch: received ${actualAmount}`);
  }

  const expectedProduct = process.env.EXPECTED_PRODUCTINFO;
  const productInfo = field(body, "productinfo");
  if (expectedProduct && productInfo !== expectedProduct) {
    throw new Error("Product information mismatch");
  }

  const expectedUdf1 = process.env.EXPECTED_UDF1;
  if (expectedUdf1 && field(body, "udf1") !== expectedUdf1) {
    throw new Error("UDF1 product reference mismatch");
  }

  if (!field(body, "txnid") || !field(body, "mihpayid") || !field(body, "email")) {
    throw new Error("Missing transaction ID, PayU ID, or customer email");
  }
}
