"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

const STARTER_CARDS = [
  {
    tag: "All-Time Greats",
    prompt: "What are the highest-rated movies in Best Film Ever history?",
  },
  {
    tag: "Host Showdown",
    prompt: "What are the biggest score disagreements between Ian, Liam, and Megan?",
  },
  {
    tag: "Podcast Lore",
    prompt: "How did the Beetroot Metric and 'put out a fleece' jokes start?",
  },
  {
    tag: "Director Deep Dive",
    prompt: "Which Christopher Nolan films have they reviewed, and how did they score each one?",
  },
  {
    tag: "Fifth-Seat Hall of Fame",
    prompt: "Who has the most Patron Fifth-Seat submissions and highest average rating?",
  },
  {
    tag: "Hidden Gems",
    prompt: "Which films surprised the hosts the most and scored way higher than expected?",
  },
];

function stripEpPrefix(title) {
  return String(title || "")
    .replace(/^(?:episode|ep\.?)\s*\d+\s*[-:–—]\s*/i, "")
    .trim();
}

function renderInlineMarkdown(text) {
  const parts = [];
  // Match **bold**, *italic*, or `code`
  const tokenRe = /(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`\n]+`)/g;
  let lastIndex = 0;
  let match;
  let keyIdx = 0;

  const str = String(text || "");
  while ((match = tokenRe.exec(str)) !== null) {
    if (match.index > lastIndex) {
      parts.push(str.slice(lastIndex, match.index));
    }
    const raw = match[0];
    if (raw.startsWith("**") && raw.endsWith("**")) {
      parts.push(
        <strong key={`b-${keyIdx++}`} className="font-semibold text-white">
          {raw.slice(2, -2)}
        </strong>
      );
    } else if (raw.startsWith("`") && raw.endsWith("`")) {
      parts.push(
        <code
          key={`c-${keyIdx++}`}
          className="rounded-md bg-white/[0.08] px-1.5 py-0.5 font-mono text-[12.5px] text-amber-200"
        >
          {raw.slice(1, -1)}
        </code>
      );
    } else if (raw.startsWith("*") && raw.endsWith("*")) {
      parts.push(
        <em key={`i-${keyIdx++}`} className="italic text-zinc-200">
          {raw.slice(1, -1)}
        </em>
      );
    }
    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < str.length) {
    parts.push(str.slice(lastIndex));
  }
  return parts;
}

function FormattedAnswer({ content }) {
  const lines = String(content || "").split(/\r?\n/);
  const blocks = [];
  let listBuffer = [];
  let listType = "ul";

  const flushList = () => {
    if (!listBuffer.length) return;
    if (listType === "ol") {
      blocks.push(
        <ol
          key={`list-${blocks.length}`}
          className="my-2.5 space-y-2 pl-5 list-decimal marker:text-amber-300/80 marker:font-semibold"
        >
          {listBuffer.map((item, idx) => (
            <li key={idx} className="pl-1 text-[14.5px] leading-relaxed text-zinc-200">
              {renderInlineMarkdown(item)}
            </li>
          ))}
        </ol>
      );
    } else {
      blocks.push(
        <ul key={`list-${blocks.length}`} className="my-2.5 space-y-2">
          {listBuffer.map((item, idx) => (
            <li key={idx} className="flex items-start gap-2.5 text-[14.5px] leading-relaxed text-zinc-200">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-300/80" />
              <span className="min-w-0 flex-1">{renderInlineMarkdown(item)}</span>
            </li>
          ))}
        </ul>
      );
    }
    listBuffer = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) {
      flushList();
      continue;
    }

    if (/^---+$/.test(line)) {
      flushList();
      blocks.push(<hr key={`hr-${i}`} className="my-4 border-white/[0.08]" />);
      continue;
    }

    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      flushList();
      const level = headingMatch[1].length;
      const cleanHeading = headingMatch[2].replace(/\*\*/g, "");
      blocks.push(
        <h3
          key={`h-${i}`}
          className={
            level <= 2
              ? "mt-5 first:mt-0 mb-2 text-base font-semibold tracking-tight text-white"
              : "mt-4 first:mt-0 mb-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-amber-300"
          }
        >
          {cleanHeading}
        </h3>
      );
      continue;
    }

    if (line.startsWith(">")) {
      flushList();
      blocks.push(
        <blockquote
          key={`q-${i}`}
          className="my-3 rounded-r-xl border-l-2 border-amber-300/70 bg-white/[0.03] px-3.5 py-2 text-[13.5px] italic leading-relaxed text-zinc-300"
        >
          {renderInlineMarkdown(line.replace(/^>\s*/, ""))}
        </blockquote>
      );
      continue;
    }

    const ulMatch = line.match(/^(?:[-*•])\s+(.+)$/);
    if (ulMatch) {
      if (listBuffer.length && listType !== "ul") flushList();
      listType = "ul";
      listBuffer.push(ulMatch[1]);
      continue;
    }

    const olMatch = line.match(/^\d+[.)]\s+(.+)$/);
    if (olMatch) {
      if (listBuffer.length && listType !== "ol") flushList();
      listType = "ol";
      listBuffer.push(olMatch[1]);
      continue;
    }

    flushList();
    blocks.push(
      <p key={`p-${i}`} className="my-2.5 first:mt-0 last:mb-0 text-[14.5px] leading-relaxed text-zinc-200">
        {renderInlineMarkdown(line)}
      </p>
    );
  }
  flushList();

  return <div>{blocks}</div>;
}

