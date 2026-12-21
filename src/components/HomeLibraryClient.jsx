"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { HOSTS, hostsForKeys } from "@/lib/hosts";
import { useSpoilerMode, SpoilerToggleButton } from "@/components/SpoilerModeProvider";

const PAGE_SIZE = 30;

function HostAvatar({ host, sizeClass = "h-4 w-4 text-[9px]", ringClass = "ring-1 ring-zinc-950" }) {
  if (host.image) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={host.image}
        alt={host.name}
        title={host.name}
        className={`${sizeClass} rounded-full object-cover ${ringClass} shrink-0`}
        loading="lazy"
      />
    );
  }
  return (
    <span
      title={host.name}
      className={`${sizeClass} inline-flex items-center justify-center rounded-full font-bold tracking-tight shrink-0 ${ringClass} ${
        host.badgeClass || "bg-zinc-800 text-zinc-200"
      }`}
    >
      {host.initials || host.name.slice(0, 2)}
    </span>
  );
}

function HostRow({ keys, guests = [], max = 4 }) {
  const list = hostsForKeys(keys).slice(0, max);
  const cleanGuests = Array.isArray(guests) ? guests.filter(Boolean) : [];
  if (!list.length && !cleanGuests.length) return null;

  const hostNamesStr = list.map((h) => h.name).join(", ");
  const guestLabel = cleanGuests.length ? `+ ${cleanGuests.join(", ")}` : "";

  return (
    <div className="mt-1.5 flex items-center gap-1.5 min-w-0">
      {list.length > 0 ? (
        <div className="flex -space-x-1.5 shrink-0">
          {list.map((h) => (
            <HostAvatar key={h.key} host={h} />
          ))}
        </div>
      ) : null}
      <span className="truncate text-[10px] sm:text-[11px] text-zinc-400">
        {hostNamesStr}
        {guestLabel ? (
          <span className="text-amber-300/90 font-medium">
            {hostNamesStr ? " " : ""}
            {guestLabel}
          </span>
        ) : null}
      </span>
    </div>
  );
}

function PosterTile({ ep, hideScores = false }) {
  const sub = [ep.epNum ? `EP ${ep.epNum}` : ep.dateLabel, ep.year || ep.durationPretty]
    .filter(Boolean)
    .join(" · ");

  return (
    <Link
      href={`/episodes/${ep.slug}`}
      prefetch={false}
      className="group block overflow-hidden rounded-2xl bg-zinc-900/50 ring-1 ring-white/[0.08] hover:ring-white/25 transition"
      title={ep.title}
    >
      <div className="relative aspect-[2/3] w-full overflow-hidden bg-zinc-900">
        {ep.tmdbPoster ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={ep.tmdbPoster}
            alt={ep.displayTitle}
            className="h-full w-full object-cover group-hover:scale-[1.03] transition duration-300"
            loading="lazy"
          />
        ) : ep.rssCover ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={ep.rssCover}
              alt=""
              aria-hidden="true"
              className="absolute inset-0 h-full w-full object-cover scale-125 blur-xl opacity-45"
              loading="lazy"
            />
            <div className="relative flex h-full w-full items-center justify-center p-4 pb-16">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={ep.rssCover}
                alt={ep.displayTitle}
                className="max-h-full max-w-full rounded-xl object-contain shadow-xl ring-1 ring-white/15 group-hover:scale-[1.03] transition duration-300"
                loading="lazy"
              />
            </div>
          </>
        ) : (
          <div className="h-full w-full bg-gradient-to-br from-zinc-800 to-zinc-950" />
        )}

        {!hideScores && ep.combinedScore ? (
          <div className="absolute top-2 right-2 flex items-center gap-1 rounded-full bg-zinc-950/85 px-2 py-0.5 text-[10px] sm:text-[11px] font-semibold text-amber-300 ring-1 ring-white/15 backdrop-blur-md">
            <span>★ {ep.combinedScore.toFixed(2)}</span>
          </div>
        ) : null}

        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-3/5 bg-gradient-to-t from-black/95 via-black/65 to-transparent" />

        <div className="absolute bottom-0 left-0 right-0 p-3 sm:p-3.5">
          <div className="truncate text-[10px] sm:text-[11px] text-zinc-300 drop-shadow">
            {sub}
          </div>
          <div className="mt-0.5 line-clamp-2 text-sm sm:text-[15px] font-semibold leading-snug text-white drop-shadow">
            {ep.displayTitle}
          </div>
          <HostRow keys={ep.hostKeys} guests={ep.guestNames} max={4} />
        </div>
      </div>
    </Link>
  );
}

