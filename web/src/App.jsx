import { useMemo, useState, useEffect, useRef } from "react";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:8000";

const starterPrompts = [
  "What is the sick leave and vacation policy?",
  "Explain the expense reimbursement limits",
  "Summarize the code review standards",
  "What is the onboarding security checklist?",
];

// Simple custom Markdown parser to format LLM output nicely
function parseInlineMarkdown(text) {
  const regexBold = /\*\*(.*?)\*\*/g;
  const parts = [];
  let lastIndex = 0;
  let match;

  while ((match = regexBold.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.substring(lastIndex, match.index));
    }
    parts.push(<strong key={match.index}>{match[1]}</strong>);
    lastIndex = regexBold.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(text.substring(lastIndex));
  }

  return parts.length > 0 ? parts : text;
}

function renderMarkdown(text) {
  if (!text) return null;
  const lines = text.split("\n");
  let inList = false;
  const listItems = [];
  const renderedElements = [];

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) {
      if (inList) {
        renderedElements.push(<ul key={`list-${idx}`}>{[...listItems]}</ul>);
        listItems.length = 0;
        inList = false;
      }
      return;
    }

    // Check header
    if (trimmed.startsWith("### ")) {
      if (inList) {
        renderedElements.push(<ul key={`list-${idx}`}>{[...listItems]}</ul>);
        listItems.length = 0;
        inList = false;
      }
      renderedElements.push(<h4 key={idx}>{parseInlineMarkdown(trimmed.slice(4))}</h4>);
    } else if (trimmed.startsWith("## ")) {
      if (inList) {
        renderedElements.push(<ul key={`list-${idx}`}>{[...listItems]}</ul>);
        listItems.length = 0;
        inList = false;
      }
      renderedElements.push(<h3 key={idx}>{parseInlineMarkdown(trimmed.slice(3))}</h3>);
    } else if (trimmed.startsWith("# ")) {
      if (inList) {
        renderedElements.push(<ul key={`list-${idx}`}>{[...listItems]}</ul>);
        listItems.length = 0;
        inList = false;
      }
      renderedElements.push(<h2 key={idx}>{parseInlineMarkdown(trimmed.slice(2))}</h2>);
    }
    // Check list item
    else if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
      inList = true;
      listItems.push(<li key={idx}>{parseInlineMarkdown(trimmed.slice(2))}</li>);
    } else if (/^\d+\.\s/.test(trimmed)) {
      if (inList) {
        renderedElements.push(<ul key={`list-${idx}`}>{[...listItems]}</ul>);
        listItems.length = 0;
        inList = false;
      }
      const match = trimmed.match(/^\d+\.\s(.*)/);
      renderedElements.push(
        <div key={idx} className="ordered-list-item">
          <span className="bullet-num">{trimmed.match(/^\d+/)[0]}.</span>
          <p>{parseInlineMarkdown(match[1])}</p>
        </div>
      );
    }
    // Normal paragraph
    else {
      if (inList) {
        renderedElements.push(<ul key={`list-${idx}`}>{[...listItems]}</ul>);
        listItems.length = 0;
        inList = false;
      }
      renderedElements.push(<p key={idx}>{parseInlineMarkdown(trimmed)}</p>);
    }
  });

  if (inList) {
    renderedElements.push(<ul key={`list-final`}>{[...listItems]}</ul>);
  }

  return renderedElements;
}

