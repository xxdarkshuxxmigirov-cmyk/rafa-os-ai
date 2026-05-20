import express from "express";

const app = express();
app.use(express.json({ limit: "1mb" }));

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const ROBLOX_SHARED_SECRET = process.env.ROBLOX_SHARED_SECRET;
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-5.5";
const ENABLE_WEB_SEARCH = String(process.env.ENABLE_WEB_SEARCH || "false").toLowerCase() === "true";
const PORT = process.env.PORT || 3000;

const rateLimitMemory = new Map();

function checkRateLimit(userId) {
  const key = String(userId || "unknown");
  const now = Date.now();
  const windowMs = 60 * 1000;
  const maxRequests = 20;

  const current = rateLimitMemory.get(key) || {
    start: now,
    count: 0
  };

  if (now - current.start > windowMs) {
    rateLimitMemory.set(key, { start: now, count: 1 });
    return true;
  }

  current.count += 1;
  rateLimitMemory.set(key, current);

  return current.count <= maxRequests;
}

function cleanText(value, maxLength = 6000) {
  const text = String(value || "");
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

function cleanMessages(messages) {
  if (!Array.isArray(messages)) return [];

  return messages
    .slice(-24)
    .map((message) => ({
      role: message && message.role === "assistant" ? "assistant" : "user",
      content: cleanText(message && message.content)
    }))
    .filter((message) => message.content.trim().length > 0);
}

function extractOutputText(data) {
  if (!data) return "";

  if (typeof data.output_text === "string" && data.output_text.trim()) {
    return data.output_text.trim();
  }

  const parts = [];
  const output = Array.isArray(data.output) ? data.output : [];

  for (const item of output) {
    const content = Array.isArray(item?.content) ? item.content : [];

    for (const part of content) {
      if (typeof part?.text === "string") {
        parts.push(part.text);
      }

      if (typeof part?.content === "string") {
        parts.push(part.content);
      }
    }
  }

  return parts.join("\n").trim();
}

app.get("/", (_req, res) => {
  res.json({
    ok: true,
    name: "Rafa OS AI Proxy",
    model: OPENAI_MODEL,
    webSearch: ENABLE_WEB_SEARCH
  });
});

app.post("/api/chat", async (req, res) => {
  try {
    if (!OPENAI_API_KEY) {
      return res.status(500).json({
        ok: false,
        error: "OPENAI_API_KEY is missing in Render Environment Variables."
      });
    }

    if (!ROBLOX_SHARED_SECRET) {
      return res.status(500).json({
        ok: false,
        error: "ROBLOX_SHARED_SECRET is missing in Render Environment Variables."
      });
    }

    const secret = req.header("x-roblox-secret");

    if (secret !== ROBLOX_SHARED_SECRET) {
      return res.status(401).json({
        ok: false,
        error: "Unauthorized request. ROBLOX_SHARED_SECRET does not match."
      });
    }

    const userId = String(req.body?.userId || "unknown");

    if (!checkRateLimit(userId)) {
      return res.status(429).json({
        ok: false,
        error: "Too many AI requests. Wait one minute and try again."
      });
    }

    const messages = cleanMessages(req.body?.messages);

    if (messages.length === 0) {
      return res.status(400).json({
        ok: false,
        error: "No message was sent."
      });
    }

    const input = [
      {
        role: "developer",
        content:
          "You are Rafa AI inside Rafael's private Roblox OS. " +
          "Answer in the same language the user writes: Hebrew or English. " +
          "Be smart, clear, accurate, and useful. " +
          "Help with studies, math, history, writing, Roblox Studio, Lua code, business, fitness planning, productivity, grammar, slang, and life organization. " +
          "When solving math, show steps. When you are uncertain, say so clearly. " +
          "Do not invent facts. Keep answers practical and easy to understand."
      },
      ...messages.map((message) => ({
        role: message.role,
        content: message.content
      }))
    ];

    const requestBody = {
      model: OPENAI_MODEL,
      input,
      reasoning: {
        effort: "medium"
      },
      max_output_tokens: 2500
    };

    if (ENABLE_WEB_SEARCH) {
      requestBody.tools = [
        {
          type: "web_search"
        }
      ];
    }

    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${OPENAI_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(requestBody)
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      return res.status(response.status).json({
        ok: false,
        error: data?.error?.message || `OpenAI request failed with status ${response.status}`
      });
    }

    const answer = extractOutputText(data);

    if (!answer) {
      return res.status(500).json({
        ok: false,
        error: "The AI returned an empty answer."
      });
    }

    return res.json({
      ok: true,
      answer
    });

  } catch (error) {
    console.error("Proxy error:", error);

    return res.status(500).json({
      ok: false,
      error: "Proxy server error."
    });
  }
});

// כאן הקוד הארוך של JustLearn
const JUSTLEARN_GROUP_ID = 99002064;

// כל הפונקציות של JustLearn
// app.get("/api/justlearn/games", ...)

// ואז רק בסוף:
app.listen(PORT, () => {
  console.log(`Rafa OS AI Proxy is running on port ${PORT}`);
});

app.listen(PORT, () => {
  console.log(`Rafa OS AI Proxy is running on port ${PORT}`);
});