function FeaturedCard({ ep, hideScores = false }) {
  const meta = [
    ep.epNum ? `EP ${ep.epNum}` : "",
    ep.dateLabel,
    ep.year || "",
    ep.durationPretty || "",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Link
      href={`/episodes/${ep.slug}`}
      prefetch={false}
      className="group flex gap-3.5 sm:gap-4 overflow-hidden rounded-2xl bg-zinc-900/60 p-3 ring-1 ring-white/[0.08] hover:bg-zinc-900/85 hover:ring-white/20 transition"
    >
      <div className="relative w-20 sm:w-[88px] aspect-[2/3] shrink-0 overflow-hidden rounded-xl bg-zinc-950 ring-1 ring-white/10">
        {ep.tmdbPoster ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={ep.tmdbPoster}
            alt={ep.displayTitle}
            className="h-full w-full object-cover group-hover:scale-[1.03] transition duration-300"
            loading="lazy"
          />
        ) : ep.rssCover ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={ep.rssCover}
              alt=""
              aria-hidden="true"
              className="absolute inset-0 h-full w-full object-cover scale-125 blur-lg opacity-45"
              loading="lazy"
            />
            <div className="relative flex h-full w-full items-center justify-center p-1.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={ep.rssCover}
                alt={ep.displayTitle}
                className="max-h-full max-w-full rounded-lg object-contain shadow ring-1 ring-white/15"
                loading="lazy"
              />
            </div>
          </>
        ) : (
          <div className="h-full w-full bg-gradient-to-br from-zinc-800 to-zinc-950" />
        )}
      </div>

      <div className="flex flex-1 flex-col justify-between min-w-0 py-0.5">
        <div>
          <div className="truncate text-[11px] text-zinc-400">{meta}</div>
          <div className="mt-0.5 line-clamp-1 text-[15px] sm:text-base font-semibold tracking-tight text-white">
            {ep.displayTitle}
          </div>
          {ep.excerpt ? (
            <div className="mt-1 line-clamp-2 text-xs leading-relaxed text-zinc-400">
              {ep.excerpt}…
            </div>
          ) : null}
        </div>

        <div className="mt-2 flex items-center justify-between gap-2 min-w-0">
          <HostRow keys={ep.hostKeys} guests={ep.guestNames} max={4} />
          {!hideScores && ep.combinedScore ? (
            <span className="shrink-0 rounded-full bg-amber-300/10 px-2 py-0.5 text-[11px] font-semibold text-amber-300 ring-1 ring-amber-300/25">
              ★ {ep.combinedScore.toFixed(2)}
            </span>
          ) : null}
        </div>
      </div>
    </Link>
  );
}

