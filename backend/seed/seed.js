import fs from "fs";
import dotenv from "dotenv";
import { pipeline } from "@xenova/transformers";
import { closeConn, getCollection } from "../db.js";

dotenv.config();

let embedder;

// 🔹 Load embedding model once (VERY IMPORTANT)
async function getEmbedder() {
  if (!embedder) {
    embedder = await pipeline(
      "feature-extraction",
      "Xenova/all-MiniLM-L6-v2"
    );
  }
  return embedder;
}

function flattenInsuranceRecord(record) {
  const {
    policyNumber,
    name,
    age,
    insuranceType,
    plan,
    premium,
    coverage,
    startDate,
    endDate,
    claims = [],
  } = record;

  const claimText =
    claims.length > 0
      ? claims
          .map(
            (c, i) =>
              `Claim ${i + 1}: ID ${c.claimId}, Date ${c.date}, Amount ₹${c.amount}, Reason: ${c.reason}, Status: ${c.status}`
          )
          .join("; ")
      : "No claim history";

  return `
    Policy Number: ${policyNumber}.
    Customer Name: ${name}, Age: ${age}.
    Insurance Type: ${insuranceType}.
    Plan: ${plan}.
    Premium: ₹${premium}, Coverage: ₹${coverage}.
    Policy Period: ${startDate} to ${endDate}.
    Claims: ${claimText}.
  `;
}

// 🔹 Generate embeddings (FREE - local)
async function generateEmbedding(text) {
  const model = await getEmbedder();

  const output = await model(text, {
    pooling: "mean",
    normalize: true,
  });

  return Array.from(output.data);
}

async function generateAndStoreEmbeddings() {
  try {
    // 1️⃣ Read insurance data
    const fileData = fs.readFileSync("./seed/insurance_data.json", "utf-8");
    const insuranceArray = JSON.parse(fileData);
    console.log(`📄 Loaded ${insuranceArray.length} insurance records`);

    const documents = [];

    // 2️⃣ Generate embeddings
    for (const record of insuranceArray) {
      const textChunk = flattenInsuranceRecord(record);

      const embedding = await generateEmbedding(textChunk);

      documents.push({
        text: textChunk.trim(),
        embedding,
        policyNumber: record.policyNumber,
        customerName: record.name,
        insuranceType: record.insuranceType,
      });

      console.log(`✅ Generated embedding for ${record.name}`);
    }

    // 3️⃣ Connect to MongoDB
    const collection = await getCollection("insurance_embeddings");

    // 4️⃣ Insert all documents
    if (documents.length > 0) {
      await collection.insertMany(documents);
      console.log(`🎯 Inserted ${documents.length} embeddings into MongoDB.`);
    }

    await closeConn();
  } catch (error) {
    console.error("❌ Error consoled to the Log:", error);
  }
}

generateAndStoreEmbeddings();