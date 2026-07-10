import os
from pathlib import Path
from dotenv import load_dotenv
from flask import Flask, jsonify, request
from flask_cors import CORS

from rag_core import RagEngine

app = Flask(__name__)
# Enable CORS for frontend clients running on any local developer ports
CORS(app)

engine = RagEngine()
startup_error = None
startup_done = False


@app.before_request
def startup():
    global startup_error, startup_done
    if startup_done:
        return

    startup_done = True
    load_dotenv()
    try:
        engine.build()
    except Exception as exc:
        startup_error = str(exc)
        print(f"Startup RAG build failed: {exc}")


@app.get("/health")
def health():
    if startup_error:
        return jsonify({"status": "error", "detail": startup_error})
    return jsonify({"status": "ok"})


@app.post("/chat")
def chat():
    if startup_error:
        return jsonify({"detail": startup_error}), 500

    payload = request.get_json(silent=True) or {}
    question = str(payload.get("question", "")).strip()
    history = payload.get("history", [])

    if not question:
        return jsonify({"detail": "Question cannot be empty"}), 400

    try:
        answer, sources = engine.answer(question, history)
        return jsonify({"answer": answer, "sources": sources})
    except Exception as exc:
        print(f"Error answering question: {exc}")
        return jsonify({"detail": str(exc)}), 500


@app.get("/documents")
def list_documents():
    data_dir = Path("data")
    if not data_dir.exists():
        return jsonify({"detail": "Data directory not found"}), 404

    docs = []
    for filepath in sorted(data_dir.glob("*.txt")):
        filename = filepath.name
        size_bytes = filepath.stat().st_size
        parts = filename.split('_')
        category = parts[0] if len(parts) > 1 else "General"
        
        # Clean title
        title = filename.replace(".txt", "").replace("_", " ")

        docs.append({
            "filename": filename,
            "title": title,
            "category": category,
            "sizeBytes": size_bytes
        })
    return jsonify(docs)


@app.get("/documents/<filename>")
def get_document_content(filename):
    if ".." in filename or filename.startswith("/") or filename.startswith("\\"):
        return jsonify({"detail": "Access denied"}), 403

    filepath = Path("data") / filename
    if not filepath.exists() or not filepath.is_file():
        return jsonify({"detail": f"Document '{filename}' not found"}), 404

    try:
        content = filepath.read_text(encoding="utf-8")
        return jsonify({
            "filename": filename,
            "content": content
        })
    except Exception as exc:
        return jsonify({"detail": f"Failed to read document: {str(exc)}"}), 500


@app.post("/rebuild")
def rebuild_db():
    global startup_error
    try:
        engine.reindex()
        startup_error = None
        return jsonify({"status": "success", "message": "Database successfully rebuilt!"})
    except Exception as exc:
        startup_error = str(exc)
        return jsonify({"status": "error", "detail": str(exc)}), 500


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8000, debug=False)