export default function HomeLibraryClient({ episodes = [], featured = [] }) {
  const { hideScores } = useSpoilerMode();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all"); // all | full | extras
  const [host, setHost] = useState("all");
  const [guest, setGuest] = useState("all"); // all | any | <guestName>
  const [sort, setSort] = useState("newest"); // newest | oldest | score
  const [page, setPage] = useState(1);

  const guestOptions = useMemo(() => {
    const counts = new Map();
    let withGuestsTotal = 0;
    for (const ep of episodes) {
      const gList = Array.isArray(ep.guestNames) ? ep.guestNames : [];
      if (gList.length > 0) withGuestsTotal += 1;
      for (const g of gList) {
        counts.set(g, (counts.get(g) || 0) + 1);
      }
    }
    const sorted = Array.from(counts.entries()).sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
    );
    return { withGuestsTotal, sorted };
  }, [episodes]);

  const filtered = useMemo(() => {
    let working =
      filter === "full"
        ? episodes.filter((ep) => ep.epNum !== null)
        : filter === "extras"
          ? episodes.filter((ep) => ep.epNum === null)
          : episodes.slice();

    if (host !== "all") {
      working = working.filter((ep) => Array.isArray(ep.hostKeys) && ep.hostKeys.includes(host));
    }

    if (guest === "any") {
      working = working.filter((ep) => Array.isArray(ep.guestNames) && ep.guestNames.length > 0);
    } else if (guest !== "all") {
      working = working.filter(
        (ep) => Array.isArray(ep.guestNames) && ep.guestNames.includes(guest)
      );
    }

    const qLower = query.trim().toLowerCase();
    if (qLower) {
      working = working.filter((ep) => ep.searchHay.includes(qLower));
    }

    if (sort === "oldest") {
      working.sort((a, b) => (a.isoDate || "").localeCompare(b.isoDate || ""));
    } else if (sort === "score") {
      working.sort((a, b) => {
        const sa = a.combinedScore ?? -1;
        const sb = b.combinedScore ?? -1;
        return sb - sa || (b.isoDate || "").localeCompare(a.isoDate || "");
      });
    }

    return working;
  }, [episodes, filter, host, guest, query, sort]);

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const p = Math.max(1, Math.min(page, totalPages));
  const start = (p - 1) * PAGE_SIZE;
  const pageItems = filtered.slice(start, start + PAGE_SIZE);

  const showFeatured =
    !query.trim() &&
    host === "all" &&
    guest === "all" &&
    filter === "all" &&
    sort === "newest" &&
    p === 1;

  return (
    <>
      {showFeatured && featured.length > 0 ? (
        <section className="mt-8 sm:mt-10">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base sm:text-lg font-semibold tracking-tight text-white">
              Latest Episodes
            </h2>
            <Link
              href="/gif"
              prefetch={false}
              className="text-xs font-medium text-zinc-400 hover:text-amber-300 transition"
            >
              Play #BFERandomWord GIF Game →
            </Link>
          </div>

          <div className="mt-3.5 grid grid-cols-1 gap-3 sm:gap-4 md:grid-cols-3">
            {featured.map((ep) => (
              <FeaturedCard key={ep.slug} ep={ep} hideScores={hideScores} />
            ))}
          </div>
        </section>
      ) : null}

      <section className="mt-8 sm:mt-12">
        <div className="rounded-2xl bg-zinc-900/55 p-3.5 sm:p-4 ring-1 ring-white/[0.08] space-y-3">
          <div className="flex items-center gap-2">
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder={`Search ${episodes.length} episodes, movies, or guests…`}
              className="w-full rounded-xl bg-zinc-950/80 px-3.5 py-2 sm:py-2.5 text-sm text-white placeholder:text-zinc-500 ring-1 ring-white/[0.08] focus:outline-none focus:ring-white/25"
            />
            {query ? (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setPage(1);
                }}
                className="shrink-0 rounded-xl bg-white/[0.06] px-3 py-2 text-xs font-medium text-zinc-300 hover:bg-white/10"
              >
                Clear
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center rounded-full bg-zinc-950 p-1 ring-1 ring-white/[0.08]">
              {[
                ["all", "All"],
                ["full", "Full Reviews"],
                ["extras", "Extras"],
              ].map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => {
                    setFilter(val);
                    setPage(1);
                  }}
                  className={`whitespace-nowrap rounded-full px-2.5 sm:px-3 py-1 text-[11px] sm:text-xs font-medium transition ${
                    filter === val
                      ? "bg-white text-zinc-950 font-semibold"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center rounded-full bg-zinc-950 p-1 ring-1 ring-white/[0.08]">
                {[
                  ["newest", "Newest"],
                  ["oldest", "Oldest"],
                  ["score", "Top Rated"],
                ].map(([sVal, sLbl]) => (
                  <button
                    key={sVal}
                    type="button"
                    onClick={() => {
                      setSort(sVal);
                      setPage(1);
                    }}
                    className={`whitespace-nowrap rounded-full px-2.5 sm:px-3 py-1 text-[11px] sm:text-xs font-medium transition ${
                      sort === sVal
                        ? "bg-white text-zinc-950 font-semibold"
                        : "text-zinc-400 hover:text-white"
                    }`}
                  >
                    {sLbl}
                  </button>
                ))}
              </div>
              <SpoilerToggleButton />
            </div>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <button
                type="button"
                onClick={() => {
                  setHost("all");
                  setPage(1);
                }}
                className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition ${
                  host === "all"
                    ? "bg-white/15 text-white ring-1 ring-white/30"
                    : "text-zinc-400 ring-1 ring-white/[0.06] hover:bg-white/[0.06] hover:text-white"
                }`}
              >
                All Hosts
              </button>
              {HOSTS.map((h) => (
                <button
                  key={h.key}
                  type="button"
                  onClick={() => {
                    setHost(h.key);
                    setPage(1);
                  }}
                  className={`shrink-0 inline-flex items-center gap-1.5 whitespace-nowrap rounded-full pl-1.5 pr-2.5 py-1 text-xs font-medium transition ${
                    host === h.key
                      ? "bg-white/15 text-white ring-1 ring-white/35"
                      : "text-zinc-400 ring-1 ring-white/[0.06] hover:bg-white/[0.06] hover:text-white"
                  }`}
                >
                  <HostAvatar host={h} sizeClass="h-4 w-4 text-[9px]" ringClass="ring-1 ring-white/15" />
                  {h.name}
                </button>
              ))}
            </div>

            {guestOptions.sorted.length > 0 ? (
              <div className="flex items-center gap-2 shrink-0">
                <select
                  aria-label="Filter by guest"
                  value={guest}
                  onChange={(e) => {
                    setGuest(e.target.value);
                    setPage(1);
                  }}
                  className={`w-full sm:w-auto max-w-full rounded-full px-3 py-1 text-xs font-medium transition focus:outline-none ${
                    guest !== "all"
                      ? "bg-amber-300/15 text-amber-200 ring-1 ring-amber-300/40"
                      : "bg-zinc-950 text-zinc-300 ring-1 ring-white/[0.10] hover:ring-white/20"
                  }`}
                >
                  <option value="all" className="bg-zinc-950 text-white">
                    Guests: All
                  </option>
                  <option value="any" className="bg-zinc-950 text-white">
                    Any Guest / BFF ({guestOptions.withGuestsTotal})
                  </option>
                  {guestOptions.sorted.map(([gName, cnt]) => (
                    <option key={gName} value={gName} className="bg-zinc-950 text-white">
                      {gName} ({cnt})
                    </option>
                  ))}
                </select>
                {host !== "all" || guest !== "all" || filter !== "all" || query ? (
                  <button
                    type="button"
                    onClick={() => {
                      setHost("all");
                      setGuest("all");
                      setFilter("all");
                      setQuery("");
                      setPage(1);
                    }}
                    className="shrink-0 text-[11px] text-zinc-400 hover:text-white transition"
                  >
                    Reset
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>

        <div className="mt-7 flex items-baseline justify-between">
          <h2 className="text-base sm:text-lg font-semibold tracking-tight text-white">
            Episode Library{" "}
            <span className="ml-1 text-xs sm:text-sm font-normal text-zinc-500">({total})</span>
          </h2>
          <div className="text-xs text-zinc-500">
            Page <span className="text-zinc-300">{p}</span> of{" "}
            <span className="text-zinc-300">{totalPages}</span>
          </div>
        </div>

        <div className="mt-3.5 grid grid-cols-2 gap-3.5 sm:gap-5 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
          {pageItems.map((ep) => (
            <PosterTile key={ep.slug} ep={ep} hideScores={hideScores} />
          ))}
        </div>

        <div className="mt-8 flex items-center justify-between border-t border-white/[0.08] pt-5">
          <div className="text-xs text-zinc-500">
            Showing <span className="text-zinc-300">{total ? start + 1 : 0}</span>–
            <span className="text-zinc-300">{Math.min(start + PAGE_SIZE, total)}</span> of{" "}
            <span className="text-zinc-300">{total}</span>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              disabled={p <= 1}
              onClick={() => {
                setPage(Math.max(1, p - 1));
                window.scrollTo({ top: 320, behavior: "smooth" });
              }}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium ring-1 ring-white/10 transition ${
                p <= 1 ? "pointer-events-none text-zinc-600" : "text-zinc-300 hover:bg-white/10"
              }`}
            >
              ← Prev
            </button>
            <button
              type="button"
              disabled={p >= totalPages}
              onClick={() => {
                setPage(Math.min(totalPages, p + 1));
                window.scrollTo({ top: 320, behavior: "smooth" });
              }}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium ring-1 ring-white/10 transition ${
                p >= totalPages
                  ? "pointer-events-none text-zinc-600"
                  : "text-zinc-300 hover:bg-white/10"
              }`}
            >
              Next →
            </button>
          </div>
        </div>
      </section>
    </>
  );
}
