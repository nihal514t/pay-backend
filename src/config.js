
import "dotenv/config";

export function validateConfig() {
  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is required");
  }

  const mode = process.env.PAYU_WEBHOOK_MODE || "payment_links";

  if (!["classic", "payment_links"].includes(mode)) {
    throw new Error("Invalid PAYU_WEBHOOK_MODE");
  }
}
