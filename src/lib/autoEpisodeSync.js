// src/lib/autoEpisodeSync.js
import dns from "node:dns";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import seedEpisodes from "@/data/seedEpisodes.json";
import episodeTmdbMap from "@/data/episodeTmdbMap.json";
import { getEpisodesFromRss } from "@/lib/podcast";
import { getEpisodeNumberIfFullReview } from "@/lib/episodeMeta";
import { canonicalizePatronName } from "@/lib/bfeRoster";
import {
  readBfeState,
  writeBfeState,
  readDynamicTranscriptsFromKv,
  saveDynamicTranscriptToKv,
  computeCombinedEpisodeScore,
} from "@/lib/bfeStore";
import {
  searchMovie,
  getMovieDetails,
  getMovieCredits,
  getPersonDetailsCached,
  calculateAgeAtRelease,
} from "@/lib/tmdb";

try {
  dns.setDefaultResultOrder("ipv4first");
} catch {
  // ignore
}

const CORPUS_GZ_PATH = path.join(process.cwd(), "src/data/transcriptCorpus.json.gz");
const EXTRA_TRANSCRIPTS_DIR = path.join(process.cwd(), "src/data/synced-transcripts");

const GEMINI_MODELS = [
  "gemini-3.6-flash",
  "gemini-3.5-flash",
  "gemini-3-flash-preview",
  "gemini-3.5-flash-lite",
];

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchWithRetry(url, options = {}, { retries = 3, timeoutMs = 180000 } = {}) {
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
        await sleep(1200 * Math.pow(2, attempt));
      }
    }
  }
  throw lastErr;
}

export function chunkTranscript(text, wordsPerChunk = 420, overlap = 60) {
  const words = String(text || "")
    .split(/\s+/)
    .filter(Boolean);
  const chunks = [];
  const step = Math.max(1, wordsPerChunk - overlap);
  for (let start = 0; start < words.length; start += step) {
    const end = Math.min(words.length, start + wordsPerChunk);
    const pct = Math.round((start / Math.max(1, words.length)) * 100);
    const sec =
      pct < 12
        ? "Intro, Patreon Shoutouts & GIF of the Week"
        : pct < 26
          ? "Morning Report & Host Banter"
          : pct < 68
            ? "Film Deep Dive & Scene Breakdown"
            : pct < 86
              ? "Endgame (Money Money Money, Age Game & Categories)"
              : "Good/Bad/Ebes, Fifth-Seat & Final Verdicts";
    chunks.push({ p: pct, s: sec, t: words.slice(start, end).join(" ") });
    if (end >= words.length) break;
  }
  return chunks;
}

function getStaticIndexedSets() {
  const slugs = new Set();
  const epNums = new Set();

  if (fs.existsSync(CORPUS_GZ_PATH)) {
    try {
      const parsed = JSON.parse(
        zlib.gunzipSync(fs.readFileSync(CORPUS_GZ_PATH)).toString("utf-8")
      );
      for (const ep of parsed.episodes || []) {
        if (ep.slug) slugs.add(ep.slug);
        if (ep.epNum) epNums.add(Number(ep.epNum));
      }
    } catch {
      // ignore
    }
  }

  if (fs.existsSync(EXTRA_TRANSCRIPTS_DIR)) {
    try {
      for (const f of fs.readdirSync(EXTRA_TRANSCRIPTS_DIR)) {
        if (!f.endsWith(".json")) continue;
        const ep = JSON.parse(fs.readFileSync(path.join(EXTRA_TRANSCRIPTS_DIR, f), "utf-8"));
        if (ep?.slug) slugs.add(ep.slug);
        if (ep?.epNum) epNums.add(Number(ep.epNum));
      }
    } catch {
      // ignore
    }
  }

  return { slugs, epNums };
}

function findMp3FrameSync(buf, approxOffset) {
  if (approxOffset <= 0) return 0;
  if (approxOffset >= buf.length) return buf.length;
  const maxScan = Math.min(buf.length - 2, approxOffset + 8192);
  for (let i = approxOffset; i < maxScan; i++) {
    if (buf[i] === 0xff && (buf[i + 1] & 0xe0) === 0xe0) {
      return i;
    }
  }
  return approxOffset;
}

