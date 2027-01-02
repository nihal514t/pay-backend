import { MongoClient } from "mongodb";

let client;
let db;

export async function connectDb() {
  if (db) return db;
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is required");
  client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  db = client.db(process.env.MONGODB_DB || "mikku_payments");
  await db.collection("payments").createIndex({ txnid: 1 }, { unique: true });
  await db.collection("payments").createIndex({ mihpayid: 1 }, { sparse: true });
  await db.collection("payments").createIndex({ status: 1, nextRetryAt: 1 });
  await db.collection("deliveries").createIndex({ txnid: 1 }, { unique: true });
  return db;
}

export function getDb() {
  if (!db) throw new Error("Database is not connected");
  return db;
}

export async function claimPayment(txnid, leaseMs = 120000) {
  const now = new Date();
  return getDb().collection("payments").findOneAndUpdate(
    {
      txnid,
      status: { $ne: "completed" },
      $or: [
        { processingLeaseUntil: { $exists: false } },
        { processingLeaseUntil: null },
        { processingLeaseUntil: { $lte: now } }
      ]
    },
    { $set: { processingLeaseUntil: new Date(now.getTime() + leaseMs), processingStartedAt: now, updatedAt: now } },
    { returnDocument: "after" }
  );
}

export async function releasePaymentClaim(txnid) {
  await getDb().collection("payments").updateOne({ txnid }, { $unset: { processingLeaseUntil: "" } });
}
