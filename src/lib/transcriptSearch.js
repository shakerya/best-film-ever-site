// src/lib/transcriptSearch.js
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import episodeTmdbMap from "@/data/episodeTmdbMap.json";
import {
  PHONETIC_PHRASE_REPLACEMENTS,
  PHONETIC_TOKEN_ALIASES,
} from "@/lib/bfeRoster";
import { readDynamicTranscriptsFromKv, readBfeState } from "@/lib/bfeStore";

const CORPUS_GZ_PATH = path.join(process.cwd(), "src/data/transcriptCorpus.json.gz");
const STATS_JSON_PATH = path.join(process.cwd(), "src/data/transcriptStats.json");
const EXTRA_TRANSCRIPTS_DIR = path.join(process.cwd(), "src/data/synced-transcripts");

const STOPWORDS = new Set([
  "the", "and", "for", "that", "this", "with", "you", "are", "was", "were", "have", "has",
  "had", "not", "but", "what", "when", "where", "who", "why", "how", "from", "they", "them",
  "their", "there", "about", "into", "out", "just", "like", "did", "does", "say", "said",
  "talk", "talked", "episode", "episodes", "movie", "movies", "film", "films", "best", "ever",
  "bfe", "podcast", "pod", "tell", "give", "gave", "can", "could", "would", "should", "think",
  "thought", "thoughts", "guys", "hosts", "host", "review", "reviewed",
]);

// Single-word movie titles that collide with everyday English words unless capitalized/quoted

// Query-framing / operator words that express intent (chronology, counts, bit origins) rather than transcript content
const META_QUERY_WORDS = new Set([
  "first", "earliest", "oldest", "last", "latest", "recent", "ever", "never",
  "mention", "mentioned", "mentions", "mentioning", "time", "times", "many",
  "often", "count", "total", "name", "named", "names", "called", "start",
  "started", "starting", "begin", "began", "origin", "origins", "appear", "appeared",
  "appears", "heard", "hear", "bring", "brought", "episode", "episodes", "show",
  "pod", "podcast", "bfe", "thing", "things", "bit", "bits", "gag", "joke",
  "formed", "form", "create", "created", "become", "became", "tradition",
  "double", "twice", "repeat", "repeated", "repeating", "echo", "saying",
  "catchphrase", "phrase", "history", "story", "come", "came", "happen", "happened",
]);
const AMBIGUOUS_SINGLE_WORD_TITLES = new Set([
  "it", "up", "us", "her", "big", "saw", "heat", "crash", "hook", "mask", "cars", "elf",
  "ted", "argo", "dune", "life", "snatch", "speed", "seven", "se7en", "drive", "taken",
  "signs", "twins", "ghost", "alien", "rocky", "fargo", "blade", "clerks", "scream",
]);

let cachedIndex = null;
let cachedSyncedCount = -1;
let cachedStats = null;
let cachedStatsSyncedCount = -1;
let cachedCatalogMatchers = null;
let dynamicCloudEpisodes = [];
let dynamicCatalogOverrides = {};

export async function ensureDynamicTranscriptsLoaded({ revalidate } = {}) {
  try {
    const [cloudEps, state] = await Promise.all([
      readDynamicTranscriptsFromKv({ revalidate }),
      readBfeState({ revalidate }).catch(() => null),
    ]);
    const prevCount = dynamicCloudEpisodes.length;
    const nextArr = Array.isArray(cloudEps) ? cloudEps : [];
    const nextOverrides = state?.episodeOverrides || {};
    if (
      nextArr.length !== prevCount ||
      Object.keys(nextOverrides).length !== Object.keys(dynamicCatalogOverrides).length
    ) {
      dynamicCloudEpisodes = nextArr;
      dynamicCatalogOverrides = nextOverrides;
      cachedIndex = null;
      cachedStats = null;
      cachedCatalogMatchers = null;
    }
  } catch {
    // non-fatal
  }
}

function getSyncedFileCount() {
  let fsCount = 0;
  try {
    if (fs.existsSync(EXTRA_TRANSCRIPTS_DIR)) {
      fsCount = fs.readdirSync(EXTRA_TRANSCRIPTS_DIR).filter((f) => f.endsWith(".json")).length;
    }
  } catch {
    fsCount = 0;
  }
  return fsCount + dynamicCloudEpisodes.length * 1000;
}