function sliceMp3OnFrameBoundaries(buf, targetSliceBytes = 44 * 1024 * 1024) {
  if (buf.length <= targetSliceBytes * 1.15) return [buf];
  const numSlices = Math.ceil(buf.length / targetSliceBytes);
  const step = Math.floor(buf.length / numSlices);
  const slices = [];
  let start = 0;
  for (let i = 1; i < numSlices; i++) {
    const end = findMp3FrameSync(buf, i * step);
    slices.push(buf.subarray(start, end));
    start = end;
  }
  slices.push(buf.subarray(start));
  return slices;
}

async function transcribeSingleMp3SliceWithGemini(sliceBuf, displayName, geminiKey) {
  const startRes = await fetchWithRetry(
    "https://generativelanguage.googleapis.com/upload/v1beta/files",
    {
      method: "POST",
      headers: {
        "x-goog-api-key": geminiKey,
        "X-Goog-Upload-Protocol": "resumable",
        "X-Goog-Upload-Command": "start",
        "X-Goog-Upload-Header-Content-Length": String(sliceBuf.length),
        "X-Goog-Upload-Header-Content-Type": "audio/mpeg",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ file: { display_name: displayName } }),
    },
    { retries: 2, timeoutMs: 45000 }
  );
  if (!startRes.ok) {
    throw new Error(`Gemini upload init (${startRes.status}): ${await startRes.text()}`);
  }
  const uploadUrl = startRes.headers.get("x-goog-upload-url");
  if (!uploadUrl) throw new Error("Missing x-goog-upload-url header");

  const upRes = await fetchWithRetry(
    uploadUrl,
    {
      method: "POST",
      headers: {
        "Content-Length": String(sliceBuf.length),
        "X-Goog-Upload-Offset": "0",
        "X-Goog-Upload-Command": "upload, finalize",
      },
      body: sliceBuf,
    },
    { retries: 2, timeoutMs: 180000 }
  );
  if (!upRes.ok) {
    throw new Error(`Gemini byte upload (${upRes.status}): ${await upRes.text()}`);
  }
  let fileInfo = (await upRes.json())?.file;

  try {
    let polls = 0;
    while (fileInfo?.state === "PROCESSING" && polls < 20) {
      await sleep(2500);
      polls += 1;
      const pollRes = await fetchWithRetry(
        `https://generativelanguage.googleapis.com/v1beta/${fileInfo.name}`,
        { headers: { "x-goog-api-key": geminiKey } },
        { retries: 2, timeoutMs: 20000 }
      );
      if (pollRes.ok) fileInfo = await pollRes.json();
      else break;
    }

    const models = process.env.GEMINI_MODEL ? [process.env.GEMINI_MODEL] : GEMINI_MODELS;
    let lastErr = "";

    for (const model of models) {
      const genRes = await fetchWithRetry(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": geminiKey,
          },
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [
                  {
                    fileData: {
                      mimeType: "audio/mpeg",
                      fileUri: fileInfo.uri,
                    },
                  },
                  {
                    text: "Transcribe all spoken dialogue in this podcast audio segment word-for-word in English as plain text. When movie song clips play, transcribe any host commentary over them without repeating song lyrics endlessly. Do not summarize or skip any spoken sections.",
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0.1,
              maxOutputTokens: 65536,
            },
          }),
        },
        { retries: 3, timeoutMs: 240000 }
      );

      if (genRes.ok) {
        const data = await genRes.json();
        const txt = (
          data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || ""
        ).trim();
        if (txt.length > 200) return txt;
      } else {
        lastErr = `${model} (${genRes.status}): ${(await genRes.text()).slice(0, 200)}`;
        if (genRes.status === 429) {
          await sleep(8000);
        }
      }
    }
    throw new Error(`Gemini slice transcription failed: ${lastErr}`);
  } finally {
    if (fileInfo?.name) {
      await fetchWithRetry(
        `https://generativelanguage.googleapis.com/v1beta/${fileInfo.name}`,
        { method: "DELETE", headers: { "x-goog-api-key": geminiKey } },
        { retries: 0, timeoutMs: 10000 }
      ).catch(() => {});
    }
  }
}

export async function transcribeMp3ViaGemini(buf, slug, geminiKey) {
  const slices = sliceMp3OnFrameBoundaries(buf, 44 * 1024 * 1024);
  const results = new Array(slices.length);
  const concurrency = 4;

  for (let i = 0; i < slices.length; i += concurrency) {
    const batch = slices.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async (sliceBuf, j) => {
        const idx = i + j;
        results[idx] = await transcribeSingleMp3SliceWithGemini(
          sliceBuf,
          `${slug.slice(0, 36)}_p${idx + 1}`,
          geminiKey
        );
      })
    );
  }

  return results.join("\n");
}