export default function App() {
  const [messages, setMessages] = useState([
    {
      role: "assistant",
      content:
        "Greetings! I am OrgMind. I have processed all of NexusTech Solutions' guidelines, SOPs, and terms.\n\nAsk me any questions, or select a document in the library panel to view it.",
      sources: [],
    },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [documents, setDocuments] = useState([]);
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [docLoading, setDocLoading] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [systemMessage, setSystemMessage] = useState(null);
  const [isListening, setIsListening] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState("All");

  const messagesEndRef = useRef(null);

  // Scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  // Load document list on startup
  useEffect(() => {
    fetchDocuments();
  }, []);

  const fetchDocuments = async () => {
    try {
      const res = await fetch(`${API_URL}/documents`);
      if (res.ok) {
        const data = await res.json();
        setDocuments(data);
      }
    } catch (err) {
      console.error("Failed to load documents", err);
    }
  };

  const handleSelectDoc = async (filename) => {
    setDocLoading(true);
    try {
      const res = await fetch(`${API_URL}/documents/${filename}`);
      if (res.ok) {
        const data = await res.json();
        setSelectedDoc(data);
      } else {
        showSystemMessage("Error loading document", "error");
      }
    } catch (err) {
      showSystemMessage("Failed to fetch document content", "error");
    } finally {
      setDocLoading(false);
    }
  };

  const handleRebuild = async () => {
    setReindexing(true);
    showSystemMessage("Reindexing documents into Chroma DB... please wait.", "info");
    try {
      const res = await fetch(`${API_URL}/rebuild`, { method: "POST" });
      if (res.ok) {
        showSystemMessage("Knowledge base successfully rebuilt and optimized!", "success");
        fetchDocuments();
      } else {
        const err = await res.json();
        showSystemMessage(`Reindex failed: ${err.detail || "Server error"}`, "error");
      }
    } catch (err) {
      showSystemMessage("Failed to connect to rebuild API", "error");
    } finally {
      setReindexing(false);
    }
  };

  const showSystemMessage = (text, type = "success") => {
    setSystemMessage({ text, type });
    setTimeout(() => setSystemMessage(null), 5000);
  };

  const sendMessage = async (text) => {
    const question = text.trim();
    if (!question || loading) {
      return;
    }

    setMessages((prev) => [...prev, { role: "user", content: question }]);
    setInput("");
    setLoading(true);

    // Format chat history for the conversational chain
    const history = messages
      .filter((msg) => msg.role === "user" || msg.role === "assistant")
      .slice(-8) // Send last 8 turns of context
      .map((msg) => ({
        role: msg.role,
        content: msg.content,
      }));

    try {
      const response = await fetch(`${API_URL}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, history }),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.detail || "Request failed");
      }

      const data = await response.json();
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: data.answer,
          sources: data.sources || [],
        },
      ]);
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: `Sorry, I encountered an issue: **${error.message}**. Let's try again.`,
          sources: [],
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    sendMessage(input);
  };

  // HTML5 Speech Recognition config
  const handleSpeech = () => {
    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRecognition) {
      showSystemMessage("Your browser does not support Speech Recognition.", "error");
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = "en-US";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    if (isListening) {
      recognition.stop();
      setIsListening(false);
      return;
    }

    setIsListening(true);
    recognition.start();

    recognition.onresult = (event) => {
      const transcript = event.results[0][0].transcript;
      setInput(transcript);
      showSystemMessage(`Heard: "${transcript}"`, "info");
    };

    recognition.onerror = (event) => {
      console.error("Speech recognition error:", event.error);
      setIsListening(false);
    };

    recognition.onend = () => {
      setIsListening(false);
    };
  };

  // Get categories for document sidebar filters
  const categories = useMemo(() => {
    const list = new Set(documents.map((d) => d.category));
    return ["All", ...Array.from(list)];
  }, [documents]);

  const filteredDocs = useMemo(() => {
    if (selectedCategory === "All") return documents;
    return documents.filter((d) => d.category === selectedCategory);
  }, [documents, selectedCategory]);

  return (
    <div className="app-container">
      {/* System Banners */}
      {systemMessage && (
        <div className={`system-banner ${systemMessage.type}`}>
          <div className="banner-content">
            <span className="banner-icon">
              {systemMessage.type === "success" && "✓"}
              {systemMessage.type === "error" && "⚠"}
              {systemMessage.type === "info" && "ℹ"}
            </span>
            <span>{systemMessage.text}</span>
          </div>
        </div>
      )}

      {/* Main Workspace Grid */}
      <div className="workspace">
        
        {/* Left Panel: Corporate Directory & System Stats */}
        <aside className="sidebar">
          <div className="sidebar-header">
            <div className="brand">
              <div className="logo-orb">
                <div className="core" />
                <div className="halo" />
              </div>
              <span className="logo-text">OrgMind</span>
            </div>
            <div className="status-badge">
              <span className="pulse-dot" />
              <span>Operational</span>
            </div>
          </div>

          <div className="system-specs">
            <div className="spec-item">
              <span className="label">Database:</span>
              <span className="value">Chroma DB (L6-v2)</span>
            </div>
            <div className="spec-item">
              <span className="label">Processor:</span>
              <span className="value">Llama 3 70B (Groq)</span>
            </div>
          </div>

          <div className="library-section">
            <div className="section-title-row">
              <h3>Document Library</h3>
              <button 
                className={`sync-btn ${reindexing ? "spinning" : ""}`} 
                onClick={handleRebuild}
                disabled={reindexing}
                title="Re-index corporate documents folder into vector DB"
              >
                ↻ Sync DB
              </button>
            </div>

            {/* Category filter pills */}
            <div className="category-filter">
              {categories.map((cat) => (
                <button
                  key={cat}
                  className={`cat-pill ${selectedCategory === cat ? "active" : ""}`}
                  onClick={() => setSelectedCategory(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="document-list">
              {filteredDocs.length === 0 ? (
                <div className="empty-docs">No documents found.</div>
              ) : (
                filteredDocs.map((doc) => (
                  <div
                    key={doc.filename}
                    className={`document-card ${
                      selectedDoc?.filename === doc.filename ? "selected" : ""
                    }`}
                    onClick={() => handleSelectDoc(doc.filename)}
                  >
                    <div className="doc-icon">📄</div>
                    <div className="doc-meta">
                      <div className="doc-name">{doc.title}</div>
                      <div className="doc-sub">
                        <span className="doc-category">{doc.category}</span>
                        <span className="doc-size">
                          {(doc.sizeBytes / 1024).toFixed(1)} KB
                        </span>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="sidebar-footer">
            <button 
              className="clear-chat-btn" 
              onClick={() => {
                setMessages([
                  {
                    role: "assistant",
                    content: "Chat cleared. What company details can I help you find now?",
                    sources: []
                  }
                ]);
              }}
            >
              Clear Chat History
            </button>
          </div>
        </aside>

        {/* Center Panel: Active Dialogue */}
        <main className="chat-area">
          <header className="chat-header">
            <div className="chat-title-info">
              <h2>Knowledge Hub Chat</h2>
              <p>Contextual semantic query based on verified company files</p>
            </div>
          </header>

          <div className="messages-container">
            {messages.map((message, idx) => (
              <div 
                key={`${message.role}-${idx}`} 
                className={`chat-row ${message.role === "user" ? "user-row" : "assistant-row"}`}
              >
                <div className="avatar">
                  {message.role === "user" ? "👤" : "🧠"}
                </div>
                <div className="message-content">
                  <div className="message-text">
                    {message.role === "assistant" 
                      ? renderMarkdown(message.content) 
                      : <p>{message.content}</p>
                    }
                  </div>
                  
                  {message.sources && message.sources.length > 0 && (
                    <div className="sources-citation">
                      <div className="citation-title">Sources consulted:</div>
                      <div className="citation-chips">
                        {message.sources.map((source) => (
                          <button
                            key={source}
                            className="source-chip"
                            onClick={() => handleSelectDoc(source)}
                          >
                            🔍 {source.replace(".txt", "")}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ))}
            {loading && (
              <div className="chat-row assistant-row loading-row">
                <div className="avatar">🧠</div>
                <div className="message-content">
                  <div className="typing-indicator">
                    <span className="dot" />
                    <span className="dot" />
                    <span className="dot" />
                  </div>
                  <p className="loading-text">Consulting Chroma index & generating answer...</p>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Starter actions overlay if only initial message is visible */}
          {messages.length === 1 && !loading && (
            <div className="starters-section">
              <p className="starters-title">Suggested Inquiries</p>
              <div className="starters-grid">
                {starterPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    className="starter-card"
                    onClick={() => sendMessage(prompt)}
                  >
                    <div className="starter-icon">⚡</div>
                    <div className="starter-text">{prompt}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="chat-input-bar">
            <form onSubmit={handleSubmit} className="input-form">
              <button
                type="button"
                className={`speech-btn ${isListening ? "listening" : ""}`}
                onClick={handleSpeech}
                title="Dictate query using voice search"
              >
                🎙️
              </button>
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Query policies, process steps, onboarding checklists..."
                disabled={loading}
              />
              <button 
                type="submit" 
                className="submit-btn" 
                disabled={loading || !input.trim()}
              >
                Ask OrgMind
              </button>
            </form>
          </div>
        </main>

        {/* Right Panel: Side-by-Side Document Reader */}
        <section className={`document-reader ${selectedDoc ? "active" : ""}`}>
          <header className="reader-header">
            <div className="reader-title-info">
              <h3>{selectedDoc?.filename.replace(".txt", "").replace(/_/g, " ")}</h3>
              <span className="reader-label">Verified Document Content</span>
            </div>
            <button className="close-reader-btn" onClick={() => setSelectedDoc(null)}>
              ✕ Close
            </button>
          </header>

          <div className="reader-body">
            {docLoading ? (
              <div className="reader-loading">
                <div className="spinner" />
                <p>Loading document text...</p>
              </div>
            ) : selectedDoc ? (
              <pre className="document-pre">{selectedDoc.content}</pre>
            ) : (
              <div className="reader-empty">
                <div className="empty-icon">📖</div>
                <h4>No Document Selected</h4>
                <p>Click a document card in the library panel or click a source chip in the chat window to view its full text side-by-side.</p>
              </div>
            )}
          </div>
        </section>

      </div>
    </div>
  );
}
