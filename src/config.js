import "dotenv/config";

const required = [
  "PAYU_KEY",
  "MONGODB_URI",
  "SHOPIFY_STORE_DOMAIN",
  "SHOPIFY_ADMIN_ACCESS_TOKEN",
  "SHOPIFY_VARIANT_GID",
  "RESEND_API_KEY",
  "DELIVERY_FROM_EMAIL",
  "PRODUCT_DOWNLOAD_URL",
];

export function validateConfig() {
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  }
  const mode = process.env.PAYU_WEBHOOK_MODE || "classic";
  if (!["classic", "payment_links"].includes(mode)) {
    throw new Error("PAYU_WEBHOOK_MODE must be classic or payment_links");
  }
  if (mode === "classic" && !process.env.PAYU_SALT) {
    throw new Error("PAYU_SALT is required for classic PayU callbacks");
  }
  if (mode === "payment_links" && !process.env.PAYU_CLIENT_SECRET) {
    throw new Error("PAYU_CLIENT_SECRET is required for Payment Links webhooks");
  }
}