async function fetchAndTranscribeMp3ViaGemini(audioUrl, slug, geminiKey) {
  // Probe Content-Length via HEAD so 170MB 3-hour episodes stream in 4 parallel HTTP Range slices
  let totalBytes = 0;
  let supportsRanges = false;
  try {
    const headRes = await fetchWithRetry(audioUrl, { method: "HEAD" }, { retries: 2, timeoutMs: 20000 });
    if (headRes.ok) {
      totalBytes = Number(headRes.headers.get("content-length") || 0);
      supportsRanges =
        String(headRes.headers.get("accept-ranges") || "").toLowerCase().includes("bytes") &&
        totalBytes > 48 * 1024 * 1024;
    }
  } catch {
    // fall back to single GET
  }

  if (supportsRanges && totalBytes > 0) {
    const numSlices = Math.min(5, Math.max(2, Math.ceil(totalBytes / (42 * 1024 * 1024))));
    const step = Math.floor(totalBytes / numSlices);
    const ranges = [];
    for (let i = 0; i < numSlices; i++) {
      const start = i * step;
      const end = i === numSlices - 1 ? totalBytes - 1 : (i + 1) * step - 1;
      ranges.push({ idx: i, start, end });
    }

    const parts = await Promise.all(
      ranges.map(async ({ idx, start, end }) => {
        const r = await fetchWithRetry(
          audioUrl,
          { headers: { Range: `bytes=${start}-${end}` } },
          { retries: 3, timeoutMs: 120000 }
        );
        if (!r.ok && r.status !== 206) {
          throw new Error(`Range download slice ${idx + 1} failed: HTTP ${r.status}`);
        }
        let sliceBuf = Buffer.from(await r.arrayBuffer());
        if (idx > 0) {
          const syncOff = findMp3FrameSync(sliceBuf, 0);
          if (syncOff > 0 && syncOff < sliceBuf.length) {
            sliceBuf = sliceBuf.subarray(syncOff);
          }
        }
        return transcribeSingleMp3SliceWithGemini(
          sliceBuf,
          `${slug.slice(0, 36)}_p${idx + 1}`,
          geminiKey
        );
      })
    );
    return parts.join("\n");
  }

  const audioRes = await fetchWithRetry(audioUrl, {}, { retries: 3, timeoutMs: 180000 });
  if (!audioRes.ok) {
    throw new Error(`Failed downloading audio: HTTP ${audioRes.status}`);
  }
  const mp3Buf = Buffer.from(await audioRes.arrayBuffer());
  return transcribeMp3ViaGemini(mp3Buf, slug, geminiKey);
}