function SourceCitations({ sources = [] }) {
  const [expanded, setExpanded] = useState(false);
  if (!sources.length) return null;

  // Deduplicate pill cards by slug + pct so horizontal strip stays super clean
  const uniqueSources = [];
  const seen = new Set();
  for (const s of sources) {
    const key = `${s.slug}-${s.pct}`;
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueSources.push(s);
  }

  return (
    <div className="mt-4 pt-3.5 border-t border-white/[0.07]">
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-zinc-500">
          Sources ({uniqueSources.length})
        </span>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="text-[11px] font-medium text-zinc-400 hover:text-amber-300 transition"
        >
          {expanded ? "Hide verbatim transcripts" : "Inspect verbatim transcripts"}
        </button>
      </div>

      {/* Perplexity-style horizontal source pills */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {uniqueSources.map((s, idx) => (
          <Link
            key={`${s.slug}-${idx}`}
            href={`/episodes/${s.slug}`}
            prefetch={false}
            className="group flex shrink-0 items-center gap-2 rounded-xl bg-zinc-900/90 px-3 py-2 text-xs ring-1 ring-white/[0.08] hover:bg-zinc-800/90 hover:ring-amber-300/35 transition max-w-[260px]"
          >
            <span className="shrink-0 rounded-md bg-amber-300/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 tabular-nums">
              {s.epNum ? `EP ${s.epNum}` : "EXTRA"}
            </span>
            <span className="truncate font-medium text-zinc-200 group-hover:text-white">
              {stripEpPrefix(s.title)}
            </span>
            <span className="shrink-0 text-[10px] text-zinc-500 tabular-nums">{s.pct}%</span>
          </Link>
        ))}
      </div>

      {expanded ? (
        <div className="mt-3 grid grid-cols-1 gap-2">
          {uniqueSources.map((s, idx) => (
            <div
              key={`exp-${s.slug}-${idx}`}
              className="rounded-xl bg-zinc-950/90 p-3 text-xs ring-1 ring-white/[0.07]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link
                  href={`/episodes/${s.slug}`}
                  prefetch={false}
                  className="font-semibold text-white hover:text-amber-300 transition"
                >
                  {s.title} ↗
                </Link>
                <span className="text-[11px] text-zinc-500">
                  {s.pubDate ? `${s.pubDate} · ` : ""}
                  {s.section} · ~{s.pct}% in
                </span>
              </div>
              <p className="mt-1.5 text-zinc-400 leading-relaxed line-clamp-4">“{s.text}”</p>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function ArchiveChatClient({ stats, hasLlmKey, requiresPasscode }) {
  const [passcode, setPasscode] = useState("");
  const [unlocked, setUnlocked] = useState(!requiresPasscode);
  const [authError, setAuthError] = useState("");

  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState([]);
  const [copiedIdx, setCopiedIdx] = useState(null);

  const bottomRef = useRef(null);
  const textareaRef = useRef(null);

  useEffect(() => {
    if (!requiresPasscode) return;
    let cancelled = false;
    try {
      const saved = localStorage.getItem("bfe_vault_passcode") || "";
      if (!saved) return;
      setPasscode(saved);
      fetch("/api/chat?verify=1", { headers: { "x-bfe-passcode": saved } })
        .then((res) => {
          if (cancelled) return;
          if (res.ok) {
            setUnlocked(true);
          } else {
            try {
              localStorage.removeItem("bfe_vault_passcode");
            } catch {
              // ignore
            }
            setPasscode("");
            setUnlocked(false);
          }
        })
        .catch(() => {});
    } catch {
      // ignore
    }
    return () => {
      cancelled = true;
    };
  }, [requiresPasscode]);

  useEffect(() => {
    if (messages.length > 0 || loading) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messages, loading]);

  function adjustTextareaHeight(el) {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }

  async function sendQuestion(qText) {
    const question = String(qText ?? input).trim();
    if (!question || loading) return;

    const priorHistory = messages.slice(-6).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    setAuthError("");
    setInput("");
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
    setMessages((prev) => [...prev, { role: "user", content: question }]);
    setLoading(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-bfe-passcode": passcode,
        },
        body: JSON.stringify({ question, history: priorHistory }),
      });

      const contentType = res.headers.get("content-type") || "";
      if (!contentType.includes("application/json")) {
        setMessages((prev) => [
          ...prev,
          {
            role: "assistant",
            content: `Request returned HTTP ${res.status}. Please refresh and try again.`,
            sources: [],
          },
        ]);
        return;
      }

      const data = await res.json();
      if (res.status === 401) {
        setUnlocked(false);
        setAuthError(data.error || "Private passcode required.");
        setMessages((prev) => prev.slice(0, -1));
        return;
      }
      if (!res.ok || !data.ok) {
        setMessages((prev) => [
          ...prev,
          { role: "assistant", content: data.error || "Something went wrong.", sources: [] },
        ]);
      } else {
        try {
          if (passcode) localStorage.setItem("bfe_vault_passcode", passcode);
        } catch {
          // ignore
        }
        setMessages((prev) => [
          ...prev,
          {
            role: "assistant",
            content: data.answer,
            model: data.model,
            sources: data.sources || [],
          },
        ]);
      }
    } catch {
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: "Network error querying transcript index.", sources: [] },
      ]);
    } finally {
      setLoading(false);
    }
  }

  function copyAnswer(text, idx) {
    try {
      navigator.clipboard.writeText(text);
      setCopiedIdx(idx);
      setTimeout(() => setCopiedIdx((cur) => (cur === idx ? null : cur)), 1800);
    } catch {
      // ignore
    }
  }

  const wordsMillions = ((stats?.totalWords || 0) / 1_000_000).toFixed(1);

  if (!unlocked) {
    return (
      <div className="mx-auto flex min-h-[76vh] max-w-md flex-col items-center justify-center px-4">
        <div className="w-full rounded-3xl bg-zinc-900/75 p-6 sm:p-8 ring-1 ring-white/10 shadow-2xl backdrop-blur-xl">
          <div className="inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-300/15 text-amber-300 ring-1 ring-amber-300/30">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5">
              <rect x="4" y="11" width="16" height="9" rx="2.5" />
              <path d="M8 11V7a4 4 0 0 1 8 0v4" />
            </svg>
          </div>
          <h1 className="mt-4 text-xl font-semibold tracking-tight text-white">
            Unlock BFE Archive Vault
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
            Private AI search across all {stats.episodeCount} episodes ({wordsMillions}M words).
            Enter your vault passcode to continue.
          </p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const clean = passcode.trim();
              if (!clean) return;
              setAuthError("");
              try {
                const res = await fetch("/api/chat?verify=1", {
                  headers: { "x-bfe-passcode": clean },
                });
                if (!res.ok) {
                  setAuthError("Incorrect passcode. Please try again.");
                  return;
                }
                try {
                  localStorage.setItem("bfe_vault_passcode", clean);
                } catch {
                  // ignore
                }
                setUnlocked(true);
              } catch {
                setAuthError("Unable to verify passcode right now. Please try again.");
              }
            }}
            className="mt-5 space-y-3"
          >
            <input
              type="password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Enter vault passcode…"
              className="w-full rounded-2xl bg-zinc-950 px-4 py-3 text-sm text-white placeholder:text-zinc-500 ring-1 ring-white/10 focus:outline-none focus:ring-amber-300/40"
            />
            {authError ? <div className="text-xs text-rose-300">{authError}</div> : null}
            <button
              type="submit"
              className="w-full rounded-2xl bg-white py-3 text-sm font-semibold text-zinc-950 hover:bg-zinc-200 transition"
            >
              Enter Vault →
            </button>
          </form>
        </div>
      </div>
    );
  }

  const isEmpty = messages.length === 0;

  return (
    <div className="mx-auto flex min-h-[calc(100vh-5.5rem)] max-w-4xl flex-col px-4 sm:px-6">
      {/* Sleek Minimal Top Status Strip */}
      <div className="flex items-center justify-between gap-3 border-b border-white/[0.06] py-3.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="relative flex h-2 w-2 shrink-0">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-300 opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-300" />
          </span>
          <span className="text-xs font-semibold tracking-tight text-white">BFE Vault AI</span>
          <span className="hidden sm:inline text-zinc-600">·</span>
          <span className="truncate text-[11px] text-zinc-400 tabular-nums">
            {stats.episodeCount} episodes ({stats.fullReviewCount} reviews + {stats.extrasCount}{" "}
            extras) · {wordsMillions}M words
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!isEmpty ? (
            <button
              type="button"
              onClick={() => {
                setMessages([]);
                setInput("");
              }}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1 text-xs font-medium text-zinc-300 ring-1 ring-white/10 hover:bg-white/10 hover:text-white transition"
            >
              <span>+ New chat</span>
            </button>
          ) : (
            <span className="rounded-full bg-amber-300/10 px-2.5 py-0.5 text-[10px] font-medium text-amber-300 ring-1 ring-amber-300/20">
              {hasLlmKey ? "Full-Archive RAG" : "Lexical Search"}
            </span>
          )}
        </div>
      </div>

      {/* Main Stage: Either Centered Hero Empty State OR Clean Editorial Thread */}
      {isEmpty ? (
        <div className="flex flex-1 flex-col justify-center py-8 sm:py-14">
          <div className="text-center">
            <div className="mx-auto mb-4 flex justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/bfe-logo.png"
                alt="Best Film Ever"
                className="h-12 w-12 sm:h-14 sm:w-14 rounded-2xl object-cover shadow-lg ring-1 ring-white/15"
              />
            </div>
            <div className="mx-auto mb-3.5 inline-flex items-center gap-2 rounded-full bg-white/[0.04] px-3 py-1 text-[11px] font-medium text-amber-300 ring-1 ring-white/[0.08]">
              <span>100% Indexed · Episode 1 to {stats.maxEpNum}</span>
            </div>
            <h1 className="text-2xl sm:text-4xl font-semibold tracking-tight text-white">
              Ask anything ever said on{" "}
              <span className="bg-gradient-to-r from-white via-amber-100 to-amber-300 bg-clip-text text-transparent">
                Best Film Ever
              </span>
            </h1>
            <p className="mx-auto mt-2.5 max-w-xl text-xs sm:text-sm leading-relaxed text-zinc-400">
              Search {stats.chunkCount.toLocaleString()} spoken segments, all{" "}
              {stats.fullReviewCount} official scorecards, Patron Fifth-Seat ballots, and running
              bits from 2020 to today.
            </p>
          </div>

          {/* Hero Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendQuestion(input);
            }}
            className="mt-7 sm:mt-8"
          >
            <div className="group relative rounded-2xl sm:rounded-3xl bg-zinc-900/90 p-2 sm:p-2.5 ring-1 ring-white/12 shadow-[0_20px_60px_-15px_rgba(0,0,0,0.8)] focus-within:ring-amber-300/45 transition">
              <div className="flex items-end gap-2">
                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={input}
                  onChange={(e) => {
                    setInput(e.target.value);
                    adjustTextareaHeight(e.target);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      sendQuestion(input);
                    }
                  }}
                  placeholder="Ask about any movie, host score, Patron review, or podcast bit…"
                  className="max-h-36 min-h-[44px] w-full resize-none bg-transparent px-3 py-2.5 text-sm sm:text-[15px] text-white placeholder:text-zinc-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={loading || !input.trim()}
                  aria-label="Send question"
                  className="mb-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl sm:rounded-2xl bg-amber-300 text-zinc-950 hover:bg-amber-200 disabled:bg-white/10 disabled:text-zinc-500 transition"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-4 w-4"
                  >
                    <path d="M5 12h14" />
                    <path d="m12 5 7 7-7 7" />
                  </svg>
                </button>
              </div>
            </div>
          </form>

          {/* Categorized Starter Cards */}
          <div className="mt-6 sm:mt-8 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {STARTER_CARDS.map((card) => (
              <button
                key={card.prompt}
                type="button"
                onClick={() => sendQuestion(card.prompt)}
                className="group flex flex-col justify-between rounded-2xl bg-zinc-900/50 p-3.5 text-left ring-1 ring-white/[0.07] hover:bg-zinc-900/90 hover:ring-white/20 transition"
              >
                <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-amber-300/85">
                  {card.tag}
                </div>
                <div className="mt-1.5 text-xs sm:text-[13px] leading-snug text-zinc-300 group-hover:text-white transition">
                  {card.prompt}
                </div>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <>
          {/* Conversation Stream */}
          <div className="flex-1 space-y-6 py-6">
            {messages.map((m, idx) =>
              m.role === "user" ? (
                <div key={idx} className="flex justify-end">
                  <div className="max-w-[85%] sm:max-w-[75%] rounded-2xl rounded-br-md bg-zinc-800/90 px-4 py-3 text-sm sm:text-[15px] leading-relaxed text-white ring-1 ring-white/10 shadow-md">
                    {m.content}
                  </div>
                </div>
              ) : (
                <div
                  key={idx}
                  className="rounded-2xl sm:rounded-3xl bg-zinc-900/50 p-4 sm:p-6 ring-1 ring-white/[0.07]"
                >
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src="/bfe-logo.png"
                        alt="Best Film Ever"
                        className="h-6 w-6 shrink-0 rounded-md object-cover ring-1 ring-white/15"
                      />
                      <span className="text-xs font-semibold text-white">Vault Archivist</span>
                      {m.model ? (
                        <span className="rounded-md bg-white/[0.05] px-1.5 py-0.5 text-[10px] text-zinc-400">
                          {m.model}
                        </span>
                      ) : null}
                    </div>

                    <button
                      type="button"
                      onClick={() => copyAnswer(m.content, idx)}
                      className="rounded-lg px-2 py-1 text-[11px] font-medium text-zinc-400 hover:bg-white/[0.06] hover:text-white transition"
                    >
                      {copiedIdx === idx ? "Copied ✓" : "Copy"}
                    </button>
                  </div>

                  <FormattedAnswer content={m.content} />
                  <SourceCitations sources={m.sources} />
                </div>
              )
            )}

            {loading ? (
              <div className="rounded-2xl sm:rounded-3xl bg-zinc-900/45 p-4 sm:p-6 ring-1 ring-white/[0.07]">
                <div className="flex items-center gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/bfe-logo.png"
                    alt="Best Film Ever"
                    className="h-6 w-6 shrink-0 rounded-md object-cover ring-1 ring-white/15 opacity-90"
                  />
                  <div className="flex items-center gap-2 text-xs text-zinc-300">
                    <span>
                      Scanning {stats.chunkCount.toLocaleString()} segments across{" "}
                      {stats.episodeCount} episodes
                    </span>
                    <span className="inline-flex gap-1">
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-amber-300 [animation-delay:-0.25s]" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-amber-300 [animation-delay:-0.12s]" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-amber-300" />
                    </span>
                  </div>
                </div>
              </div>
            ) : null}

            <div ref={bottomRef} />
          </div>

          {/* Sticky Floating Follow-Up Composer */}
          <div className="sticky bottom-3 z-20 pt-2 pb-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendQuestion(input);
              }}
              className="rounded-2xl sm:rounded-3xl bg-zinc-900/90 p-2 ring-1 ring-white/15 shadow-[0_12px_40px_rgba(0,0,0,0.85)] backdrop-blur-xl focus-within:ring-amber-300/45 transition"
            >
              <div className="flex items-end gap-2">
                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={input}
                  onChange={(e) => {
                    setInput(e.target.value);
                    adjustTextareaHeight(e.target);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      sendQuestion(input);
                    }
                  }}
                  placeholder="Ask a follow-up or search another episode…"
                  className="max-h-36 min-h-[40px] w-full resize-none bg-transparent px-3 py-2 text-sm sm:text-[15px] text-white placeholder:text-zinc-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={loading || !input.trim()}
                  aria-label="Send message"
                  className="mb-0.5 flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-xl sm:rounded-2xl bg-amber-300 text-zinc-950 hover:bg-amber-200 disabled:bg-white/10 disabled:text-zinc-500 transition"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-4 w-4"
                  >
                    <path d="M5 12h14" />
                    <path d="m12 5 7 7-7 7" />
                  </svg>
                </button>
              </div>
            </form>
          </div>
        </>
      )}
    </div>
  );
}
