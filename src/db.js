import { MongoClient } from "mongodb";

let client;
let db;

export async function connectDb() {
  if (db) return db;
  client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  db = client.db(process.env.MONGODB_DB || "mikku_payments");

  await db.collection("payments").createIndex({ txnid: 1 }, { unique: true });
  await db.collection("payments").createIndex({ mihpayid: 1 }, { sparse: true });
  await db.collection("deliveries").createIndex({ txnid: 1 }, { unique: true });
  return db;
}

export function getDb() {
  if (!db) throw new Error("Database is not connected");
  return db;
}