function normTitle(str) {
  return String(str || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’‘`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function getCombinedCatalogMap() {
  const combined = { ...(episodeTmdbMap || {}) };
  for (const [k, ov] of Object.entries(dynamicCatalogOverrides || {})) {
    if (!combined[k] && (ov?.filmTitle || ov?.title)) {
      combined[k] = {
        epNum: Number(k),
        title: ov.filmTitle || ov.title,
        year: ov.year || "",
        tmdbId: ov.tmdbId || null,
      };
    }
  }
  return combined;
}

function getCatalogMatchers() {
  if (cachedCatalogMatchers) return cachedCatalogMatchers;
  const list = [];
  for (const [epKey, item] of Object.entries(getCombinedCatalogMap())) {
    const epNum = Number(epKey);
    const title = String(item?.title || "").trim();
    if (!epNum || !title) continue;
    const norm = normTitle(title);
    if (!norm) continue;
    const words = norm.split(" ").filter(Boolean);
    // Also strip leading "the " for titles >= 2 non-article words (e.g. "The Departed" -> "departed" if >= 7 chars, "The Shawshank Redemption" -> "shawshank redemption")
    const strippedThe = norm.startsWith("the ") ? norm.slice(4).trim() : "";
    const variants = [norm];
    if (
      strippedThe &&
      (strippedThe.includes(" ") || (strippedThe.length >= 7 && !AMBIGUOUS_SINGLE_WORD_TITLES.has(strippedThe)))
    ) {
      variants.push(strippedThe);
    }
    list.push({
      epNum,
      title,
      year: item?.year || "",
      norm,
      wordCount: words.length,
      variants,
    });
  }
  // Match longest titles first so "Batman Returns" matches before "Batman"
  list.sort((a, b) => b.norm.length - a.norm.length);
  cachedCatalogMatchers = list;
  return cachedCatalogMatchers;
}

export function detectCatalogEpisodesInText(rawText, { maxMatches = 3 } = {}) {
  const raw = String(rawText || "");
  const norm = normTitle(raw);
  if (!norm) return [];

  const matched = new Map();

  // 1) Explicit episode numbers ("ep 113", "episode 358", "#83")
  const combinedMap = getCombinedCatalogMap();
  const epRegex = /\b(?:episode|ep\.?)\s*(\d{1,3})\b|#(\d{1,3})\b/gi;
  let m;
  while ((m = epRegex.exec(raw)) !== null) {
    const num = Number(m[1] || m[2]);
    const entry = combinedMap[String(num)];
    if (num && entry) {
      matched.set(num, { epNum: num, title: entry.title, year: entry.year || "" });
    }
  }

  // 2) Canonical movie title match against all 358 reviewed films
  let consumedNorm = ` ${norm} `;
  for (const item of getCatalogMatchers()) {
    if (matched.size >= maxMatches) break;
    if (matched.has(item.epNum)) continue;

    for (const v of item.variants) {
      const isSingleWord = !v.includes(" ");
      if (isSingleWord) {
        if (v === "300") {
          if (!/(?:["'“”]\s*300\s*["'“”]|(?:\bmovie|\bfilm|\bepisode|\breview|\bin|\bon)\s+300\b)/i.test(raw)) {
            continue;
          }
        } else if (v.length < 4) {
          // Very short titles ("Up", "It", "Us", "Her", "Big", "Saw", "Elf", "Ted") require quotes or capitalized title context
          const capTitle = escapeRegex(item.title);
          const strictRe = new RegExp(
            `(?:["'“”]${capTitle}["'“”]|\\b(?:in|on|for|about|review(?:ed)?|watch(?:ed)?|give|gave|score(?:d)?)\\s+${capTitle}\\b)`,
          );
          if (!strictRe.test(raw)) continue;
        } else if (AMBIGUOUS_SINGLE_WORD_TITLES.has(v)) {
          const capTitle = escapeRegex(item.title);
          const semiStrictRe = new RegExp(
            `(?:["'“”]${capTitle}["'“”]|\\b${capTitle}\\b)`
          );
          if (!semiStrictRe.test(raw)) continue;
        }
      }

      const re = new RegExp(`\\b${escapeRegex(v)}\\b`, "i");
      if (re.test(consumedNorm)) {
        matched.set(item.epNum, { epNum: item.epNum, title: item.title, year: item.year });
        // Blank out matched span so substring titles don't double-match
        consumedNorm = consumedNorm.replace(re, " ");
        break;
      }
    }
  }

  return Array.from(matched.values()).slice(0, maxMatches);
}