export async function extractEpisodeStructuredIntel({ ep, epNum, transcriptText, geminiKey }) {
  const full = String(transcriptText || "");
  const introSlice = full.slice(0, 22000);
  const endgameSlice = full.length > 26000 ? full.slice(-78000) : "";
  const combinedExcerpt = endgameSlice
    ? `=== EPISODE INTRO & GIF OF THE WEEK SEGMENT ===\n${introSlice}\n\n=== EPISODE ENDGAME, AGE GAME, RANDOM WORD, FIFTH-SEAT, HOST SCORES & NEXT WEEK OUTRO ===\n${endgameSlice}`
    : introSlice;

  const prompt = `You are extracting exact structured data from Best Film Ever Podcast Episode ${epNum}: "${ep.title}".

Carefully read the Intro and Endgame/Verdicts transcript sections below and return ONLY valid JSON matching this exact schema:
{
  "filmTitle": "Exact movie title reviewed in this episode (without year or episode number)",
  "filmYear": "4-digit release year string if mentioned, else empty string",
  "hosts": {
    "ian": number_or_omit,
    "liam": number_or_omit,
    "megan": number_or_omit,
    "georgia": number_or_omit,
    "kevin": number_or_omit
  },
  "guests": [
    { "name": "Guest Name (e.g. Amy, Shai Bergerfroind, Dwayne Smith)", "score": 8.5 }
  ],
  "fifthSeats": [
    {
      "name": "Listener/Patron Name read in the Fifth Seat segment",
      "score": 8,
      "thoughts": "Clean 1-2 sentence summary of their review read on air"
    }
  ],
  "beetrootPct": null,
  "ageGameActors": [
    "Exact Actor Full Name 1 in the order played during The Age Game",
    "Exact Actor Full Name 2"
  ],
  "randomWord": "Exact #BFERandomWord chosen for GIF of the Week during the Endgame (single word or short phrase, Title Case)",
  "randomWordHint": "Short attribution note, e.g. 'Chosen by Amy at the start of the Episode ${epNum} Endgame.'",
  "previousGifWinnerName": "Name of the listener/host who won last week's GIF of the Week in the intro, or empty string",
  "nextEpisode": {
    "episodeNum": ${epNum + 1},
    "title": "Exact movie title announced at the very end for NEXT week's episode (${epNum + 1}), or empty string if unannounced",
    "year": "4-digit release year of next week's movie if known, else empty string",
    "pickNote": "Short note on why next week's film was picked (e.g. 'Patreon Poll Winner', 'Megan\\'s Pick', 'Christmas Month'), or empty string"
  }
}

Rules:
- Only include hosts in "hosts" who actually gave an out-of-10 score on this episode (half-points like 7.5 or 8.5 are common for hosts; Patron Fifth-Seat scores are integers 1-10 or null if no number was given).
- Do NOT put core hosts (Ian, Liam, Megan/Megs, Georgia, Kevin/Kev) inside "guests". Put special guests (like Amy, Jim, Hermes Auslander, Shai Bergerfroind, Dwayne Smith, James DeGuzman) in "guests".
- Known Patron Fifth-Seat names (fix phonetic transcription typos!): Aashrey (often transcribed Ashray/Ashre/Oshre/Asher), Shai Bergerfroind (Shyberger/The Shy Guy), Richard, Ariannah, James DeGuzman (JDG), Paul Komoroski, Lena Oberholzer (Delina Oberholzer), Juleen, Dirk Diggler, Ryan Kuketz, Norfolk Domus, Cheesy.
- In "ageGameActors", list ONLY the actors whose ages were guessed in "The Age Game" segment, in exact play order!
- Return strictly JSON.`;

  const models = process.env.GEMINI_MODEL ? [process.env.GEMINI_MODEL] : GEMINI_MODELS;
  let parsed = null;

  for (const model of models) {
    const res = await fetchWithRetry(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": geminiKey,
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: `${prompt}\n\n${combinedExcerpt}` }] }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: "application/json",
          },
        }),
      },
      { retries: 1, timeoutMs: 60000 }
    );
    if (res.ok) {
      const data = await res.json();
      const rawJson = (
        data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || ""
      ).trim();
      try {
        parsed = JSON.parse(rawJson.replace(/^```json\s*|\s*```$/g, ""));
        if (parsed && typeof parsed === "object") break;
      } catch {
        // try next model
      }
    }
  }

  if (!parsed) {
    throw new Error(`Failed extracting structured JSON for Episode ${epNum}`);
  }

  return parsed;
}

