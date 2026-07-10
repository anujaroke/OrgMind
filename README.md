# OrgMind

Clean, fast, and cool RAG-based company knowledge assistant.

## Quickstart

1. Create a virtual environment (optional but recommended).
2. Install backend dependencies:

```bash
pip install -r requirements.txt
```

3. Set your Groq key:

```bash
copy .env.example .env
```

Then edit .env and set `GROQ_API_KEY`.

4. Run the API:

```bash
python src/server.py
```

5. Run the web app:

```bash
cd web
npm install
npm run dev
```

Then open http://localhost:5173

## CLI Mode

If you want the terminal chat:

```bash
python src/orgmind.py
```

## Notes

- Place your .txt knowledge files in `data/` (default).
- You can change the data folder in `src/rag_core.py`.
