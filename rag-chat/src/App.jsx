/**
 * App.jsx — RAG Chatbot Interface
 *
 * Layout: The chat panel floats centered on the full viewport.
 * The background is a slow, fluid animated gradient mesh ("aurora" effect).
 *
 * Aesthetic: "Aurora Glass" — deep midnight backdrop with drifting
 * teal / indigo / rose orbs. The chat card sits as a frosted-glass
 * panel on top, letting the colour bleed through softly.
 *
 * Logic: 100% unchanged from the original.
 */

import { useState, useEffect, useRef } from "react";
import axios from "axios";
import "./App.css";

// ─────────────────────────────────────────────
// Sub-component: A single chat bubble
// Props:
//   from        — "user" | "bot"
//   text        — message string
//   isStreaming — show blinking cursor while typewriter runs
// ─────────────────────────────────────────────
function ChatBubble({ from, text, isStreaming = false }) {
  const isUser = from === "user";

  return (
    <div className={`bubble-wrapper ${isUser ? "bubble-wrapper--user" : "bubble-wrapper--bot"}`}>

      {/* Circular avatar badge */}
      <div className={`bubble-avatar ${isUser ? "bubble-avatar--user" : "bubble-avatar--bot"}`}>
        {isUser ? "U" : "AI"}
      </div>

      <div className={`bubble ${isUser ? "bubble--user" : "bubble--bot"}`}>
        {text}
        {/* Blinking amber cursor shown only during typewriter animation */}
        {isStreaming && <span className="bubble-cursor" aria-hidden="true" />}
      </div>

    </div>
  );
}

// ─────────────────────────────────────────────
// Sub-component: Animated "thinking" dots
// Shown while waiting for the API to respond.
// ─────────────────────────────────────────────
function TypingIndicator() {
  return (
    <div className="bubble-wrapper bubble-wrapper--bot">
      <div className="bubble-avatar bubble-avatar--bot">AI</div>
      <div className="bubble bubble--bot bubble--typing" aria-label="Bot is thinking">
        <span className="dot" />
        <span className="dot" />
        <span className="dot" />
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────
// Main App
// ─────────────────────────────────────────────
function App() {
  // Text currently typed in the input field
  const [query, setQuery] = useState("");

  // All finalised messages shown in the chat log
  const [messages, setMessages] = useState([]);

  // The full answer from the API — setting this triggers the typewriter
  const [answer, setAnswer] = useState("");

  // Characters revealed so far by the typewriter effect
  const [displayedAnswer, setDisplayedAnswer] = useState("");

  // True while the HTTP request is in-flight
  const [loading, setLoading] = useState(false);

  // Reference to the scrollable chat container for auto-scroll
  const chatWindowRef = useRef(null);

  // ── Typewriter Effect ─────────────────────
  // Each time a new `answer` arrives, reveal it one character at a time.
  // When the animation finishes, move the text into `messages` permanently.
  useEffect(() => {
    if (!answer) return;

    let index = 0;
    setDisplayedAnswer("");

    const interval = setInterval(() => {
      setDisplayedAnswer((prev) => prev + answer[index]);
      index++;

      if (index >= answer.length) {
        clearInterval(interval);
        // Commit the completed answer to the permanent message log
        setMessages((prev) => [...prev, { from: "bot", text: answer }]);
        setAnswer("");
        setDisplayedAnswer("");
      }
    }, 30); // ← typing speed in milliseconds per character

    return () => clearInterval(interval); // cleanup on unmount
  }, [answer]);

  // ── Auto-Scroll ───────────────────────────
  // Scroll to the bottom whenever the message list or streaming text changes.
  useEffect(() => {
    chatWindowRef.current?.scrollTo({
      top: chatWindowRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, displayedAnswer]);

  // ── Send Message ──────────────────────────
  // Adds the user message immediately (optimistic UI), then fetches the answer.
  const handleAsk = async () => {
    if (!query.trim()) return;

    setMessages((prev) => [...prev, { from: "user", text: query }]);
    setQuery("");
    setLoading(true);
    setAnswer("");
    setDisplayedAnswer("");

    try {
      const res = await axios.post(
        "http://localhost:8080/ask",
        { query },
        {
          headers: {
            Authorization: "Bearer YOUR_TOKEN_HERE",
            "Content-Type": "application/json",
          },
        }
      );
      // Triggers the typewriter in the useEffect above
      setAnswer(res.data.answer || "No answer returned.");
    } catch (error) {
      console.error(error);
      setAnswer("Error fetching answer. Check console.");
    } finally {
      setLoading(false);
    }
  };

  // ── Render ────────────────────────────────
  return (
    /*
     * .page-bg
     * ─────────
     * Full-viewport wrapper. Hosts the animated gradient background
     * and centres the chat card with flexbox.
     */
    <div className="page-bg">

      {/*
       * Aurora orbs
       * ────────────
       * Three large, blurred colour circles positioned absolutely behind the card.
       * CSS animations drift them slowly around the viewport — no JS required.
       * aria-hidden keeps screen readers from announcing decorative elements.
       */}
      <div className="orb orb--teal"   aria-hidden="true" />
      <div className="orb orb--indigo" aria-hidden="true" />
      <div className="orb orb--rose"   aria-hidden="true" />

      {/*
       * .chat-card
       * ───────────
       * Frosted-glass panel centred on the page.
       * backdrop-filter blurs the colourful orbs behind it for the glass effect.
       */}
      <div className="chat-card">

        {/* ── Header ───────────────────────── */}
        <header className="header">
          <div className="header__logo">
            {/* Pulsing accent dot — indicates "live" status */}
            <span className="header__dot" aria-hidden="true" />
            RAG Chatbot
          </div>
          {/* Decorative badge — purely visual */}
          <span className="header__badge">Aurora</span>
        </header>

        {/* ── Chat Window ──────────────────── */}
        {/*
         * aria-live="polite" announces new bot messages to screen readers
         * without interrupting ongoing speech.
         */}
        <main className="chat-window" ref={chatWindowRef} aria-live="polite">

          {/* All confirmed messages (user + bot) */}
          {messages.map((msg, i) => (
            <ChatBubble key={i} from={msg.from} text={msg.text} />
          ))}

          {/* Typing indicator while the HTTP request is pending */}
          {loading && <TypingIndicator />}

          {/* Live-streaming answer (typewriter in progress) */}
          {displayedAnswer && (
            <ChatBubble from="bot" text={displayedAnswer} isStreaming />
          )}

        </main>

        {/* ── Input Bar ────────────────────── */}
        <footer className="input-bar">
          <input
            className="input-bar__field"
            type="text"
            placeholder="Ask anything…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleAsk()} // Enter to send
            aria-label="Your question"
            disabled={loading} // lock the field while loading
          />

          <button
            className="input-bar__btn"
            onClick={handleAsk}
            disabled={loading}
            aria-label="Send message"
          >
            {loading
              ? <span className="btn-spinner" aria-hidden="true" />   /* rotating ring */
              : (
                /* Paper-plane SVG — send icon */
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"
                  aria-hidden="true">
                  <line x1="22" y1="2" x2="11" y2="13" />
                  <polygon points="22 2 15 22 11 13 2 9 22 2" />
                </svg>
              )
            }
          </button>
        </footer>

      </div>{/* end .chat-card */}
    </div>
  );
}

export default App;