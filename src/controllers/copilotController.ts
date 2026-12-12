import { askCopilot, buildInsights, copilotStatus, streamCopilot } from "../services/copilot";
import { Turn } from "../services/gemini";
import { ApiError, asyncHandler } from "../utils/helpers";

export const insights = asyncHandler(async (req, res) => {
  res.json(await buildInsights(req.user));
});

export const status = asyncHandler(async (_req, res) => {
  res.json(copilotStatus());
});

// The chat sends the earlier turns back with every question, so Gemini remembers the conversation.
function readBody(req) {
  const prompt = String(req.body.prompt ?? "").trim();
  if (!prompt || prompt.length > 2000) throw new ApiError(400, "prompt must be 1-2000 characters");
  const history: Turn[] = (Array.isArray(req.body.history) ? req.body.history : [])
    .slice(-12)
    .filter((t) => (t?.role === "user" || t?.role === "model") && typeof t.text === "string" && t.text.trim())
    .map((t) => ({ role: t.role, text: t.text.slice(0, 4000) }));
  // Gemini requires the conversation to start with a user turn.
  while (history.length && history[0].role !== "user") history.shift();
  return { prompt, history };
}

export const chat = asyncHandler(async (req, res) => {
  const { prompt, history } = readBody(req);
  res.json(await askCopilot(req.user, prompt, history));
});

// POST /copilot/chat/stream -> Server-Sent Events: `data: {"text": "..."}` pieces, then `event: done`.
export const chatStream = asyncHandler(async (req, res) => {
  const { prompt, history } = readBody(req);

  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no", // tell nginx not to hold the stream back
  });
  const send = (data: unknown, event?: string) => res.write(`${event ? `event: ${event}\n` : ""}data: ${JSON.stringify(data)}\n\n`);

  const stop = new AbortController();
  res.on("close", () => stop.abort()); // the person closed the page: stop paying for the answer

  for await (const piece of streamCopilot(req.user, prompt, history, stop.signal)) send(piece);
  send({}, "done");
  res.end();
});
