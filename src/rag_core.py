import os
from pathlib import Path

from langchain_community.document_loaders import DirectoryLoader, TextLoader
from langchain_text_splitters import RecursiveCharacterTextSplitter
from langchain_chroma import Chroma
from langchain_community.embeddings import HuggingFaceEmbeddings
from langchain_groq import ChatGroq
from langchain_core.prompts import ChatPromptTemplate
from langchain_core.output_parsers import StrOutputParser

# ===================== CONFIG =====================
DATA_FOLDER = "data"
CHROMA_DB = "chroma_db"
EMBEDDING_MODEL = "sentence-transformers/all-MiniLM-L6-v2"
LLM_MODEL = "llama3-70b-8192"
CHUNK_SIZE = 800
CHUNK_OVERLAP = 100
TOP_K = 4
# ==================================================


class RagEngine:
    def __init__(self):
        self.retriever = None
        self.chain = None

    def build(self):
        if not os.getenv("GROQ_API_KEY"):
            raise ValueError("Missing GROQ_API_KEY. Set it in your environment or .env file.")

        embeddings = HuggingFaceEmbeddings(model_name=EMBEDDING_MODEL)
        db_path = Path(CHROMA_DB)

        if db_path.exists() and any(db_path.iterdir()):
            print("Loading existing Chroma vector store from disk...")
            vectorstore = Chroma(
                persist_directory=CHROMA_DB,
                embedding_function=embeddings
            )
        else:
            print("No existing vector store found. Building from data folder...")
            if not Path(DATA_FOLDER).exists():
                raise FileNotFoundError(
                    f"Data folder '{DATA_FOLDER}' not found. Create it and add .txt files."
                )
            docs = self._load_documents(DATA_FOLDER)
            if not docs:
                raise ValueError("No documents found. Add .txt files to your data folder.")
            chunks = self._split_documents(docs)
            vectorstore = Chroma.from_documents(
                documents=chunks,
                embedding=embeddings,
                persist_directory=CHROMA_DB,
            )
            try:
                vectorstore.persist()
            except Exception:
                pass

        self.retriever = vectorstore.as_retriever(search_kwargs={"k": TOP_K})
        self.chain = self._build_chain()

    def reindex(self):
        if not os.getenv("GROQ_API_KEY"):
            raise ValueError("Missing GROQ_API_KEY. Set it in your environment or .env file.")

        if not Path(DATA_FOLDER).exists():
            raise FileNotFoundError(
                f"Data folder '{DATA_FOLDER}' not found. Create it and add .txt files."
            )

        docs = self._load_documents(DATA_FOLDER)
        if not docs:
            raise ValueError("No documents found. Add .txt files to your data folder.")

        chunks = self._split_documents(docs)
        embeddings = HuggingFaceEmbeddings(model_name=EMBEDDING_MODEL)

        import shutil
        if Path(CHROMA_DB).exists():
            print("Removing existing Chroma database...")
            shutil.rmtree(CHROMA_DB)

        print("Building new Chroma database...")
        vectorstore = Chroma.from_documents(
            documents=chunks,
            embedding=embeddings,
            persist_directory=CHROMA_DB,
        )
        try:
            vectorstore.persist()
        except Exception:
            pass

        self.retriever = vectorstore.as_retriever(search_kwargs={"k": TOP_K})
        self.chain = self._build_chain()

    def answer(self, question: str, history=None):
        if not self.retriever or not self.chain:
            raise RuntimeError("RAG engine not initialized")

        query = question
        if history and len(history) > 0:
            formatted_history = self._format_history(history)
            try:
                condense_chain = self._build_condense_chain()
                rephrased = condense_chain.invoke({
                    "history": formatted_history,
                    "question": question
                })
                rephrased = rephrased.strip()
                if rephrased:
                    print(f"Original: '{question}' -> Standalone: '{rephrased}'")
                    query = rephrased
            except Exception as exc:
                print(f"Failed to rewrite question: {exc}. Using original.")

        docs = self.retriever.invoke(query)
        context = self._format_context(docs)
        response = self.chain.invoke({"context": context, "question": query})
        sources = self._unique_sources(docs)
        return response, sources

    def _load_documents(self, data_folder: str):
        loader = DirectoryLoader(
            data_folder,
            glob="**/*.txt",
            loader_cls=TextLoader,
            loader_kwargs={"encoding": "utf-8"},
        )
        return loader.load()

    def _split_documents(self, docs):
        splitter = RecursiveCharacterTextSplitter(
            chunk_size=CHUNK_SIZE,
            chunk_overlap=CHUNK_OVERLAP,
        )
        return splitter.split_documents(docs)

    def _build_chain(self):
        prompt = ChatPromptTemplate.from_template(
            """You are OrgMind, an intelligent and professional corporate knowledge assistant for NexusTech Solutions.
Answer the user's question using ONLY the provided document context. 

Guidelines:
1. Format your response beautifully using Markdown. Use headings, lists, bold terms, and paragraphs to make information easy to scan.
2. Structure the answers with logical sections.
3. Be professional and objective in tone.
4. Make reference to the source documents explicitly in your answers when referencing facts.
5. If the context does not contain enough information to answer the question, say "I don't have enough information in the loaded documents to answer this question." Do not make up facts or use external knowledge.

Context:
{context}

Question: {question}

Answer:"""
        )
        llm = ChatGroq(
            model=LLM_MODEL,
            api_key=os.getenv("GROQ_API_KEY"),
            temperature=0.3,
        )
        return prompt | llm | StrOutputParser()

    def _build_condense_chain(self):
        prompt = ChatPromptTemplate.from_template(
            """Given the following conversation history and a follow-up question, rephrase the follow-up question to be a standalone question (in English) that can be understood without the conversation history. Do not answer the question, just output the rephrased question.

Chat History:
{history}

Follow-up Question: {question}

Standalone Question:"""
        )
        llm = ChatGroq(
            model="llama3-8b-8192",
            api_key=os.getenv("GROQ_API_KEY"),
            temperature=0.0,
        )
        return prompt | llm | StrOutputParser()

    def _format_history(self, history):
        formatted = []
        for msg in history:
            role = "User" if msg.get("role") == "user" else "Assistant"
            content = msg.get("content", "")
            formatted.append(f"{role}: {content}")
        return "\n".join(formatted)

    def _format_context(self, docs):
        parts = []
        for i, doc in enumerate(docs, start=1):
            source = doc.metadata.get("source", "unknown")
            source_name = Path(source).name
            parts.append(f"[Doc {i} | {source_name}]\n{doc.page_content}")
        return "\n\n".join(parts)

    def _unique_sources(self, docs):
        seen = []
        for doc in docs:
            source = Path(doc.metadata.get("source", "unknown")).name
            if source not in seen:
                seen.append(source)
        return seen
