import os
import chromadb
from chromadb.config import Settings
import google.generativeai as genai

# Setup ChromaDB client (local persistent DB)
CHROMA_DATA_PATH = os.path.join(os.path.dirname(__file__), "chroma_data")
chroma_client = chromadb.PersistentClient(path=CHROMA_DATA_PATH)

# Use Gemini API for embedding instead of local sentence-transformers
from chromadb import EmbeddingFunction, Documents, Embeddings
from services.gemini_client import get_gemini_client

class GeminiEmbeddingFunction(EmbeddingFunction):
    def __init__(self, api_key: str = None, model_name: str = "models/gemini-embedding-001"):
        self.api_key = api_key
        self.model_name = model_name
        self._client = None

    @property
    def client(self):
        if self._client is None:
            if self.api_key:
                from google import genai
                self._client = genai.Client(api_key=self.api_key)
            else:
                self._client = get_gemini_client()
        return self._client

    def __call__(self, input: Documents) -> Embeddings:
        if not input:
            return []
        try:
            response = self.client.models.embed_content(
                model=self.model_name,
                contents=input
            )
            return [emb.values for emb in response.embeddings]
        except Exception as e:
            print(f"[Embedding Error] Failed to generate embedding: {e}")
            raise e

embedding_func = GeminiEmbeddingFunction()


# Create or get the collection — delete if embedding function conflicts
try:
    collection = chroma_client.get_or_create_collection(
        name="ncert_curriculum",
        embedding_function=embedding_func
    )
except Exception:
    # Embedding function conflict: delete old collection and recreate with Gemini
    try:
        chroma_client.delete_collection("ncert_curriculum")
    except Exception:
        pass
    collection = chroma_client.create_collection(
        name="ncert_curriculum",
        embedding_function=embedding_func
    )

def add_document(doc_id: str, text: str, metadata: dict = None):
    """Add a document chunk to the knowledge base"""
    collection.add(
        documents=[text],
        ids=[doc_id],
        metadatas=[metadata or {}]
    )

def query_knowledge_base(query: str, n_results: int = 3) -> str:
    """Query the knowledge base and return combined text context"""
    if collection.count() == 0:
        return ""
        
    results = collection.query(
        query_texts=[query],
        n_results=min(n_results, collection.count())
    )
    
    if not results or not results['documents'] or not results['documents'][0]:
        return ""
        
    # Combine the top matching documents
    context = "\n\n".join(results['documents'][0])
    return context

# Pre-seed some mock data if empty
if collection.count() == 0:
    add_document(
        "physics_integration", 
        "Integration in Physics: Integration is used to find the area under a curve. For example, the integral of velocity over time gives displacement. To study integration properly: 1. Master basic algebraic formulas first. 2. Understand the physical meaning (area vs slope). 3. Practice definite integrals with limits.",
        {"subject": "Physics", "topic": "Calculus"}
    )
    add_document(
        "commerce_streams",
        "Commerce Stream Subjects: After 10th, Commerce includes Accountancy, Business Studies, Economics, and optionally Mathematics. It leads to careers like CA, CS, B.Com, and BBA. If you are confused between Science and Commerce, choose Commerce if you enjoy financial analysis and business concepts.",
        {"subject": "Commerce", "topic": "Career"}
    )
    add_document(
        "mental_health_boards",
        "Dealing with Board Exams Stress: Board exams in India create immense pressure. The key to avoiding burnout is the Pomodoro technique (25 min study, 5 min break). Ensure 7 hours of sleep. Peer pressure is common, but remember that 12th marks do not define your entire life. Focus on learning, not just scoring.",
        {"subject": "Wellness", "topic": "Exam Stress"}
    )