function readAllTranscriptEpisodesRaw() {
  let episodes = [];
  if (fs.existsSync(CORPUS_GZ_PATH)) {
    const gzBuf = fs.readFileSync(CORPUS_GZ_PATH);
    const parsed = JSON.parse(zlib.gunzipSync(gzBuf).toString("utf-8"));
    episodes = Array.isArray(parsed?.episodes) ? parsed.episodes : [];
  }

  const existingSlugs = new Set(episodes.map((e) => e.slug));
  const existingEpNums = new Set(episodes.map((e) => e.epNum).filter(Boolean));

  // Merge any newly synced/backfilled transcripts written by scripts/sync-episodes.mjs
  if (fs.existsSync(EXTRA_TRANSCRIPTS_DIR)) {
    for (const file of fs.readdirSync(EXTRA_TRANSCRIPTS_DIR)) {
      if (!file.endsWith(".json")) continue;
      try {
        const extraEp = JSON.parse(
          fs.readFileSync(path.join(EXTRA_TRANSCRIPTS_DIR, file), "utf-8")
        );
        if (
          extraEp?.slug &&
          !existingSlugs.has(extraEp.slug) &&
          !(extraEp.epNum && existingEpNums.has(Number(extraEp.epNum)))
        ) {
          episodes.push(extraEp);
          existingSlugs.add(extraEp.slug);
          if (extraEp.epNum) existingEpNums.add(Number(extraEp.epNum));
        }
      } catch {
        // ignore malformed file
      }
    }
  }

  // Merge cloud-synced dynamic transcripts from Upstash Redis (for episodes released after build)
  for (const cloudEp of dynamicCloudEpisodes) {
    if (
      cloudEp?.slug &&
      !existingSlugs.has(cloudEp.slug) &&
      !(cloudEp.epNum && existingEpNums.has(Number(cloudEp.epNum)))
    ) {
      episodes.push(cloudEp);
      existingSlugs.add(cloudEp.slug);
      if (cloudEp.epNum) existingEpNums.add(Number(cloudEp.epNum));
    }
  }
  return episodes;
}

