"use client";

import { createContext, useContext, useEffect, useState } from "react";

const STORAGE_KEY = "bfe_hide_scores";
const SpoilerModeContext = createContext({
  hideScores: false,
  setHideScores: () => {},
  toggleHideScores: () => {},
});

export function useSpoilerMode() {
  return useContext(SpoilerModeContext);
}

export function SpoilerModeProvider({ children }) {
  const [hideScores, setHideScoresState] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === "1") {
        // Sync persisted preference after hydration to avoid SSR mismatch
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setHideScoresState(true);
      }
    } catch {
      // ignore
    }
  }, []);

  function setHideScores(next) {
    const val = Boolean(next);
    setHideScoresState(val);
    try {
      localStorage.setItem(STORAGE_KEY, val ? "1" : "0");
    } catch {
      // ignore
    }
  }

  function toggleHideScores() {
    setHideScores(!hideScores);
  }

  return (
    <SpoilerModeContext.Provider value={{ hideScores, setHideScores, toggleHideScores }}>
      {children}
    </SpoilerModeContext.Provider>
  );
}

export function SpoilerToggleButton({ className = "" }) {
  const { hideScores, toggleHideScores } = useSpoilerMode();

  return (
    <button
      type="button"
      onClick={toggleHideScores}
      aria-pressed={hideScores}
      title={
        hideScores
          ? "Scores are hidden across the site — click to show scores"
          : "Hide episode scores across the site to avoid spoilers"
      }
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-[11px] sm:text-xs font-medium transition ${
        hideScores
          ? "bg-amber-300/15 text-amber-300 ring-1 ring-amber-300/40 hover:bg-amber-300/25"
          : "bg-zinc-950 text-zinc-400 ring-1 ring-white/[0.08] hover:text-white hover:ring-white/20"
      } ${className}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${hideScores ? "bg-amber-300" : "bg-zinc-600"}`}
      />
      <span>{hideScores ? "Scores Hidden" : "Hide Scores"}</span>
    </button>
  );
}