function normPersonName(s) {
  return String(s || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export async function resolveAgeGameCastFromTmdb(tmdbId, actorNames = []) {
  if (!tmdbId || !Array.isArray(actorNames) || actorNames.length < 3) return null;
  try {
    const [details, credits] = await Promise.all([
      getMovieDetails(tmdbId),
      getMovieCredits(tmdbId),
    ]);
    const releaseDate = details?.release_date;
    const castList = Array.isArray(credits?.cast) ? credits.cast : [];
    if (!releaseDate || !castList.length) return null;

    const matchedCast = [];
    const usedIds = new Set();

    for (const rawTarget of actorNames) {
      const targetNorm = normPersonName(rawTarget);
      if (!targetNorm) continue;
      const targetParts = targetNorm.split(" ").filter(Boolean);
      const lastToken = targetParts[targetParts.length - 1];

      let hit =
        castList.find((c) => !usedIds.has(c.id) && normPersonName(c.name) === targetNorm) ||
        castList.find((c) => {
          if (usedIds.has(c.id)) return false;
          const cn = normPersonName(c.name);
          return cn.includes(targetNorm) || targetNorm.includes(cn);
        }) ||
        castList.find((c) => {
          if (usedIds.has(c.id) || !lastToken || lastToken.length < 4) return false;
          const cParts = normPersonName(c.name).split(" ");
          return cParts[cParts.length - 1] === lastToken;
        });

      if (hit) {
        usedIds.add(hit.id);
        matchedCast.push(hit);
      }
    }

    if (matchedCast.length < 3) return null;

    const people = await Promise.all(
      matchedCast.map((c) => getPersonDetailsCached(c.id).catch(() => null))
    );

    const resolved = [];
    for (let i = 0; i < matchedCast.length; i++) {
      const c = matchedCast[i];
      const p = people[i];
      const age = calculateAgeAtRelease(p?.birthday, releaseDate);
      if (age === null) continue;
      resolved.push({
        id: c.id,
        name: c.name,
        character: c.character || "",
        profilePath: c.profile_path || "",
        ageAtRelease: age,
      });
    }

    if (resolved.length < 3) return null;
    return {
      onAirMatched: true,
      cast: resolved,
    };
  } catch (e) {
    console.warn("[autoEpisodeSync] Age Game TMDB resolution failed:", e?.message);
    return null;
  }
}

function makeSlugSimple(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function addDaysIsoDate(baseIso, days) {
  const d = baseIso ? new Date(baseIso) : new Date();
  const base = Number.isNaN(d.getTime()) ? new Date() : d;
  const next = new Date(base.getTime() + days * 86400 * 1000);
  return next.toISOString().slice(0, 10);
}

function nextSundayCutoffIso(episodeDateYmd) {
  const d = new Date(`${episodeDateYmd}T18:00:00Z`);
  if (Number.isNaN(d.getTime())) {
    return new Date(Date.now() + 5 * 86400 * 1000).toISOString();
  }
  // Cutoff is 2 days before Tuesday release (Sunday 18:00 UTC)
  return new Date(d.getTime() - 2 * 86400 * 1000).toISOString();
}

export async function applyExtractedEpisodeToBfeState({
  ep,
  epNum,
  wordCount,
  intel,
  tmdbId,
  filmYear,
  ageGameEntry,
  nextEpTmdb,
}) {
  const cleanHosts = {};
  for (const k of ["ian", "liam", "megan", "georgia", "kevin"]) {
    const val = Number(intel?.hosts?.[k]);
    if (intel?.hosts?.[k] !== undefined && intel?.hosts?.[k] !== null && Number.isFinite(val)) {
      cleanHosts[k] = val;
    }
  }

  const cleanGuests = (Array.isArray(intel?.guests) ? intel.guests : [])
    .filter((g) => g?.name && Number.isFinite(Number(g.score)))
    .map((g) => ({
      name: canonicalizePatronName(g.name, { epNum }) || String(g.name).trim(),
      score: Number(g.score),
    }));

  const cleanFifthVoters = (Array.isArray(intel?.fifthSeats) ? intel.fifthSeats : [])
    .filter((v) => v?.name)
    .map((v) => {
      const numScore =
        v.score !== null && v.score !== undefined && v.score !== "" && Number.isFinite(Number(v.score))
          ? Number(v.score)
          : null;
      return {
        name: canonicalizePatronName(v.name, { epNum }) || String(v.name).trim(),
        score: numScore,
        quote: String(v.thoughts || v.quote || "").trim(),
      };
    });

  const scoredVoters = cleanFifthVoters.filter((v) => v.score !== null);
  const fifthSeatAvg = scoredVoters.length
    ? Math.round((scoredVoters.reduce((s, v) => s + v.score, 0) / scoredVoters.length) * 100) / 100
    : null;
  const fifthSeatCount = cleanFifthVoters.length;

  const combinedScore = computeCombinedEpisodeScore({
    hosts: cleanHosts,
    guests: cleanGuests,
    fifthSeatAvg,
  });

  const filmTitle = String(intel?.filmTitle || "").trim() || ep.title;
  const randomWord = String(intel?.randomWord || "").trim();

  const episodeRecord = {
    epNum,
    title: ep.title,
    slug: ep.slug,
    wordCount,
    hasTranscript: true,
    filmTitle,
    year: filmYear || String(intel?.filmYear || ""),
    tmdbId: tmdbId || null,
    hosts: cleanHosts,
    ...(cleanGuests.length ? { guests: cleanGuests } : {}),
    ...(fifthSeatCount > 0
      ? {
          fifthSeatAvg,
          fifthSeatCount,
          fifthSeatVoters: cleanFifthVoters,
        }
      : {}),
    combinedScore,
    ...(randomWord ? { randomWord } : {}),
  };

  await writeBfeState(
    (draft) => {
      draft.episodeOverrides = draft.episodeOverrides || {};
      draft.episodeOverrides[String(epNum)] = episodeRecord;

      if (ageGameEntry?.cast?.length >= 3) {
        draft.ageGameOverrides = draft.ageGameOverrides || {};
        draft.ageGameOverrides[String(epNum)] = ageGameEntry;
      }

      // 1) Only rotate live schedule & GIF rounds if this episode is >= the highest aired/open episode (ignore pre-seeded "upcoming" slots!)
      draft.schedule = Array.isArray(draft.schedule) ? draft.schedule : [];
      draft.fifthSeats = draft.fifthSeats || {};
      const maxAiredOrOpenSchedEp = draft.schedule.reduce(
        (mx, s) => (s.status === "upcoming" ? mx : Math.max(mx, Number(s.episodeNum) || 0)),
        0
      );
      const isLatestRelease = epNum >= maxAiredOrOpenSchedEp;

      let currentSched = draft.schedule.find((s) => Number(s.episodeNum) === Number(epNum));
      if (!currentSched && isLatestRelease) {
        const epYmd = ep.isoDate ? ep.isoDate.slice(0, 10) : new Date().toISOString().slice(0, 10);
        currentSched = {
          id: `ep-${epNum}-${makeSlugSimple(filmTitle).slice(0, 24)}`,
          title: filmTitle,
          year: filmYear || String(intel?.filmYear || ""),
          tmdbId: tmdbId || null,
          episodeNum: epNum,
          episodeDate: epYmd,
          cutoffIso: nextSundayCutoffIso(epYmd),
          pickNote: "",
          googleFormUrl: "",
          status: "closed",
        };
        draft.schedule.unshift(currentSched);
      } else if (currentSched) {
        currentSched.status = "closed";
        if (tmdbId && !currentSched.tmdbId) currentSched.tmdbId = tmdbId;
      }

      if (currentSched) {
        const existingFifth = Array.isArray(draft.fifthSeats[currentSched.id])
          ? draft.fifthSeats[currentSched.id]
          : [];
        for (const e of existingFifth) {
          e.readOnAir = true;
        }
        const existingNames = new Set(
          existingFifth.map((e) => canonicalizePatronName(e.name, { epNum }).toLowerCase())
        );
        for (let i = 0; i < cleanFifthVoters.length; i++) {
          const v = cleanFifthVoters[i];
          const key = canonicalizePatronName(v.name, { epNum }).toLowerCase();
          if (!key || existingNames.has(key)) continue;
          existingNames.add(key);
          existingFifth.push({
            id: `auto-5th-${epNum}-${i + 1}`,
            name: v.name,
            score: v.score,
            thoughts: v.quote,
            hostQuestion: "",
            source: "transcript_verified",
            readOnAir: true,
            createdAt: ep.isoDate || new Date().toISOString(),
          });
        }
        draft.fifthSeats[currentSched.id] = existingFifth;
      }

      // 2) Open NEXT week's announced film (Episode epNum + 1) ONLY when processing the latest episode
      const nextTitle = String(intel?.nextEpisode?.title || "").trim();
      const nextEpNum = Number(intel?.nextEpisode?.episodeNum || epNum + 1);
      if (isLatestRelease && nextTitle && nextEpNum === epNum + 1) {
        const existingNext = draft.schedule.find((s) => Number(s.episodeNum) === nextEpNum);
        for (const s of draft.schedule) {
          if (s.status === "open" && Number(s.episodeNum) <= epNum) {
            s.status = "closed";
          }
        }
        if (existingNext) {
          existingNext.status = "open";
          draft.schedule.sort((a, b) =>
            a.status === "open" ? -1 : b.status === "open" ? 1 : (b.episodeNum || 0) - (a.episodeNum || 0)
          );
        } else {
          const nextEpDate = addDaysIsoDate(ep.isoDate || new Date().toISOString(), 7);
          const nextId = `ep-${nextEpNum}-${makeSlugSimple(nextTitle).slice(0, 24)}`;
          draft.schedule.unshift({
            id: nextId,
            title: nextEpTmdb?.title || nextTitle,
            year: nextEpTmdb?.year || String(intel?.nextEpisode?.year || ""),
            tmdbId: nextEpTmdb?.id || null,
            episodeNum: nextEpNum,
            episodeDate: nextEpDate,
            cutoffIso: nextSundayCutoffIso(nextEpDate),
            pickNote: String(intel?.nextEpisode?.pickNote || "").trim() || `Episode ${nextEpNum}`,
            googleFormUrl: "",
            status: "open",
          });
          draft.fifthSeats[nextId] = draft.fifthSeats[nextId] || [];
        }
      }

      // 3) Rotate #BFERandomWord GIF of the Week round ONLY when processing the latest episode
      draft.gifRounds = Array.isArray(draft.gifRounds) ? draft.gifRounds : [];
      if (isLatestRelease) {
        const prevWinnerRaw = String(intel?.previousGifWinnerName || "").trim();
        for (const r of draft.gifRounds) {
          if (Number(r.epNum) < epNum && r.status === "open") {
            r.status = "closed";
            if (
              !r.winnerEntryId &&
              prevWinnerRaw &&
              Array.isArray(r.entries) &&
              r.entries.length > 0
            ) {
              const targetWinner = canonicalizePatronName(prevWinnerRaw, { epNum }).toLowerCase();
              const found = r.entries.find(
                (ent) =>
                  canonicalizePatronName(ent.name, { epNum }).toLowerCase().includes(targetWinner) ||
                  String(ent.name || "")
                    .toLowerCase()
                    .includes(prevWinnerRaw.toLowerCase())
              );
              if (found) r.winnerEntryId = found.id;
            }
          }
        }

        if (randomWord && !draft.gifRounds.some((r) => Number(r.epNum) === epNum)) {
          const nextEpDate = addDaysIsoDate(ep.isoDate || new Date().toISOString(), 7);
          draft.gifRounds.unshift({
            id: `ep-${epNum}-${makeSlugSimple(randomWord).slice(0, 24)}`,
            epNum,
            filmTitle,
            randomWord,
            hint:
              String(intel?.randomWordHint || "").trim() ||
              `Secret Endgame word from Episode ${epNum} (${filmTitle}).`,
            closesIso: nextSundayCutoffIso(nextEpDate),
            status: "open",
            winnerEntryId: null,
            entries: [],
          });
        }
      }

      return draft;
    },
    { type: "auto_sync_episode", epNum, slug: ep.slug, filmTitle, randomWord }
  );

  return episodeRecord;
}

export async function syncNewEpisodesAutomatically({ maxToProcess = 1 } = {}) {
  const geminiKey = process.env.GEMINI_API_KEY;
  if (!geminiKey) {
    return { ok: false, error: "Missing GEMINI_API_KEY for automatic audio sync." };
  }

  const [rssEpisodes, dynamicTranscripts, state] = await Promise.all([
    getEpisodesFromRss({ forceFresh: true }),
    readDynamicTranscriptsFromKv({ fresh: true }),
    readBfeState({ fresh: true }),
  ]);

  const { slugs: staticSlugs, epNums: staticEpNums } = getStaticIndexedSets();
  const dynamicSlugs = new Set(dynamicTranscripts.map((e) => e.slug));
  const dynamicEpNums = new Set(dynamicTranscripts.map((e) => e.epNum).filter(Boolean));

  const isTranscriptIndexed = (ep) => {
    const epNum = getEpisodeNumberIfFullReview(ep.title);
    if (staticSlugs.has(ep.slug) || dynamicSlugs.has(ep.slug)) return true;
    if (epNum !== null && (staticEpNums.has(epNum) || dynamicEpNums.has(epNum))) return true;
    return false;
  };

  // ONLY auto-sync recent episodes published within the last 21 days (prevents ancient unscored 2020-2021 specials from hijacking the live schedule!)
  const LOOKBACK_MS = 21 * 86400 * 1000;
  const nowMs = Date.now();
  const dynamicBySlug = new Map(dynamicTranscripts.map((e) => [e.slug, e]));
  const missingFull = [];
  const missingExtras = [];

  for (const ep of rssEpisodes) {
    if (!ep.audioUrl) continue;
    const pubMs = ep.isoDate ? Date.parse(ep.isoDate) : Date.parse(ep.pubDate || "");
    if (!Number.isFinite(pubMs) || nowMs - pubMs > LOOKBACK_MS) continue;

    const epNum = getEpisodeNumberIfFullReview(ep.title);
    const hasTx = isTranscriptIndexed(ep);
    const hasScorecard =
      epNum !== null &&
      Boolean(seedEpisodes[String(epNum)] || state?.episodeOverrides?.[String(epNum)]);

    if (epNum !== null && epNum >= 360 && (!hasTx || !hasScorecard)) {
      missingFull.push({ ep, epNum, hasTx, hasScorecard });
    } else if (epNum === null && !hasTx) {
      missingExtras.push({ ep, epNum: null, hasTx: false, hasScorecard: true });
    }
  }

  const queue = [...missingFull, ...missingExtras].slice(0, maxToProcess);
  if (!queue.length) {
    return {
      ok: true,
      upToDate: true,
      rssTotalEpisodes: rssEpisodes.length,
      processed: [],
    };
  }

  const processed = [];

  for (const item of queue) {
    const { ep, epNum } = item;
    let transcriptText = "";
    let record = dynamicBySlug.get(ep.slug) || null;

    if (record?.chunks?.length) {
      transcriptText = record.chunks.map((c) => c.t || "").join("\n");
    } else {
      transcriptText = await fetchAndTranscribeMp3ViaGemini(ep.audioUrl, ep.slug, geminiKey);
      const words = transcriptText.split(/\s+/).filter(Boolean).length;
      record = {
        epNum,
        isFull: epNum !== null,
        title: ep.title,
        slug: ep.slug,
        pubDate: ep.pubDate,
        audioUrl: ep.audioUrl,
        words,
        chunks: chunkTranscript(transcriptText),
      };
      await saveDynamicTranscriptToKv(ep.slug, record);
    }
    const words = record.words || transcriptText.split(/\s+/).filter(Boolean).length;

    let extractedEpisode = null;
    if (epNum !== null) {
      const intel = await extractEpisodeStructuredIntel({
        ep,
        epNum,
        transcriptText,
        geminiKey,
      });

      // Resolve current episode TMDB ID & release year
      const schedMatch = (state?.schedule || []).find((s) => Number(s.episodeNum) === epNum);
      const mapMatch = episodeTmdbMap[String(epNum)];
      let tmdbId = schedMatch?.tmdbId || mapMatch?.tmdbId || null;
      let filmYear = schedMatch?.year || mapMatch?.year || String(intel?.filmYear || "");

      if (!tmdbId && intel?.filmTitle) {
        const searchHits = await searchMovie(intel.filmTitle, {
          year: filmYear || undefined,
        }).catch(() => []);
        if (searchHits[0]?.id) {
          tmdbId = searchHits[0].id;
          if (!filmYear && searchHits[0].release_date) {
            filmYear = String(searchHits[0].release_date).slice(0, 4);
          }
        }
      }

      const ageGameEntry = tmdbId
        ? await resolveAgeGameCastFromTmdb(tmdbId, intel?.ageGameActors || [])
        : null;

      let nextEpTmdb = null;
      if (intel?.nextEpisode?.title) {
        const nextHits = await searchMovie(intel.nextEpisode.title, {
          year: intel.nextEpisode.year || undefined,
        }).catch(() => []);
        if (nextHits[0]?.id) {
          nextEpTmdb = {
            id: nextHits[0].id,
            title: nextHits[0].title || intel.nextEpisode.title,
            year: nextHits[0].release_date
              ? String(nextHits[0].release_date).slice(0, 4)
              : String(intel.nextEpisode.year || ""),
          };
        }
      }

      extractedEpisode = await applyExtractedEpisodeToBfeState({
        ep,
        epNum,
        wordCount: words,
        intel,
        tmdbId,
        filmYear,
        ageGameEntry,
        nextEpTmdb,
      });

      processed.push({
        slug: ep.slug,
        epNum,
        words,
        extractedEpisode,
        ageGameActorsCount: ageGameEntry?.cast?.length || 0,
        nextEpisode: intel?.nextEpisode || null,
        previousGifWinnerName: intel?.previousGifWinnerName || "",
      });
    } else {
      processed.push({
        slug: ep.slug,
        epNum: null,
        words,
      });
    }
  }

  return {
    ok: true,
    upToDate: false,
    rssTotalEpisodes: rssEpisodes.length,
    remainingCount: missingFull.length + missingExtras.length - processed.length,
    processed,
  };
}
