import express from "express";
import dotenv from "dotenv";
import cors from "cors";
import Groq from "groq-sdk";
import { pipeline } from "@xenova/transformers";
import { getCollection } from "./db.js";

dotenv.config();


// Initialize Express app

const app = express();
app.use(express.json());
app.use(cors());

// 🔹 Groq Setup
const groq = new Groq({
    apiKey: process.env.GROQ_API_KEY,
});

// 🔹 Load embedding model (same as seed.js)
let embedder;

async function getEmbedder() {
    if (!embedder) {
        embedder = await pipeline(
            "feature-extraction",
            "Xenova/all-MiniLM-L6-v2"
        );
    }
    return embedder;
}

// 🔹 Generate embeddings (LOCAL - FREE)
async function getEmbeddings(text) {
    const model = await getEmbedder();

    const output = await model(text, {
        pooling: "mean",
        normalize: true,
    });

    return Array.from(output.data);
}

// 🔹 MongoDB Vector Search Pipeline
function buildAggregationPipeline(queryEmbedding) {
    return [
        {
            $vectorSearch: {
                queryVector: queryEmbedding,
                path: "embedding",
                numCandidates: 10,
                limit: 3,
                index: "insurance_vector_index",
            },
        },
        {
            $project: {
                text: 1,
                score: { $meta: "vectorSearchScore" },
            },
        },
    ];
}

// 🔹 Groq LLM call
async function getAnswerFromLLM(query, context) {
    const prompt = `
You are a helpful insurance assistant.

Rules:
- Answer ONLY from the given context
- If not found, say "I don't know"

Context:
${context}

Question:
${query}
`;

    const response = await groq.chat.completions.create({
        model: "llama-3.1-8b-instant",
        messages: [
            {
                role: "user",
                content: prompt,
            },
        ],
    });

    return response?.choices?.[0]?.message?.content || "No response generated.";
}

// ✅ RAG Endpoint
app.post("/ask", async (req, res) => {
    const { query } = req.body;

    if (!query) {
        return res.status(400).json({ error: "Query is required" });
    }

    try {
        // 1️⃣ Generate query embedding
        const queryEmbedding = await getEmbeddings(query);

        // 2️⃣ Retrieve relevant documents
        const collection = await getCollection("insurance_embeddings");
        const pipeline = buildAggregationPipeline(queryEmbedding);

        const results = await collection.aggregate(pipeline).toArray();

        if (results.length === 0) {
            return res.json({ answer: "No relevant information found." });
        }

        // 3️⃣ Build context
        const context = results.map((r) => r.text).join("\n\n");

        // 4️⃣ Generate answer using Groq LLM
        const answer = await getAnswerFromLLM(query, context);

        res.json({ answer });
    } catch (error) {
        console.error("❌ Error in Generating the Answer:", error);
        res.status(500).json({ error: error.message });
    }
});

// ✅ Start server
const PORT = process.env.PORT || 8080;
app.listen(PORT, () => {
    console.log(`🚀 RAG server running on port ${PORT}`);
});