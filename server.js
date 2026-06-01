import express from "express";

const app = express();
app.use(express.json({ limit: "1mb" }));

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const ROBLOX_SHARED_SECRET = process.env.ROBLOX_SHARED_SECRET;
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-5.5";
const ENABLE_WEB_SEARCH = String(process.env.ENABLE_WEB_SEARCH || "false").toLowerCase() === "true";

const AI_PROVIDER = String(process.env.AI_PROVIDER || "openai").toLowerCase();
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;
const OPENROUTER_MODEL = process.env.OPENROUTER_MODEL || "openrouter/free";

const PORT = process.env.PORT || 3000;
const JUSTLEARN_GROUP_ID = 99002064;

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

function checkRobloxSecret(req, res) {
  if (!ROBLOX_SHARED_SECRET) {
    res.status(500).json({
      ok: false,
      error: "ROBLOX_SHARED_SECRET is missing in Render Environment Variables."
    });
    return false;
  }

  const secret = req.header("x-roblox-secret");

  if (secret !== ROBLOX_SHARED_SECRET) {
    res.status(401).json({
      ok: false,
      error: "Unauthorized request. ROBLOX_SHARED_SECRET does not match."
    });
    return false;
  }

  return true;
}

async function getJson(url) {
  const response = await fetch(url, {
    method: "GET",
    headers: {
      "User-Agent": "RafaOS-JustLearn/1.0"
    }
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      data?.errors?.[0]?.message ||
      data?.error ||
      `Request failed with status ${response.status}`
    );
  }

  return data;
}

function normalizeGroupGame(item) {
  const universeId = Number(item.id || item.universeId || item.universeID || 0);

  const rootPlaceId = Number(
    item.rootPlaceId ||
    item.rootPlaceID ||
    item.rootPlace?.id ||
    item.rootPlace?.placeId ||
    item.placeId ||
    0
  );

  return {
    universeId,
    rootPlaceId,
    name: String(item.name || item.Name || "Untitled Study World"),
    description: String(item.description || ""),
    creatorName: item.creator?.name || item.creatorName || "JustLearn",
    visits: Number(item.placeVisits || item.visits || 0),
    playing: Number(item.playing || 0),
    updated: item.updated || item.updatedAt || null,
    icon: ""
  };
}

async function getGameDetailsByUniverseIds(games) {
  const ids = games
    .map((game) => game.universeId)
    .filter((id) => id && id > 0);

  if (ids.length === 0) return games;

  const detailsByUniverse = new Map();

  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const url = `https://games.roblox.com/v1/games?universeIds=${chunk.join(",")}`;
    const data = await getJson(url);

    for (const item of data.data || []) {
      detailsByUniverse.set(Number(item.id), item);
    }
  }

  for (const game of games) {
    const details = detailsByUniverse.get(Number(game.universeId));

    if (details) {
      game.name = details.name || game.name;
      game.description = details.description || game.description;
      game.rootPlaceId = Number(details.rootPlaceId || game.rootPlaceId || 0);
      game.visits = Number(details.visits || game.visits || 0);
      game.playing = Number(details.playing || game.playing || 0);
      game.updated = details.updated || game.updated;
    }
  }

  return games;
}

async function addGameIcons(games) {
  const ids = games
    .map((game) => game.universeId)
    .filter((id) => id && id > 0);

  if (ids.length === 0) return games;

  const iconsByUniverse = new Map();

  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);

    const url =
      `https://thumbnails.roblox.com/v1/games/icons?universeIds=${chunk.join(",")}` +
      `&size=150x150&format=Png&isCircular=false`;

    const data = await getJson(url);

    for (const item of data.data || []) {
      iconsByUniverse.set(Number(item.targetId), item.imageUrl || "");
    }
  }

  for (const game of games) {
    game.icon = iconsByUniverse.get(Number(game.universeId)) || "";
  }

  return games;
}

async function fetchGroupGamesWithFilter(accessFilter) {
  let allGames = [];
  let cursor = null;

  for (let page = 0; page < 10; page++) {
    const cursorPart = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";

    const url =
      `https://games.roblox.com/v2/groups/${JUSTLEARN_GROUP_ID}/games` +
      `?accessFilter=${encodeURIComponent(accessFilter)}` +
      `&limit=100&sortOrder=Asc${cursorPart}`;

    const data = await getJson(url);

    const pageGames = Array.isArray(data.data)
      ? data.data.map(normalizeGroupGame)
      : [];

    allGames.push(...pageGames);

    cursor = data.nextPageCursor;

    if (!cursor) break;
  }

  return allGames;
}

