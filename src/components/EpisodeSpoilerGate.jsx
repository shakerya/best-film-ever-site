"use client";

import { useState } from "react";
import { useSpoilerMode } from "./SpoilerModeProvider";

export function EpisodeHeroScoreBadges({ combinedScore = null, beetrootPct = undefined }) {
  const { hideScores } = useSpoilerMode();
  if (hideScores) {
    if (!combinedScore && beetrootPct === undefined) return null;
    return (
      <span className="inline-flex items-center rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[10px] sm:text-[11px] font-medium text-zinc-400 ring-1 ring-white/10">
        Scores Hidden
      </span>
    );
  }

  return (
    <>
      {combinedScore ? (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-300/15 px-2.5 py-0.5 text-[11px] sm:text-xs font-semibold text-amber-300 ring-1 ring-amber-300/35">
          ★ {Number(combinedScore).toFixed(2)} BFE
        </span>
      ) : null}
      {beetrootPct !== undefined ? (
        <span className="inline-flex items-center rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-zinc-200 ring-1 ring-white/15">
          {beetrootPct}% Beetroot
        </span>
      ) : null}
    </>
  );
}

export function EpisodeScorecardSpoilerGate({ movieTitle, children }) {
  const { hideScores, setHideScores } = useSpoilerMode();
  const [revealedHere, setRevealedHere] = useState(false);

  if (!hideScores || revealedHere) {
    return (
      <>
        {children}
        {hideScores && revealedHere ? (
          <div className="mt-2 flex justify-end">
            <button
              type="button"
              onClick={() => setRevealedHere(false)}
              className="text-[11px] text-zinc-500 hover:text-zinc-300 transition"
            >
              Re-hide scorecard
            </button>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <section className="mt-5 sm:mt-6 rounded-2xl sm:rounded-3xl bg-zinc-900/60 p-5 sm:p-6 ring-1 ring-white/[0.08]">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-[0.16em] text-amber-300">
            Spoiler-Free Mode Active
          </div>
          <h2 className="mt-0.5 text-base font-semibold text-white">
            Host Verdicts & Patron Fifth-Seat Hidden
          </h2>
          <p className="mt-1 text-xs text-zinc-400">
            Scores and Patron takes for {movieTitle} are hidden so you can listen or play the
            Endgame spoiler-free.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setRevealedHere(true)}
            className="rounded-full bg-white px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-zinc-200 transition"
          >
            Reveal for This Episode
          </button>
          <button
            type="button"
            onClick={() => setHideScores(false)}
            className="rounded-full bg-white/[0.08] px-3.5 py-2 text-xs font-medium text-zinc-200 ring-1 ring-white/15 hover:bg-white/15 transition"
          >
            Show All Scores
          </button>
        </div>
      </div>
    </section>
  );
}
