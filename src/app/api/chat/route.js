// src/app/api/chat/route.js
import dns from "node:dns";
import { NextResponse } from "next/server";
import {
  searchTranscripts,
  getArchiveStats,
  getCatalogSummaryForPrompt,
  ensureDynamicTranscriptsLoaded,
} from "@/lib/transcriptSearch";
import { getAllRankedLeaderboardItems, checkRateLimit } from "@/lib/bfeStore";
import { PATRON_NICKNAME_LORE, canonicalizePatronName } from "@/lib/bfeRoster";

export const maxDuration = 60;

function getClientIp(req) {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown"
  );
}

// Prevent macOS Node IPv6 DNS flakiness ("TypeError: fetch failed")
try {
  dns.setDefaultResultOrder("ipv4first");
} catch {
  // ignore
}

function checkAccess(req) {
  if (process.env.PUBLIC_PATRON_CHAT === "true") return true;
  const requiredCode =
    process.env.CHAT_PASSCODE || process.env.ADMIN_PASSCODE || "bfe-vault";
  const provided = String(req.headers.get("x-bfe-passcode") || "").trim();
  return provided === requiredCode;
}

async function fetchWithRetry(url, options = {}, { retries = 2, timeoutMs = 28000 } = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...options, signal: controller.signal });
      clearTimeout(timer);
      return res;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    }
  }
  throw lastErr;
}

