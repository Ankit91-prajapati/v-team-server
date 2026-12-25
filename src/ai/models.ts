// The AI "parts": the model that writes answers and the model that turns text into numbers (embeddings).
// Everything goes through LangChain, so changing provider later (OpenAI, Claude...) is a change in THIS file only.
import { Embeddings, type EmbeddingsParams } from "@langchain/core/embeddings";
import { ChatGoogleGenerativeAI, GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";
import { env } from "../config/env";

export const aiConfigured = () => Boolean(env.GEMINI_API_KEY);

// Gemini returns vectors that are not length 1 when we ask for fewer dimensions: fix that, so comparing is accurate.
const unit = (v: number[]) => {
  const len = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / len);
};

// Gemini likes to know if a text is "a page to store" or "a question to look up": two settings, one object.
export class KnowledgeEmbeddings extends Embeddings {
  private docs: GoogleGenerativeAIEmbeddings;
  private query: GoogleGenerativeAIEmbeddings;

  constructor(params: EmbeddingsParams = {}) {
    super(params);
    const base = { apiKey: env.GEMINI_API_KEY, model: env.GEMINI_EMBED_MODEL, outputDimensionality: env.EMBED_DIMENSIONS };
    this.docs = new GoogleGenerativeAIEmbeddings({ ...base, taskType: "RETRIEVAL_DOCUMENT" as any });
    this.query = new GoogleGenerativeAIEmbeddings({ ...base, taskType: "RETRIEVAL_QUERY" as any });
  }
  async embedDocuments(texts: string[]) {
    return (await this.docs.embedDocuments(texts)).map(unit);
  }
  async embedQuery(text: string) {
    return unit(await this.query.embedQuery(text));
  }
}

let embeddings: Embeddings | null = null;
export const getEmbeddings = () => (embeddings ??= new KnowledgeEmbeddings());
// Tests (and other providers) can plug in their own.
export const setEmbeddings = (e: Embeddings | null) => { embeddings = e; };

export const makeChatModel = (model = env.GEMINI_MODEL) =>
  new ChatGoogleGenerativeAI({ model, apiKey: env.GEMINI_API_KEY, temperature: 0.3, maxOutputTokens: 4096 });