function normalizePhoneticPhrases(raw) {
  // Strip English possessives ('s / ’s) BEFORE phrase & token matching so "Duane Smith's" -> "dwayne smith"
  let s = String(raw || "")
    .toLowerCase()
    .replace(/['’]s\b/g, "");
  for (const [re, replacement] of PHONETIC_PHRASE_REPLACEMENTS) {
    s = s.replace(re, replacement);
  }
  return s;
}

function tokenize(text) {
  return normalizePhoneticPhrases(text)
    .replace(/['’]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t))
    .map((t) => PHONETIC_TOKEN_ALIASES.get(t) || t);
}

function loadCorpus() {
  const currentSynced = getSyncedFileCount();
  if (cachedIndex && cachedSyncedCount === currentSynced) return cachedIndex;

  const episodes = readAllTranscriptEpisodesRaw();

  // Build inverted document frequency stats across chunks for fast BM25 scoring
  const df = new Map();
  const docs = [];
  const docsByEpNum = new Map();

  for (const ep of episodes) {
    const titleLower = String(ep.title || "").toLowerCase();
    const titleTokens = new Set(tokenize(ep.title));
    const parsedDate = ep.pubDate ? new Date(ep.pubDate) : null;
    const pubIso =
      parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : "";
    // Total-order timestamp fallback for Pocket Casts episodes (Ep 301-358) missing RSS pubDate
    const sortTs = pubIso
      ? Date.parse(pubIso)
      : ep.epNum
        ? Date.UTC(2020, 2, 10) + Number(ep.epNum) * 7 * 86400 * 1000
        : Date.UTC(2025, 0, 1);
    const epDocs = [];
    const totalChunks = (ep.chunks || []).length;

    for (let idx = 0; idx < totalChunks; idx++) {
      const ch = ep.chunks[idx];
      const toks = tokenize(ch.t);
      const tf = new Map();
      for (const tok of toks) {
        tf.set(tok, (tf.get(tok) || 0) + 1);
      }
      for (const tok of tf.keys()) {
        df.set(tok, (df.get(tok) || 0) + 1);
      }
      const docObj = {
        docId: `${ep.slug}#${idx}`,
        chunkIdx: idx,
        totalChunks,
        epNum: ep.epNum,
        isFull: ep.isFull,
        title: ep.title,
        titleLower,
        titleTokens,
        slug: ep.slug,
        pubDate: ep.pubDate || "",
        pubIso,
        sortTs,
        pcUrl: ep.pcUrl,
        words: ep.words,
        pct: ch.p,
        section: ch.s,
        text: ch.t,
        tokList: toks,
        len: toks.length,
        tf,
      };
      docs.push(docObj);
      epDocs.push(docObj);
    }

    if (ep.epNum) {
      docsByEpNum.set(Number(ep.epNum), epDocs);
    }
  }

  const avgLen = docs.length
    ? docs.reduce((s, d) => s + d.len, 0) / docs.length
    : 350;

  const indexedEpNums = new Set(docsByEpNum.keys());

  cachedIndex = {
    episodeCount: episodes.length,
    fullReviewCount: episodes.filter((e) => e.isFull).length,
    extrasCount: episodes.filter((e) => !e.isFull).length,
    totalWords: episodes.reduce((s, e) => s + (e.words || 0), 0),
    chunkCount: docs.length,
    indexedEpNums,
    docsByEpNum,
    episodesMeta: episodes.map((e) => ({
      epNum: e.epNum,
      isFull: e.isFull,
      title: e.title,
      slug: e.slug,
      words: e.words,
    })),
    df,
    docs,
    avgLen,
  };

  cachedSyncedCount = currentSynced;
  return cachedIndex;
}

export function getArchiveStats() {
  const currentSynced = getSyncedFileCount();
  if (cachedStats && cachedStatsSyncedCount === currentSynced) {
    return cachedStats;
  }
  // Fast zero-gunzip path when no uncompacted local files exist beyond transcriptCorpus.json.gz
  let localExtraCount = 0;
  try {
    if (fs.existsSync(EXTRA_TRANSCRIPTS_DIR)) {
      localExtraCount = fs.readdirSync(EXTRA_TRANSCRIPTS_DIR).filter((f) => f.endsWith(".json")).length;
    }
  } catch {
    localExtraCount = 0;
  }
  if (localExtraCount === 0 && fs.existsSync(STATS_JSON_PATH)) {
    try {
      const precomputed = JSON.parse(fs.readFileSync(STATS_JSON_PATH, "utf-8"));
      if (precomputed?.episodeCount) {
        let extraFull = 0;
        let extraOther = 0;
        let extraWords = 0;
        let extraChunks = 0;
        let maxEp = precomputed.maxEpNum || 0;
        for (const ep of dynamicCloudEpisodes) {
          if (ep.epNum && precomputed.maxEpNum && Number(ep.epNum) <= precomputed.maxEpNum) continue;
          if (ep.isFull) extraFull += 1;
          else extraOther += 1;
          if (ep.epNum && Number(ep.epNum) > maxEp) maxEp = Number(ep.epNum);
          extraWords += ep.words || 0;
          extraChunks += Array.isArray(ep.chunks) ? ep.chunks.length : 0;
        }
        cachedStats = {
          episodeCount: precomputed.episodeCount + extraFull + extraOther,
          fullReviewCount: precomputed.fullReviewCount + extraFull,
          extrasCount: precomputed.extrasCount + extraOther,
          totalWords: precomputed.totalWords + extraWords,
          chunkCount: precomputed.chunkCount + extraChunks,
          minEpNum: precomputed.minEpNum,
          maxEpNum: maxEp || precomputed.maxEpNum,
        };
        cachedStatsSyncedCount = currentSynced;
        return cachedStats;
      }
    } catch {
      // fall through
    }
  }
  if (cachedIndex && cachedSyncedCount === currentSynced) {
    const epNums = cachedIndex.episodesMeta.map((e) => e.epNum).filter(Boolean);
    cachedStats = {
      episodeCount: cachedIndex.episodeCount,
      fullReviewCount: cachedIndex.fullReviewCount,
      extrasCount: cachedIndex.extrasCount,
      totalWords: cachedIndex.totalWords,
      chunkCount: cachedIndex.chunkCount,
      minEpNum: epNums.length ? Math.min(...epNums) : null,
      maxEpNum: epNums.length ? Math.max(...epNums) : null,
    };
    cachedStatsSyncedCount = currentSynced;
    return cachedStats;
  }

  // Lightweight metadata pass (skips expensive BM25 tokenization across 25,000+ chunks)
  const episodes = readAllTranscriptEpisodesRaw();
  const epNums = [];
  let fullReviewCount = 0;
  let extrasCount = 0;
  let totalWords = 0;
  let chunkCount = 0;

  for (const ep of episodes) {
    if (ep.isFull) fullReviewCount += 1;
    else extrasCount += 1;
    if (ep.epNum) epNums.push(ep.epNum);
    totalWords += ep.words || 0;
    chunkCount += Array.isArray(ep.chunks) ? ep.chunks.length : 0;
  }

  cachedStats = {
    episodeCount: episodes.length,
    fullReviewCount,
    extrasCount,
    totalWords,
    chunkCount,
    minEpNum: epNums.length ? Math.min(...epNums) : null,
    maxEpNum: epNums.length ? Math.max(...epNums) : null,
  };
  cachedStatsSyncedCount = currentSynced;
  return cachedStats;
}

export function getCatalogSummaryForPrompt() {
  const idx = loadCorpus();
  const entries = Object.entries(getCombinedCatalogMap())
    .map(([k, v]) => ({ epNum: Number(k), title: v.title, year: v.year || "" }))
    .sort((a, b) => b.epNum - a.epNum);

  return entries
    .map((e) => {
      const status = idx.indexedEpNums.has(e.epNum) ? "✓" : "⏳";
      return `Ep ${e.epNum}: ${e.title}${e.year ? ` (${e.year})` : ""} [${status}]`;
    })
    .join(" | ");
}

// Check whether all subjectTokens appear within a tight proximity window inside doc.tokList
function hasTightWindowMatch(doc, subjectTokens, maxSpan = 6) {
  if (!subjectTokens.length) return false;
  for (const st of subjectTokens) {
    if (!doc.tf.has(st)) return false;
  }
  if (subjectTokens.length === 1) return true;

  const targetSet = new Set(subjectTokens);
  const arr = doc.tokList || [];
  // Fast contiguous phrase check first
  if (subjectTokens.length === 2) {
    const [t0, t1] = subjectTokens;
    for (let i = 0; i < arr.length - 1; i++) {
      if (arr[i] === t0 && (arr[i + 1] === t1 || arr[i + 2] === t1)) return true;
    }
  }
  // Sliding window proximity check for 2..5 subject tokens
  for (let i = 0; i < arr.length; i++) {
    if (!targetSet.has(arr[i])) continue;
    const found = new Set([arr[i]]);
    const end = Math.min(arr.length, i + maxSpan);
    for (let j = i + 1; j < end; j++) {
      if (targetSet.has(arr[j])) found.add(arr[j]);
    }
    if (found.size === targetSet.size) return true;
  }
  return false;
}

// Check whether subjectTokens repeat back-to-back in doc.tokList (e.g. "dwayne smith dwayne smith")
function hasRepeatedSubjectMatch(doc, subjectTokens) {
  if (!subjectTokens.length) return false;
  const arr = doc.tokList || [];
  const k = subjectTokens.length;
  for (let i = 0; i <= arr.length - k * 2; i++) {
    let firstOk = true;
    for (let j = 0; j < k; j++) {
      if (arr[i + j] !== subjectTokens[j]) {
        firstOk = false;
        break;
      }
    }
    if (!firstOk) continue;
    // Look for second repetition immediately or within 3 intervening words ("say it with me dwayne smith")
    for (let gap = 0; gap <= 4 && i + k + gap + k <= arr.length; gap++) {
      let secondOk = true;
      for (let j = 0; j < k; j++) {
        if (arr[i + k + gap + j] !== subjectTokens[j]) {
          secondOk = false;
          break;
        }
      }
      if (secondOk) return true;
    }
  }
  return false;
}

function compareDocsChronologicallyAsc(a, b) {
  if (a.sortTs !== b.sortTs) return (a.sortTs || 0) - (b.sortTs || 0);
  if (a.epNum && b.epNum && a.epNum !== b.epNum) return a.epNum - b.epNum;
  return (a.chunkIdx || 0) - (b.chunkIdx || 0);
}

function buildCenteredSnippet(text, subjectTokens) {
  const raw = String(text || "").replace(/\s+/g, " ").trim();
  if (raw.length <= 280) return raw;
  const lower = normalizePhoneticPhrases(raw);
  let pos = -1;
  if (subjectTokens.length >= 2) {
    pos = lower.indexOf(subjectTokens.slice(0, 2).join(" "));
  }
  if (pos < 0 && subjectTokens[0]) {
    pos = lower.indexOf(subjectTokens[0]);
  }
  const start = pos > 75 ? pos - 75 : 0;
  return (start > 0 ? "…" : "") + raw.slice(start, start + 290).trim() + "…";
}

export function searchTranscripts(rawQuery, { topK = 14, recentContextText = "" } = {}) {
  const idx = loadCorpus();
  const qLower = String(rawQuery || "").toLowerCase().trim();
  if (!qLower) return { sources: [], targetEpisodes: [], unindexedTargets: [], timelineReport: "" };

  // Detect targeted movie(s) from the question first; if none in current question (e.g. "what score did Liam give it?"),
  // fall back to movies mentioned in the immediately preceding chat turn!
  let detectedCatalog = detectCatalogEpisodesInText(rawQuery, { maxMatches: 3 });
  if (detectedCatalog.length === 0 && recentContextText) {
    detectedCatalog = detectCatalogEpisodesInText(recentContextText, { maxMatches: 2 });
  }

  const indexedTargets = detectedCatalog.filter((t) => idx.indexedEpNums.has(t.epNum));
  const unindexedTargets = detectedCatalog.filter((t) => !idx.indexedEpNums.has(t.epNum));
  const targetEpSet = new Set(indexedTargets.map((t) => t.epNum));

  const combinedQueryForTokens = [
    rawQuery,
    detectedCatalog.length > 0 && !detectCatalogEpisodesInText(rawQuery).length
      ? detectedCatalog.map((d) => d.title).join(" ")
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  const allQueryTokens = tokenize(combinedQueryForTokens);
  // Core subject tokens exclude meta intent words ("first", "mentioned", "double", "thing", "formed")
  const rawSubjectTokens = allQueryTokens.filter((t) => !META_QUERY_WORDS.has(t));
  const subjectTokens = Array.from(new Set(rawSubjectTokens));
  const qTokens = subjectTokens.length > 0 ? subjectTokens : Array.from(new Set(allQueryTokens));

  // Detect if user typed a repeated phrase ("dwayne smith dwayne smith") or asked about a double/echo/repeat bit
  const typedRepeatedSubject =
    subjectTokens.length >= 1 && rawSubjectTokens.length >= subjectTokens.length * 2;
  const wantsDoubleEcho =
    typedRepeatedSubject || /\b(double|twice|echo|repeat|repeated|say\s+it\s+with\s+me)\b/i.test(qLower);

  // Detect chronological / origin / count intent ("first ever", "formed", "started", "origin", "last time", "how many")
  const wantsEarliest =
    wantsDoubleEcho ||
    /\b(first|earliest|oldest|origin|origins|formed|form|create|created|become|became|tradition|begin|began|start|started|debut|ever\s+mention|when\s+was|when\s+did|how\s+did|since\s+when)\b/i.test(
      qLower
    );
  const wantsLatest = /\b(last\s+time|latest|most\s+recent|recently)\b/i.test(qLower);
  const wantsCount = /\b(how\s+many|how\s+often|total\s+times|every\s+episode|all\s+episodes)\b/i.test(qLower);

  // Full-archive chronological & frequency scan (<8ms across all 638 episodes!) whenever 1..5 core subject tokens exist
  let timelineReport = "";
  let earliestChronoDocs = [];
  let latestChronoDocs = [];

  if (subjectTokens.length >= 1 && subjectTokens.length <= 5 && indexedTargets.length === 0) {
    const epFirstMatch = new Map();
    const epFirstRepeatMatch = new Map();

    for (const doc of idx.docs) {
      if (!hasTightWindowMatch(doc, subjectTokens, Math.max(5, subjectTokens.length + 3))) continue;
      const existing = epFirstMatch.get(doc.slug);
      if (!existing || doc.chunkIdx < existing.chunkIdx) {
        epFirstMatch.set(doc.slug, doc);
      }
      if (wantsDoubleEcho && hasRepeatedSubjectMatch(doc, subjectTokens)) {
        const existingRep = epFirstRepeatMatch.get(doc.slug);
        if (!existingRep || doc.chunkIdx < existingRep.chunkIdx) {
          epFirstRepeatMatch.set(doc.slug, doc);
        }
      }
    }

    if (epFirstMatch.size > 0) {
      const sortedMatches = Array.from(epFirstMatch.values()).sort(compareDocsChronologicallyAsc);
      const sortedRepeatMatches = Array.from(epFirstRepeatMatch.values()).sort(
        compareDocsChronologicallyAsc
      );

      earliestChronoDocs =
        wantsDoubleEcho && sortedRepeatMatches.length > 0
          ? [...sortedRepeatMatches.slice(0, 5), ...sortedMatches.slice(0, 2)]
          : sortedMatches.slice(0, 6);
      latestChronoDocs = sortedMatches.slice(-5).reverse();

      const fmtRow = (d, rankLabel) => {
        const dateStr = d.pubIso ? d.pubIso.slice(0, 10) : "2025/2026";
        const epTag = d.epNum ? `Ep ${d.epNum}` : "Bonus/Extra";
        return `${rankLabel} ${epTag} (${dateStr}) — ${d.title} [~${d.pct}% in]: "${buildCenteredSnippet(
          d.text,
          subjectTokens
        )}"`;
      };

      const fullMatches = sortedMatches.filter((d) => d.isFull).length;
      const extraMatches = sortedMatches.length - fullMatches;

      const lines = [
        `Subject tokens matched: [${subjectTokens.join(" ")}]`,
        `Total matching episodes across all ${idx.episodeCount} BFE episodes: ${sortedMatches.length} episodes (${fullMatches} Full Reviews + ${extraMatches} Bonus Extras)`,
        `EARLIEST OVERALL MENTIONS (Oldest #1 = very first mention ever):`,
        ...sortedMatches.slice(0, 5).map((d, i) => `  #${i + 1} Oldest: ${fmtRow(d, "")}`),
      ];

      if (sortedRepeatMatches.length > 0) {
        lines.push(
          `EARLIEST DOUBLE / REPEATED ECHO MENTIONS ("${subjectTokens.join(" ")} ... ${subjectTokens.join(" ")}" back-to-back — ${sortedRepeatMatches.length} episodes total):`,
          ...sortedRepeatMatches.slice(0, 6).map((d, i) => `  #${i + 1} Earliest Double-Echo: ${fmtRow(d, "")}`)
        );
      }

      lines.push(
        `MOST RECENT MENTIONS (Newest):`,
        ...latestChronoDocs.slice(0, 4).map((d, i) => `  #${i + 1} Newest: ${fmtRow(d, "")}`)
      );

      timelineReport = lines.join("\n");
    }
  }

  // Detect segment intent boosts
  const wantsScoreOrVerdict =
    /\b(score|scores|rating|ratings|ranked|out of 10|ten|fifth seat|5th seat|patreon|beetroot|verdict|verdicts|like|liked|hate|hated|favorite|favourite|overall|summary|opinion|opinions|say|said)\b/i.test(
      qLower
    );
  const wantsEndgame =
    /\b(age game|box office|money|budget|random word|gif|oscar|oscars|ebes|ebert|cast|trivia)\b/i.test(
      qLower
    );
  const wantsHostsOrGuest = /\b(guest|who was on|hosts|panel|joined|lineup|bff)\b/i.test(qLower);

  const N = idx.docs.length || 1;
  const k1 = 1.5;
  const b = 0.75;

  const scored = [];
  for (const doc of idx.docs) {
    let score = 0;
    const isTargetedEp = doc.epNum && targetEpSet.has(Number(doc.epNum));

    if (isTargetedEp) {
      score += 26;
    }

    // Boost when query tokens match the episode's movie title
    let titleHits = 0;
    for (const qt of qTokens) {
      if (doc.titleTokens.has(qt)) titleHits += 1;
    }
    if (titleHits > 0) {
      score += titleHits * 7.5;
    }

    // BM25 lexical match across transcript chunk
    for (const qt of qTokens) {
      const freq = doc.tf.get(qt) || 0;
      if (!freq) continue;
      const docFreq = idx.df.get(qt) || 1;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const tfNorm =
        (freq * (k1 + 1)) / (freq + k1 * (1 - b + b * (doc.len / idx.avgLen)));
      score += idf * tfNorm;
    }

    if (score <= 0) continue;

    if (wantsScoreOrVerdict && doc.pct >= 80) score *= 1.45;
    if (wantsEndgame && doc.pct >= 62) score *= 1.3;
    if (wantsHostsOrGuest && doc.chunkIdx <= 1) score *= 1.5;

    // Exact / tight-window multi-token subject boost (prevents "Will Smith" from outranking "Dwayne Smith")
    if (subjectTokens.length >= 2 && hasTightWindowMatch(doc, subjectTokens, subjectTokens.length + 2)) {
      score += 18;
    }

    scored.push({ doc, score });
  }

  scored.sort((a, b) => b.score - a.score);

  const pickedDocs = [];
  const pickedIds = new Set();

  const pushDoc = (doc, scoreVal) => {
    if (!doc || pickedIds.has(doc.docId)) return;
    pickedIds.add(doc.docId);
    pickedDocs.push({ doc, score: scoreVal });
  };

  // Pin earliest / latest chronological episodes FIRST when user asks "first ever", "earliest", "when did X start", "last time", or "how many"!
  if (wantsEarliest && earliestChronoDocs.length > 0) {
    for (let i = 0; i < Math.min(5, earliestChronoDocs.length); i++) {
      pushDoc(earliestChronoDocs[i], 120 - i);
    }
  }
  if ((wantsLatest || wantsCount) && latestChronoDocs.length > 0) {
    for (let i = 0; i < Math.min(3, latestChronoDocs.length); i++) {
      pushDoc(latestChronoDocs[i], 110 - i);
    }
  }

  // Pin key structural segments for targeted episode(s) so host lineup + final scores/verdicts are NEVER missed!
  if (indexedTargets.length > 0) {
    const perTargetBudget = indexedTargets.length === 1 ? 10 : 6;
    for (const t of indexedTargets) {
      const epDocs = idx.docsByEpNum.get(t.epNum) || [];
      if (!epDocs.length) continue;

      // 1) Opening roll-call chunk (identifies exact hosts & guest voices on the episode)
      pushDoc(epDocs[0], 99);

      // 2) Endgame / Fifth-Seat & Host Verdict chunks (86%–98% is where Beetroot, Patron Fifth-Seat, and Host scores live!)
      const endgameChunks = epDocs.filter((d) => d.pct >= 86 && d.pct <= 98);
      const sampledEndgame =
        endgameChunks.length <= 6
          ? endgameChunks
          : endgameChunks.filter((d) => d.pct >= 90 && d.pct <= 97).slice(0, 6);
      for (let i = 0; i < sampledEndgame.length; i++) {
        pushDoc(sampledEndgame[i], 98 - i * 0.5);
      }

      // 3) Top query-specific BM25 chunks from within this targeted episode
      let addedMid = 0;
      for (const item of scored) {
        if (item.doc.epNum !== t.epNum) continue;
        if (pickedIds.has(item.doc.docId)) continue;
        pushDoc(item.doc, item.score);
        addedMid += 1;
        if (addedMid >= Math.max(2, perTargetBudget - 4)) break;
      }
    }
  }

  // Fill remaining slots with top diverse matches across the archive
  const perEpCount = new Map();
  for (const p of pickedDocs) {
    perEpCount.set(p.doc.slug, (perEpCount.get(p.doc.slug) || 0) + 1);
  }
  const maxPerUntargetedEp = indexedTargets.length > 0 ? 2 : 4;

  for (const item of scored) {
    if (pickedDocs.length >= topK) break;
    if (pickedIds.has(item.doc.docId)) continue;
    const key = item.doc.slug;
    const isTarget = item.doc.epNum && targetEpSet.has(Number(item.doc.epNum));
    const limit = isTarget ? 10 : maxPerUntargetedEp;
    const c = perEpCount.get(key) || 0;
    if (c >= limit) continue;
    perEpCount.set(key, c + 1);
    pushDoc(item.doc, item.score);
  }

  // Sort picked chunks grouped cleanly by episode and chronological position inside each episode
  const sources = pickedDocs.slice(0, topK).map(({ doc, score }) => ({
    epNum: doc.epNum,
    title: doc.title,
    slug: doc.slug,
    pubDate: doc.pubIso ? doc.pubIso.slice(0, 10) : "",
    section: doc.section,
    pct: doc.pct,
    score: Math.round(score * 100) / 100,
    text: doc.text,
  }));

  return {
    sources,
    targetEpisodes: indexedTargets,
    unindexedTargets,
    timelineReport,
  };
}
