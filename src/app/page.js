// src/app/page.js
import { getEpisodesFromRss } from "../lib/podcast";
import {
  tmdbImageUrl,
  resolveEpisodeMovieCached,
  getMovieByIdCached,
  getVerifiedEpisodeTmdb,
} from "../lib/tmdb";
import { getEpisodeNumberIfFullReview, stripLeadingEpisodeNumber } from "../lib/episodeMeta";
import {
  readBfeState,
  buildGoogleFormLink,
  computeFifthSeatSummary,
  computeBeetrootSummary,
  getMergedEpisodeDataWithState,
} from "../lib/bfeStore";
import FifthSeatBanner from "../components/FifthSeatBanner";
import HomeLibraryClient from "../components/HomeLibraryClient";

// Edge CDN ISR: serves all visitors & bots from cache for 30 minutes (0ms Fluid Active CPU!)
export const revalidate = 1800;

const HOMEPAGE_TMDB_MIN_SCORE = 62;

function decodeEntities(s) {
  if (!s) return "";
  return String(s)
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">");
}

function prettyDateStable(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(d);
  } catch {
    return "";
  }
}

export default async function Home() {
  const [all, state] = await Promise.all([
    getEpisodesFromRss(),
    readBfeState({ revalidate: 1800 }),
  ]);

  const activeScheduled =
    state.schedule?.find((s) => s.status === "open") || state.schedule?.[0] || null;
  let bannerPosterUrl = "";
  let bannerBackdropUrl = "";
  if (activeScheduled?.tmdbId) {
    const mDetails = await getMovieByIdCached(activeScheduled.tmdbId).catch(() => null);
    bannerPosterUrl = mDetails?.poster_path ? tmdbImageUrl(mDetails.poster_path, "w342") : "";
    bannerBackdropUrl = mDetails?.backdrop_path
      ? tmdbImageUrl(mDetails.backdrop_path, "w1280")
      : "";
  }
  const activeFifthSummary = activeScheduled
    ? computeFifthSeatSummary(state.fifthSeats?.[activeScheduled.id] || [])
    : null;
  const activeBeetSummary = activeScheduled
    ? computeBeetrootSummary(state.beetroot?.[activeScheduled.id])
    : null;
  const activeFormLink = activeScheduled
    ? buildGoogleFormLink(activeScheduled, state.evergreenGoogleForm)
    : null;

  // Resolve any unverified latest Full Movie Reviews (e.g. Ep 361+ before next build) via TMDB
  const unresolvedRecent = all
    .slice(0, 12)
    .map((ep) => ({ ep, epNum: getEpisodeNumberIfFullReview(ep.title) }))
    .filter(({ epNum }) => epNum !== null && !getVerifiedEpisodeTmdb(epNum));

  const dynamicResolvedByEpNum = new Map();
  if (unresolvedRecent.length > 0) {
    await Promise.all(
      unresolvedRecent.map(async ({ ep, epNum }) => {
        const merged = getMergedEpisodeDataWithState(epNum, state);
        const res = await resolveEpisodeMovieCached(ep.title, {
          epNum,
          tmdbId: merged?.tmdbId,
          descriptionText: ep.descriptionText || "",
          revalidate: 86400,
          minScore: HOMEPAGE_TMDB_MIN_SCORE,
        }).catch(() => null);
        if (res) dynamicResolvedByEpNum.set(epNum, res);
      })
    );
  }

  const serializedEpisodes = all.map((ep, idx) => {
    const rawTitle = decodeEntities(ep.title);
    const epNum = getEpisodeNumberIfFullReview(rawTitle);
    const scoreMeta = epNum ? getMergedEpisodeDataWithState(epNum, state) : null;
    const resolved = epNum
      ? getVerifiedEpisodeTmdb(epNum) || dynamicResolvedByEpNum.get(epNum) || null
      : null;

    const displayTitle = decodeEntities(
      resolved?.movie?.title || (epNum ? stripLeadingEpisodeNumber(rawTitle) : rawTitle)
    );
    const tmdbPoster = resolved?.movie?.poster_path
      ? tmdbImageUrl(resolved.movie.poster_path, "w500")
      : "";
    const rssCover = ep.posterUrl || ep.image || "";
    const year = resolved?.movie?.release_date
      ? String(resolved.movie.release_date).slice(0, 4)
      : "";

    const guestNames = Array.isArray(scoreMeta?.guests)
      ? scoreMeta.guests.map((g) => String(g?.name || "").trim()).filter(Boolean)
      : [];
    const guestAliasTokens = guestNames
      .map((gn) => {
        const l = gn.toLowerCase();
        if (l.includes("deguzman")) return "jdg";
        if (l.includes("bergerfroind")) return "shy guy";
        if (l.includes("bruce")) return "rev bruce";
        return "";
      })
      .filter(Boolean);

    return {
      slug: ep.slug,
      title: rawTitle,
      displayTitle,
      epNum,
      isoDate: ep.isoDate || "",
      dateLabel: prettyDateStable(ep.isoDate),
      durationPretty: ep.durationPretty || "",
      hostKeys: Array.isArray(ep.hostKeys) ? ep.hostKeys : [],
      guestNames,
      tmdbPoster,
      rssCover,
      year,
      combinedScore: scoreMeta?.combinedScore ?? null,
      excerpt: idx < 3 ? decodeEntities(ep.descriptionText || "").slice(0, 120) : "",
      searchHay: `${rawTitle} ${displayTitle} ${year} ${guestNames.join(" ")} ${guestAliasTokens.join(" ")}`.toLowerCase(),
    };
  });

  const featured = serializedEpisodes.slice(0, 3);

  return (
    <main className="min-h-screen bg-zinc-950 text-white">
      <div className="pointer-events-none fixed inset-0 -z-10">
        <div className="absolute inset-0 bg-[radial-gradient(1000px_circle_at_15%_0%,rgba(255,255,255,0.05),transparent_55%)]" />
        <div className="absolute inset-0 bg-[radial-gradient(800px_circle_at_85%_10%,rgba(251,191,36,0.04),transparent_50%)]" />
      </div>

      <div className="mx-auto max-w-7xl px-4 sm:px-6 pb-20 pt-5 sm:pt-8">
        {activeScheduled ? (
          <FifthSeatBanner
            film={activeScheduled}
            posterUrl={bannerPosterUrl}
            backdropUrl={bannerBackdropUrl}
            isPatron={false}
            fifthSeatCount={activeFifthSummary?.count || 0}
            beetrootSummary={activeBeetSummary}
            googleFormLink={activeFormLink}
          />
        ) : null}

        <HomeLibraryClient episodes={serializedEpisodes} featured={featured} />
      </div>
    </main>
  );
}