async function fetchJustLearnGames() {
  let allGames = [];

  try {
    allGames = await fetchGroupGamesWithFilter("2");
  } catch (_firstError) {
    allGames = await fetchGroupGamesWithFilter("Public");
  }

  const unique = [];
  const seen = new Set();

  for (const game of allGames) {
    const key = game.universeId || game.rootPlaceId;

    if (!key || seen.has(key)) continue;

    seen.add(key);
    unique.push(game);
  }

  await getGameDetailsByUniverseIds(unique);
  await addGameIcons(unique);

  return unique
    .filter((game) => game.rootPlaceId && game.rootPlaceId > 0)
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

app.get("/", (_req, res) => {
  res.json({
    ok: true,
    name: "Rafa OS AI Proxy",
    provider: AI_PROVIDER,
    openaiModel: OPENAI_MODEL,
    openrouterModel: OPENROUTER_MODEL,
    webSearch: ENABLE_WEB_SEARCH,
    justLearnGroupId: JUSTLEARN_GROUP_ID
  });
});

app.post("/api/chat", async (req, res) => {
  try {
    if (!checkRobloxSecret(req, res)) return;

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

const systemPrompt =
  "You are Rafa AI inside Rafa OS. " +
  "Return ONLY the final answer to the user. " +
  "Never write XML tags like <assistant>, </assistant>, <user>, </user>, <system>, or </system>. " +
  "Do not use Markdown formatting unless the user specifically asks for it. " +
  "Do not write hidden reasoning, chain-of-thought, analysis, internal thoughts, system status, or explanations of what you are doing. " +
  "Do not mention prompts, developer instructions, context, pending messages, or the word Thinking. " +
  "Answer in the same language the user writes: Hebrew, English, or Russian. " +
  "If the user writes in Hebrew, answer in Hebrew. If the user writes in English, answer in English. If the user writes in Russian, answer in Russian. " +
  "Be clear, useful, accurate, and practical. " +
  "Help with studies, math, history, writing, Roblox Studio, Lua code, business administration, productivity, grammar, slang, and life organization. " +
  "When solving math, show clean steps, but do not reveal internal reasoning. " +
  "If you are uncertain, say so clearly. Keep normal answers concise unless the user asks for detail.";

    if (AI_PROVIDER === "openrouter") {
      if (!OPENROUTER_API_KEY) {
        return res.status(500).json({
          ok: false,
          error: "OPENROUTER_API_KEY is missing in Render Environment Variables."
        });
      }

      const openRouterMessages = [
        {
          role: "system",
          content: systemPrompt
        },
        ...messages.map((message) => ({
          role: message.role === "assistant" ? "assistant" : "user",
          content: message.content
        }))
      ];

      const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${OPENROUTER_API_KEY}`,
          "Content-Type": "application/json",
          "HTTP-Referer": "https://www.roblox.com",
          "X-OpenRouter-Title": "Rafa OS"
        },
        body: JSON.stringify({
          model: OPENROUTER_MODEL,
          messages: openRouterMessages,
          max_tokens: 1200,
          temperature: 0.7
        })
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        return res.status(response.status).json({
          ok: false,
          error:
            data?.error?.message ||
            data?.error ||
            `OpenRouter request failed with status ${response.status}`
        });
      }

      const answer = data?.choices?.[0]?.message?.content;

      if (!answer) {
        return res.status(500).json({
          ok: false,
          error: "OpenRouter returned an empty answer."
        });
      }

      return res.json({
        ok: true,
        answer
      });
    }

    if (!OPENAI_API_KEY) {
      return res.status(500).json({
        ok: false,
        error: "OPENAI_API_KEY is missing in Render Environment Variables."
      });
    }

    const input = [
      {
        role: "developer",
        content: systemPrompt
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

app.get("/api/justlearn/games", async (req, res) => {
  try {
    if (!checkRobloxSecret(req, res)) return;

    const games = await fetchJustLearnGames();

    return res.json({
      ok: true,
      groupId: JUSTLEARN_GROUP_ID,
      games,
      count: games.length,
      updatedAt: new Date().toISOString()
    });

  } catch (error) {
    console.error("JustLearn error:", error);

    return res.status(500).json({
      ok: false,
      error: "Could not load JustLearn group games.",
      details: String(error?.message || error)
    });
  }
});

app.listen(PORT, () => {
  console.log(`Rafa OS AI Proxy is running on port ${PORT}`);
});