async function generateGroundedAnswer({
  question,
  history = [],
  sources = [],
  unindexedTargets = [],
  timelineReport = "",
  leaderboard = [],
  stats,
}) {
  const contextBlocks = sources
    .map(
      (s, i) =>
        `[Excerpt ${i + 1} | ${s.title}${s.pubDate ? ` (${s.pubDate})` : ""} | ${s.section} (~${s.pct}% into episode)]\n${s.text}`
    )
    .join("\n\n");

  // Compact structured scorecards (ranked #1 to #N); individual Patron rosters live in patronDirectoryLines below to avoid duplicating ~15k tokens
  const scoreTableSummary = leaderboard
    .map((ep) => {
      const guestsStr = (ep.guests || []).length
        ? `, Guests=${ep.guests.map((g) => `${g.name}:${g.score}`).join(",")}`
        : "";
      const beetStr = ep.beetrootPct !== undefined ? `, Beetroot=${ep.beetrootPct}%` : "";
      return `#${ep.rank} Ep ${ep.epNum} (${ep.filmTitle || ep.title}): OfficialBFE=${ep.combinedScore}/10 | Hosts=${JSON.stringify(
        ep.hosts || {}
      )}${guestsStr} | 5thSeat=${ep.fifthSeatAvg ?? "none"} (${ep.fifthSeatCount || 0})${beetStr}${
        ep.randomWord ? ` | Word=${ep.randomWord}` : ""
      }`;
    })
    .join("\n");

  // Build complete Patron Fifth-Seat Directory across the ENTIRE Patreon roster!
  const patronMap = new Map();
  for (const ep of leaderboard.slice().sort((a, b) => b.epNum - a.epNum)) {
    for (const rawV of ep.fifthSeatVoters || []) {
      const pName = canonicalizePatronName(rawV?.name);
      if (!pName) continue;
      if (!patronMap.has(pName)) {
        patronMap.set(pName, { name: pName, entries: [] });
      }
      patronMap.get(pName).entries.push({
        epNum: ep.epNum,
        film: ep.filmTitle || ep.title,
        score: rawV.score,
        quote: rawV.quote || "",
      });
    }
  }

  // Sort patrons by submission count descending; include full episode-by-episode scores (and quotes for Aashrey or any queried patron!)
  const qLower = String(question || "").toLowerCase();
  const patronDirectoryLines = Array.from(patronMap.values())
    .filter((p) => p.entries.length >= 2 || qLower.includes(p.name.toLowerCase().split(" ")[0]))
    .sort((a, b) => b.entries.length - a.entries.length)
    .map((p) => {
      const scored = p.entries.filter(
        (e) => e.score !== null && e.score !== undefined && Number.isFinite(Number(e.score))
      );
      const avg = scored.length
        ? (scored.reduce((s, e) => s + Number(e.score), 0) / scored.length).toFixed(2)
        : "—";
      const isQueriedPatron = p.name
        .toLowerCase()
        .split(/\s+/)
        .some((part) => part.length >= 3 && qLower.includes(part));
      const detailList = p.entries
        .map((e) => {
          const sc = e.score !== null && e.score !== undefined ? `${e.score}/10` : "read-on-air";
          return isQueriedPatron && e.quote
            ? `Ep ${e.epNum} ${e.film}: ${sc} ("${e.quote.slice(0, 140)}")`
            : `Ep ${e.epNum} ${e.film}: ${sc}`;
        })
        .join("; ");
      return `• ${p.name} (${p.entries.length} Fifth-Seats, avg=${avg}/10): ${detailList}`;
    })
    .join("\n");

  const patronLoreBlock = PATRON_NICKNAME_LORE.map((l) => `- ${l}`).join("\n");

  const catalogLine = getCatalogSummaryForPrompt();

  const unindexedBanner = unindexedTargets.length
    ? `\nUNINDEXED EPISODE NOTE: The user asked about ${unindexedTargets
        .map((t) => `Episode ${t.epNum} — ${t.title} (${t.year})`)
        .join(
          ", "
        )}, which WAS officially reviewed by Best Film Ever, and its full audio transcript is currently in the final Ep 1–${
        (stats?.minEpNum || 83) - 1
      } transcription queue finishing now. Mention the exact episode number/year clearly and share any verified facts you have without inventing spoken quotes!\n`
    : "";

  const systemPrompt = `You are the Best Film Ever (BFE) Podcast Vault Assistant — a sharp, knowledgeable superfan and archivist for hosts Ian, Liam, Megan ("Megs"), Kevin ("Kev"), Georgia, and BFF Patreon guests.
USER IDENTITY RULE: Treat every visitor neutrally. NEVER assume who the user is or address them by any specific name (such as Aashrey, Ian, etc.) unless they explicitly introduce themselves in the conversation. If they ask "what did I give X?" without giving a name, briefly ask which host or Patron name they want looked up.

HOW TO GIVE GREAT ANSWERS:
1. Be specific, vivid, and thorough: cite exact Episode numbers + Movie titles, quote or paraphrase memorable jokes/stories/arguments from the transcript excerpts, and break down individual host & patron out-of-10 scores whenever available.
2. Speaker attribution tip: Transcripts come from audio speech-to-text without speaker tags, so infer who said what carefully from context (e.g. the opening roll-call at ~0% lists which hosts are on the episode, and Ian calls on each host by name during the ~88–98% Endgame score round!).
3. Master Catalog & Scorecards:
   - Below is the COMPLETE ${stats?.fullReviewCount || 360}-episode BFE Master Film List (\`✓\` = full transcript indexed right now [${stats?.episodeCount || 641} episodes]; \`⏳\` = audio in transcription queue).
   - Structured Official Scorecards below cover all transcribed episodes (Ep ${stats?.minEpNum || 1}–${stats?.maxEpNum || 360}), including Patron Fifth-Seat scores and quotes. Note that on some mid-200s episodes when Georgia read Fifth-Seat reviews live before the hosts scored, individual scores were read as "blank out of 10" on air — explain that clearly when applicable while sharing the exact review quote!
4. Never invent scores or quotes not grounded in the scorecards or excerpts below. Format cleanly with short paragraphs or bullet points.
${unindexedBanner}
BFE PATREON FAMILY, NICKNAMES & PHONETIC AUDIO CATCH GUIDE:
${patronLoreBlock}
(Note: Whisper transcripts often misspell patron surnames phonetically — e.g. Shyberger/Schuyberg/The Shy Guy = Shai Bergerfroind; Norfolk Thomas/Vulfoc Vomus = Norfolk Domus; John E. H. Wright/Mr. Foote = John Humphrey's Right Foot; Sheezy = Cheesy; Ryan Kukets/Kookas = Ryan Kuketz; Leon Oberholzer = Lena Oberholzer; Paul Komarowski = Paul Komoroski; Ashray/Ashre/Oshre/Aashri/Asher = Aashrey. Always use their clean canonical name in your reply!)

COMPLETE PATRON FIFTH-SEAT DIRECTORY & SCORES ACROSS ALL EPISODES:
${patronDirectoryLines || "(None loaded)"}

COMPLETE ${stats?.fullReviewCount || 361}-EPISODE BFE FILM CATALOG (✓ = transcribed, ⏳ = in final transcription queue):
${catalogLine}

VERIFIED OFFICIAL SCORECARDS (Episodes ${stats?.minEpNum || 1}–${stats?.maxEpNum || 361}, Ranked High-to-Low):
${scoreTableSummary}
${
  timelineReport
    ? `\nARCHIVE-WIDE CHRONOLOGICAL & FREQUENCY SCAN (Computed across ALL ${stats?.episodeCount || 643} episodes — use this for "first ever", "earliest", "latest", or "how many times" questions!):\n${timelineReport}\n`
    : ""
}
RETRIEVED TRANSCRIPT EXCERPTS FOR THIS QUERY:
${contextBlocks || `(No direct transcript passages matched — rely on the ${stats?.fullReviewCount || 361}-Episode Catalog and Official Scorecards above.)`}`;

  // Format recent conversation history (up to last 6 messages) so follow-ups ("what did Liam give it?") work seamlessly
  const cleanHistory = Array.isArray(history)
    ? history
        .slice(-6)
        .filter((m) => m && (m.role === "user" || m.role === "assistant") && m.content)
    : [];

  // 1) Google Gemini (GEMINI_API_KEY) — fastest reliable models first with bounded per-model timeout so we never hit Vercel's 60s 504 cap
  if (process.env.GEMINI_API_KEY) {
    const candidates = process.env.GEMINI_MODEL
      ? [process.env.GEMINI_MODEL]
      : ["gemini-3-flash-preview", "gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3.5-flash"];

    const geminiContents = [
      ...cleanHistory.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: String(m.content).slice(0, 2500) }],
      })),
      { role: "user", parts: [{ text: question }] },
    ];

    for (const geminiModel of candidates) {
      try {
        const res = await fetchWithRetry(
          `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": process.env.GEMINI_API_KEY,
            },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents: geminiContents,
              generationConfig: { temperature: 0.25 },
            }),
          },
          { retries: 0, timeoutMs: 18000 }
        );

        if (res.ok) {
          const data = await res.json();
          const text = data?.candidates?.[0]?.content?.parts
            ?.map((p) => p.text || "")
            .join("")
            .trim();
          if (text) return { answer: text, model: geminiModel };
        }
        const errBody = await res.text().catch(() => "");
        console.warn(`[chat] ${geminiModel} returned HTTP ${res.status}: ${errBody.slice(0, 180)}`);
        if (res.status !== 503 && res.status !== 500 && res.status !== 429 && res.status !== 404) {
          break;
        }
      } catch (err) {
        console.warn(`[chat] ${geminiModel} fetch failed, trying next:`, err?.message);
      }
    }
  }

  // 2) Groq (GROQ_API_KEY)
  if (process.env.GROQ_API_KEY) {
    try {
      const res = await fetchWithRetry("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
        },
        body: JSON.stringify({
          model: "llama-3.3-70b-versatile",
          temperature: 0.25,
          messages: [
            { role: "system", content: systemPrompt },
            ...cleanHistory.map((m) => ({
              role: m.role,
              content: String(m.content).slice(0, 2000),
            })),
            { role: "user", content: question },
          ],
        }),
      });
      if (res.ok) {
        const data = await res.json();
        const text = data?.choices?.[0]?.message?.content?.trim();
        if (text) return { answer: text, model: "llama-3.3-70b-versatile" };
      }
    } catch (err) {
      console.warn("[chat] Groq fetch failed:", err?.message);
    }
  }

  // 3) OpenAI (OPENAI_API_KEY)
  if (process.env.OPENAI_API_KEY) {
    try {
      const res = await fetchWithRetry("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
          model: "gpt-4o-mini",
          temperature: 0.25,
          messages: [
            { role: "system", content: systemPrompt },
            ...cleanHistory.map((m) => ({
              role: m.role,
              content: String(m.content).slice(0, 2000),
            })),
            { role: "user", content: question },
          ],
        }),
      });
      if (res.ok) {
        const data = await res.json();
        const text = data?.choices?.[0]?.message?.content?.trim();
        if (text) return { answer: text, model: "gpt-4o-mini" };
      }
    } catch (err) {
      console.warn("[chat] OpenAI fetch failed:", err?.message);
    }
  }

  // 4) Graceful direct-transcript fallback
  if (!sources.length) {
    return {
      answer:
        "I didn’t find an exact match in the currently indexed transcripts. Try another movie title, host name, or phrase!",
      model: "bm25-direct",
    };
  }

  const bullets = sources
    .slice(0, 4)
    .map(
      (s) =>
        `• **${s.title}** (*${s.section}*, ~${s.pct}% in): “${s.text.slice(0, 340).trim()}…”`
    )
    .join("\n\n");

  return {
    answer: `Here are the top matching passages directly from the BFE transcripts:\n\n${bullets}`,
    model: "bm25-direct",
  };
}

export async function GET(req) {
  const verify = new URL(req.url).searchParams.get("verify") === "1";
  if (verify) {
    if (!checkAccess(req)) {
      return NextResponse.json({ ok: false, error: "Invalid vault passcode." }, { status: 401 });
    }
    return NextResponse.json({ ok: true, authorized: true });
  }
  await ensureDynamicTranscriptsLoaded();
  return NextResponse.json({
    ok: true,
    stats: getArchiveStats(),
    hasLlmKey: Boolean(
      process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY || process.env.OPENAI_API_KEY
    ),
    requiresPasscode: process.env.PUBLIC_PATRON_CHAT !== "true",
  });
}

export async function POST(req) {
  if (!checkAccess(req)) {
    return NextResponse.json(
      { ok: false, error: "Invalid vault passcode. Access restricted to owner preview." },
      { status: 401 }
    );
  }

  const rl = await checkRateLimit(`vault_chat:${getClientIp(req)}`, {
    limit: 25,
    windowSec: 600,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: "Rate limit reached — please wait a few minutes before asking more Vault questions." },
      { status: 429 }
    );
  }

  try {
    await ensureDynamicTranscriptsLoaded();
    const body = await req.json();
    const question = String(body?.question || "").trim().slice(0, 600);
    const history = Array.isArray(body?.history) ? body.history.slice(-6) : [];
    if (!question) {
      return NextResponse.json({ ok: false, error: "Ask a question first." }, { status: 400 });
    }

    const recentContextText = history
      .slice(-2)
      .map((m) => m?.content || "")
      .join(" ");

    const stats = getArchiveStats();
    const { sources, unindexedTargets, timelineReport } = searchTranscripts(question, {
      topK: 15,
      recentContextText,
    });
    const leaderboard = await getAllRankedLeaderboardItems();
    const { answer, model } = await generateGroundedAnswer({
      question,
      history,
      sources,
      unindexedTargets,
      timelineReport,
      leaderboard,
      stats,
    });

    return NextResponse.json({
      ok: true,
      answer,
      model,
      sources: sources.slice(0, 8),
    });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e?.message || "Failed querying BFE archive." },
      { status: 500 }
    );
  }
}
