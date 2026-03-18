# Codebase Guide — MERN RAG Chatbot

A file-by-file walkthrough of every file in the project, split into Backend and Frontend sections.

---

## Table of Contents

- [Backend](#backend)
  - [index.js](#backendindexjs)
  - [db.js](#backenddbjs)
  - [package.json](#backendpackagejson)
  - [seed/seed.js](#backendseedseedjs)
  - [seed/insurance_data.json](#backendseedinsurance_datajson)
  - [seed/rag-question.text](#backendseedrag-questiontext)
  - [.gitignore](#backendgitignore)
- [Frontend (rag-chat)](#frontend-rag-chat)
  - [index.html](#frontendindexhtml)
  - [vite.config.js](#frontendviteconfigjs)
  - [eslint.config.js](#frontendeslintconfigjs)
  - [package.json](#frontendpackagejson)
  - [src/main.jsx](#frontendsrcmainjsx)
  - [src/App.jsx](#frontendsrcappjsx)
  - [src/App.css](#frontendsrcappcss)
  - [src/index.css](#frontendsrcindexcss)

---

# Backend

The backend is a Node.js + Express server that implements the full RAG pipeline — from receiving a user query to returning an LLM-generated answer.

```
backend/
├── index.js
├── db.js
├── package.json
├── .gitignore
└── seed/
    ├── seed.js
    ├── insurance_data.json
    └── rag-question.text
```

---

## `backend/index.js`

**Role:** The main entry point. Wires together the Express server, the embedding model, MongoDB vector search, and the Groq LLM into a single `/ask` endpoint.

### What it does, step by step

1. Loads environment variables (`GROQ_API_KEY`, `MONGO_URI`) via `dotenv`.
2. Sets up Express with `express.json()` and `cors()` middleware.
3. Initialises the Groq client using the API key.
4. Lazily loads the local `Xenova/all-MiniLM-L6-v2` embedding model (downloaded once, cached in memory via the `embedder` singleton).

### Key functions

| Function | Purpose |
|---|---|
| `getEmbedder()` | Loads the `@xenova/transformers` pipeline once and reuses it. Avoids reloading the model on every request. |
| `getEmbeddings(text)` | Runs the text through the embedding model with mean pooling + normalisation. Returns a plain `number[]` array of 384 dimensions. |
| `buildAggregationPipeline(queryEmbedding)` | Builds the MongoDB `$vectorSearch` aggregation stage. Searches the `insurance_vector_index`, returns the top 3 candidates out of 10, and projects only `text` and `score`. |
| `getAnswerFromLLM(query, context)` | Sends the retrieved context + user question to Groq's `llama-3.1-8b-instant` model. The system prompt strictly instructs the model to answer only from the provided context. |

### The `/ask` endpoint

```
POST /ask
Body: { "query": "What is covered under policy IN-1001?" }
Response: { "answer": "..." }
```

Pipeline inside the handler:
1. Validates that `query` is present.
2. Calls `getEmbeddings(query)` to vectorise the question.
3. Runs `buildAggregationPipeline` against the `insurance_embeddings` collection.
4. Joins the top 3 result texts into a single `context` string.
5. Passes `context` + `query` to `getAnswerFromLLM`.
6. Returns `{ answer }` as JSON.

### Important notes
- The embedding model (`all-MiniLM-L6-v2`) runs **locally** — no OpenAI calls for embeddings. This is free.
- The LLM call goes to **Groq** (not OpenAI), which is also free-tier friendly.
- `GROQ_API_KEY` and `MONGO_URI` are logged to the console on startup — remove these `console.log` lines before deploying to production.

---

## `backend/db.js`

**Role:** MongoDB connection manager. Implements a singleton pattern so the app opens only one connection regardless of how many times `getCollection` is called.

### Exports

| Export | Signature | Purpose |
|---|---|---|
| `connectToMongo()` | `async () => Db` | Opens the MongoClient connection to the `rag` database. Returns immediately if already connected. Calls `process.exit(1)` on failure so the server crashes loudly rather than silently. |
| `getCollection(name)` | `async (string) => Collection` | Calls `getDB()` internally (which calls `connectToMongo()` if needed), then returns the named collection. This is the only function used by `index.js` and `seed.js`. |
| `closeConn()` | `async () => void` | Gracefully closes the MongoClient. Used by `seed.js` after seeding is complete. |

### Singleton pattern explained

```
let client;   // MongoClient instance
let db;       // Db instance

connectToMongo() → if (db) return db;   // skip if already connected
                 → client = new MongoClient(uri)
                 → db = client.db("rag")
```

The `db` variable is module-level. Once set, every subsequent call to `getDB()` returns it directly without opening a new connection.

### Database details
- Database name: `rag`
- Collections used: `insurance_embeddings` (by the server), `users` (if auth is added)

---

## `backend/package.json`

**Role:** Declares the project metadata, npm scripts, and all runtime dependencies.

### Scripts

| Script | Command | Use |
|---|---|---|
| `dev` | `nodemon --env-file=.env index.js` | Starts the server with hot-reload. Uses Node's built-in `--env-file` flag instead of requiring `dotenv` in the CLI. |
| `test` | _(not configured)_ | Placeholder only. |

### Dependencies explained

| Package | Version | Why it's here |
|---|---|---|
| `express` | ^5.1.0 | HTTP server framework. v5 is used (async error handling improvements). |
| `cors` | ^2.8.5 | Allows the React frontend (port 5173) to call the backend (port 8080). |
| `dotenv` | ^17.2.3 | Loads `.env` file into `process.env` at runtime. |
| `mongodb` | ^6.20.0 | Official MongoDB Node.js driver. Used directly (no Mongoose). |
| `groq-sdk` | ^1.1.1 | Official Groq SDK for calling `llama-3.1-8b-instant`. |
| `@xenova/transformers` | ^2.17.2 | Runs the `all-MiniLM-L6-v2` embedding model locally in Node.js via ONNX Runtime. No GPU needed. |
| `nodemon` | ^3.1.14 | Dev-only. Watches for file changes and restarts the server automatically. |
| `openai` | ^6.1.0 | Listed as a dependency but not actively used in the current `index.js`. Likely a leftover from an earlier OpenAI-based version. |
| `@google/genai` | ^1.45.0 | Same as above — present but not used in the current implementation. |

---

## `backend/seed/seed.js`

**Role:** A one-time script that reads `insurance_data.json`, generates a vector embedding for each record, and inserts all documents into MongoDB. Run this once before starting the server.

### How to run

```bash
cd backend
node seed/seed.js
```

### What it does

1. Reads `./seed/insurance_data.json` and parses the JSON array.
2. For each insurance record, calls `flattenInsuranceRecord()` to convert the structured object into a single readable text string.
3. Passes that text string through the local `all-MiniLM-L6-v2` model to get a 384-dimension embedding vector.
4. Builds a document: `{ text, embedding, policyNumber, customerName, insuranceType }`.
5. After processing all records, calls `collection.insertMany()` to bulk-insert into `insurance_embeddings`.
6. Calls `closeConn()` to cleanly shut down the MongoDB connection.

### `flattenInsuranceRecord(record)`

Converts a structured JSON record like this:

```json
{
  "policyNumber": "IN-1001",
  "name": "Amit Verma",
  "insuranceType": "Health",
  "claims": [{ "claimId": "CL-9001", "reason": "Appendix Surgery", ... }]
}
```

Into a plain text string like:

```
Policy Number: IN-1001.
Customer Name: Amit Verma, Age: 35.
Insurance Type: Health.
Plan: Silver Care Plus.
Premium: ₹12500, Coverage: ₹500000.
Policy Period: 2023-01-15 to 2026-01-15.
Claims: Claim 1: ID CL-9001, Date 2024-06-10, Amount ₹23000, Reason: Appendix Surgery, Status: Settled.
```

This text is what gets embedded and stored. The quality of this flattening directly affects retrieval accuracy.

### Important notes
- The script does **not** check for duplicates. Running it twice will insert duplicate records. Clear the collection before re-seeding.
- The embedding model is loaded once via the same `getEmbedder()` singleton pattern used in `index.js`.
- The same model (`all-MiniLM-L6-v2`) must be used in both `seed.js` and `index.js` — mixing models will break vector search.

---

## `backend/seed/insurance_data.json`

**Role:** The raw knowledge base. This is the data the chatbot knows about.

### Schema

Each record in the array follows this structure:

```json
{
  "policyNumber": "IN-1001",
  "name": "Amit Verma",
  "age": 35,
  "insuranceType": "Health | Life | Car",
  "plan": "Silver Care Plus",
  "premium": 12500,
  "coverage": 500000,
  "startDate": "YYYY-MM-DD",
  "endDate": "YYYY-MM-DD",
  "claims": [
    {
      "claimId": "CL-9001",
      "date": "YYYY-MM-DD",
      "amount": 23000,
      "reason": "Appendix Surgery",
      "status": "Settled | In Progress | Rejected"
    }
  ]
}
```

### To extend the knowledge base
1. Add more records to this file following the same schema.
2. Clear the `insurance_embeddings` collection in MongoDB Atlas.
3. Re-run `node seed/seed.js`.

---

## `backend/seed/rag-question.text`

**Role:** A plain text scratch file containing sample questions used during development to test the RAG pipeline manually. It has no runtime role — it is not imported or read by any code.

---

## `backend/.gitignore`

**Role:** Prevents sensitive and generated files from being committed to version control.

### What it ignores

| Pattern | Reason |
|---|---|
| `node_modules/` | npm packages — reinstalled via `npm install` |
| `*.log` | Runtime log files |
| `dist/`, `dist-ssr/` | Build output |
| `.env` | Contains `MONGO_URI` and `GROQ_API_KEY` — never commit these |
| `.DS_Store` | macOS metadata files |
| `.vscode/*` | Editor-specific settings (except `extensions.json`) |

> Note: `.env` is listed in `.gitignore` but the actual `.env` file exists in the repo directory. Verify it is not being tracked with `git ls-files --error-unmatch .env`.

---

# Frontend (`rag-chat`)

The frontend is a React + Vite single-page application. It renders the chat UI and communicates with the backend `/ask` endpoint.

```
rag-chat/
├── index.html
├── vite.config.js
├── eslint.config.js
├── package.json
└── src/
    ├── main.jsx
    ├── App.jsx
    ├── App.css
    └── index.css
```

---

## `frontend/index.html`

**Role:** The single HTML shell that Vite serves. The entire React app mounts into the `<div id="root">` element here.

### Key points
- `<script type="module" src="/src/main.jsx">` — Vite resolves this during dev and bundles it during build.
- The page title is `rag-chat` — change this to something user-facing before deploying.
- The favicon points to `/vite.svg` (the default Vite icon in `public/`).

---

## `frontend/vite.config.js`

**Role:** Vite build tool configuration.

### Current configuration

```js
export default defineConfig({
  plugins: [react()],
})
```

Only the `@vitejs/plugin-react` plugin is active, which enables:
- JSX transform (no need to `import React` in every file)
- Fast Refresh (hot module replacement for React components)

### What you might add here
- A `server.proxy` entry to proxy `/ask` calls to `http://localhost:8080` during development (avoids hardcoding the backend URL in `App.jsx`).

```js
server: {
  proxy: {
    '/ask': 'http://localhost:8080'
  }
}
```

---

## `frontend/eslint.config.js`

**Role:** ESLint configuration using the new flat config format (ESLint v9+).

### Rules active

| Rule / Plugin | What it enforces |
|---|---|
| `js.configs.recommended` | Standard JS best practices (no unused vars, no undef, etc.) |
| `reactHooks.configs['recommended-latest']` | Enforces Rules of Hooks — hooks must be called at the top level, not inside conditions or loops |
| `reactRefresh.configs.vite` | Warns if a file exports something that would break Vite's Fast Refresh |
| `no-unused-vars` | Custom override: ignores variables whose names start with an uppercase letter or `_` (useful for React components imported but used only in JSX) |

### Scope
- Applies to all `*.js` and `*.jsx` files.
- Ignores the `dist/` folder.

---

## `frontend/package.json`

**Role:** Frontend project metadata, scripts, and dependencies.

### Scripts

| Script | Command | Use |
|---|---|---|
| `dev` | `vite` | Starts the Vite dev server at `http://localhost:5173` with HMR |
| `build` | `vite build` | Bundles the app into `dist/` for production |
| `preview` | `vite preview` | Serves the production `dist/` build locally for testing |
| `lint` | `eslint .` | Runs ESLint across all source files |

### Dependencies

| Package | Type | Purpose |
|---|---|---|
| `react` ^19.1.1 | Runtime | Core React library |
| `react-dom` ^19.1.1 | Runtime | DOM renderer for React |
| `axios` ^1.12.2 | Runtime | HTTP client used to POST to `/ask` |
| `vite` ^7.1.7 | Dev | Build tool and dev server |
| `@vitejs/plugin-react` ^5.0.4 | Dev | Vite plugin for React JSX + Fast Refresh |
| `eslint` + plugins | Dev | Linting |
| `@types/react` + `@types/react-dom` | Dev | TypeScript type definitions (useful even in JS for IDE autocomplete) |

---

## `frontend/src/main.jsx`

**Role:** The React application bootstrap. Mounts the root `<App />` component into the `#root` DOM node.

```jsx
createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
)
```

### Notes
- `StrictMode` causes components to render twice in development to surface side effects. This is intentional and does not affect production.
- `index.css` is imported here, making its styles globally available across the entire app.

---

## `frontend/src/App.jsx`

**Role:** The entire application UI and logic lives in this single file. It contains two sub-components and the main `App` component.

### Sub-components

#### `ChatBubble({ from, text, isStreaming })`
Renders a single message bubble with an avatar badge.

| Prop | Type | Description |
|---|---|---|
| `from` | `"user" \| "bot"` | Controls alignment (right for user, left for bot) and colour scheme |
| `text` | `string` | The message content to display |
| `isStreaming` | `boolean` | When `true`, appends a blinking amber cursor to indicate the typewriter is still running |

CSS classes applied: `bubble-wrapper--user` / `bubble-wrapper--bot`, `bubble--user` / `bubble--bot`.

#### `TypingIndicator()`
Shows three animated bouncing dots while the HTTP request is in-flight. No props. Always renders as a bot-side bubble.

---

### Main `App` component — State

| State variable | Type | Purpose |
|---|---|---|
| `query` | `string` | Controlled value of the text input field |
| `messages` | `Array<{from, text}>` | The permanent, committed chat history shown in the window |
| `answer` | `string` | The full answer string received from the API. Setting this triggers the typewriter `useEffect`. |
| `displayedAnswer` | `string` | The portion of `answer` revealed so far by the typewriter interval |
| `loading` | `boolean` | `true` while the Axios request is pending. Disables the input and button. |
| `chatWindowRef` | `ref` | Ref attached to the scrollable chat window div for programmatic auto-scroll |

---

### Main `App` component — Effects

#### Typewriter effect (`useEffect` on `answer`)
When `answer` is set (after the API responds):
1. Resets `displayedAnswer` to `""`.
2. Starts a `setInterval` that appends one character every **30ms**.
3. When all characters are revealed, clears the interval, pushes the full message into `messages`, and resets both `answer` and `displayedAnswer`.

This creates the "typing" animation without any streaming from the server — the full answer arrives at once and is revealed character by character on the client.

#### Auto-scroll (`useEffect` on `[messages, displayedAnswer]`)
Calls `scrollTo({ top: scrollHeight, behavior: "smooth" })` on the chat window ref whenever a new message is added or the typewriter advances. Keeps the latest message always in view.

---

### Main `App` component — `handleAsk()`

The send handler. Called on button click or Enter key press.

```
1. Guard: return early if query is empty/whitespace
2. Optimistically push { from: "user", text: query } into messages
3. Clear query input, set loading = true
4. POST to http://localhost:8080/ask with { query }
   Headers: Authorization: Bearer YOUR_TOKEN_HERE  ← placeholder, replace with real token
5. On success: setAnswer(res.data.answer) → triggers typewriter
6. On error: setAnswer("Error fetching answer. Check console.")
7. Finally: setLoading(false)
```

> The `Authorization` header is hardcoded as `"Bearer YOUR_TOKEN_HERE"`. This is a placeholder left from an auth integration attempt. If you are not using auth, remove this header. If you are, replace it with a real token from localStorage or context.

---

### Render structure

```
<div.page-bg>                        ← Full viewport wrapper + animated background
  <div.orb.orb--teal />              ← Decorative aurora orb (CSS animated)
  <div.orb.orb--indigo />            ← Decorative aurora orb
  <div.orb.orb--rose />              ← Decorative aurora orb
  <div.chat-card>                    ← Frosted glass panel, centred
    <header.header>                  ← Title bar with pulsing dot + "Aurora" badge
    <main.chat-window>               ← Scrollable message list
      {messages.map → <ChatBubble>}  ← Committed messages
      {loading && <TypingIndicator>} ← Shown while API call is pending
      {displayedAnswer && <ChatBubble isStreaming>} ← Live typewriter bubble
    <footer.input-bar>               ← Text input + send button
```

---

## `frontend/src/App.css`

**Role:** All visual styling for the chat UI. Implements the "Aurora Glass" design theme.

### Structure (by section)

| Section | What it styles |
|---|---|
| **1. Design tokens** | CSS custom properties (`--bg-base`, `--accent`, `--card-bg`, etc.) defined on `:root`. Change a token here and it cascades everywhere. |
| **2. Reset & fonts** | Box-sizing reset, `html/body/#root` set to `100% width/height` so flexbox centering works correctly. `overflow: hidden` on body prevents the page from scrolling — only the chat window scrolls. |
| **3. Page background** | `.page-bg` is `position: fixed; inset: 0` — always fills the viewport. Uses `display: flex; align-items: center; justify-content: center` to centre the card. |
| **4. Aurora orbs** | `.orb` elements are `position: absolute`, large circles with `filter: blur(120px)`. Three keyframe animations (`driftTeal`, `driftIndigo`, `driftRose`) move them slowly around the viewport. |
| **5. Chat card** | `.chat-card` uses `backdrop-filter: blur(24px) saturate(160%)` for the frosted glass effect. Fixed `max-width: 700px`, `height: 82dvh`. `display: flex; flex-direction: column` stacks header / messages / input. |
| **6. Header** | Flex row with space-between. Contains the pulsing dot (`.header__dot`) and the "Aurora" badge pill. |
| **7. Chat window** | `flex: 1` fills remaining height. `overflow-y: auto` enables scrolling. Custom thin scrollbar via `scrollbar-width: thin`. |
| **8. Chat bubbles** | `.bubble-wrapper--user` uses `flex-direction: row-reverse` to push the bubble to the right. `.bubble--bot` uses monospace font; `.bubble--user` uses display font. `.bubble-cursor` is the blinking amber bar. |
| **9. Typing indicator** | `.bubble--typing` is a flex row of three `.dot` elements. Each dot uses `dotBounce` keyframe with staggered `animation-delay` (0ms, 180ms, 360ms). |
| **10. Input bar** | Flex row. Input field has a focus ring using `box-shadow` with `--accent-glow`. Send button is a circular gradient button with hover scale transform. `.btn-spinner` is a rotating ring shown during loading. |
| **11. Keyframes** | `cardEntrance`, `fadeUp`, `blink`, `dotBounce`, `spin`, `pulse`, `driftTeal`, `driftIndigo`, `driftRose`. |

---

## `frontend/src/index.css`

**Role:** Global base styles applied before `App.css`. Sets up the default Vite dark/light theme foundation.

### What it does
- Sets `font-family`, `line-height`, `color-scheme: light dark` on `:root`.
- Styles `body` with `display: flex; place-items: center; min-height: 100vh` — this is the Vite scaffold default.
- Provides basic `button` and `a` styles.
- Includes a `@media (prefers-color-scheme: light)` block for light mode overrides.

### Relationship with `App.css`
`App.css` overrides most of these defaults (especially `body` layout and colours) because it sets `overflow: hidden` and uses its own design tokens. `index.css` acts as a fallback base layer.

---

## Data Flow Summary

```
User types question
       │
       ▼
App.jsx: handleAsk()
       │  POST /ask { query }
       ▼
index.js: /ask handler
       │  getEmbeddings(query)          ← @xenova/transformers (local)
       │  collection.aggregate(pipeline) ← MongoDB Atlas $vectorSearch
       │  getAnswerFromLLM(query, ctx)  ← Groq llama-3.1-8b-instant
       │  res.json({ answer })
       ▼
App.jsx: setAnswer(res.data.answer)
       │  useEffect typewriter
       ▼
ChatBubble renders answer character by character
```
