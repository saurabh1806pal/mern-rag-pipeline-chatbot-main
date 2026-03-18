// db.js
import { MongoClient } from "mongodb";
import dotenv from "dotenv";

dotenv.config();

const uri = process.env.MONGO_URI;
const dbName = "rag";

let client;
let db;

// 🔹 Connect to MongoDB (singleton pattern)
export async function connectToMongo() {
  try {
    if (db) return db;

    client = new MongoClient(uri);
    await client.connect();

    db = client.db(dbName);

    console.log("✅ MongoDB connected");
    return db;
  } catch (error) {
    console.error("❌ MongoDB connection error:", error);
    process.exit(1); // crash early (best practice)
  }
}

// 🔹 Get DB instance safely
async function getDB() {
  if (!db) {
    await connectToMongo();
  }
  return db;
}

// 🔹 Get collection
export async function getCollection(collectionName) {
  const database = await getDB();
  return database.collection(collectionName);
}

// 🔹 Close connection safely
export async function closeConn() {
  try {
    if (client) {
      await client.close();
      console.log("🔌 MongoDB connection closed");
    }
  } catch (error) {
    console.error("Error closing MongoDB:", error);
  }
}