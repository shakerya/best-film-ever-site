import Link from "next/link";
import { notFound } from "next/navigation";
import { getEpisodesFromRss } from "@/lib/podcast";
import {
  resolveEpisodeMovieCached,
  getMovieBundle,
  getVerifiedEpisodeTmdb,
  tmdbImageUrl,
} from "@/lib/tmdb";
import { getEpisodeNumberIfFullReview, stripLeadingEpisodeNumber } from "@/lib/episodeMeta";
import { hostsForKeys } from "@/lib/hosts";
import { getMergedEpisodeDataByNumber, BFE_LINKS } from "@/lib/bfeStore";
import EpisodePlayButton from "@/components/EpisodePlayButton";
import BfeEndgameGames from "@/components/BfeEndgameGames";

export const revalidate = 3600;

export async function generateStaticParams() {
  return [];
}

function decodeEntities(s) {
  if (!s) return "";
  return String(s)
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&apos;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">");
}

function formatDateStable(isoOrPubDate) {
  if (!isoOrPubDate) return "";
  const d = new Date(isoOrPubDate);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(d);
}

function formatRuntime(mins) {
  const m = Number(mins);
  if (!Number.isFinite(m) || m <= 0) return "";
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h <= 0) return `${r}m`;
  if (r === 0) return `${h}h`;
  return `${h}h ${r}m`;
}

function GenreChip({ children }) {
  return (
    <span className="inline-flex items-center rounded-full bg-white/[0.08] px-2.5 py-0.5 sm:px-3 sm:py-1 text-[11px] sm:text-xs text-zinc-200 ring-1 ring-white/10">
      {children}
    </span>
  );
}

function ButtonPrimary({ href, children, title }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={title}
      className="inline-flex items-center justify-center rounded-full bg-white px-3.5 py-1.5 sm:px-4 sm:py-2 text-xs font-semibold text-zinc-950 hover:bg-zinc-200 transition"
    >
      {children}
    </a>
  );
}

function ButtonGhost({ href, children, title }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={title}
      className="inline-flex items-center justify-center rounded-full bg-white/[0.08] px-3.5 py-1.5 sm:px-4 sm:py-2 text-xs font-medium text-white ring-1 ring-white/15 hover:bg-white/15 transition"
    >
      {children}
    </a>
  );
}

function HostStrip({ hostKeys, guests = [] }) {
  const keys = Array.isArray(hostKeys) ? hostKeys : [];
  const hosts = hostsForKeys(keys);
  const cleanGuests = (Array.isArray(guests) ? guests : [])
    .map((g) => String(g?.name || "").trim())
    .filter(Boolean);
  if (!hosts.length && !cleanGuests.length) return null;

  return (
    <div className="mt-3 sm:mt-4 flex flex-wrap items-center gap-1.5 sm:gap-2">
      {hosts.slice(0, 7).map((h) => (
        <div
          key={h.key}
          className="inline-flex items-center gap-1.5 rounded-full bg-black/45 px-2.5 py-1 ring-1 ring-white/10"
          title={h.name}
        >
          {h.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={h.image}
              alt={h.name}
              className="h-5 w-5 sm:h-6 sm:w-6 rounded-full object-cover"
              loading="lazy"
            />
          ) : (
            <span
              className={`inline-flex h-5 w-5 sm:h-6 sm:w-6 items-center justify-center rounded-full text-[10px] font-bold tracking-tight ring-1 ${
                h.badgeClass || "bg-zinc-800 text-zinc-200 ring-white/15"
              }`}
            >
              {h.initials || h.name.slice(0, 2)}
            </span>
          )}
          <span className="text-xs font-medium text-zinc-200">{h.name}</span>
        </div>
      ))}

      {cleanGuests.map((guestName) => (
        <div
          key={`guest-${guestName}`}
          className="inline-flex items-center gap-1.5 rounded-full bg-amber-300/10 px-2.5 py-1 ring-1 ring-amber-300/30"
          title={`Guest: ${guestName}`}
        >
          <span className="text-[10px] font-semibold uppercase tracking-wider text-amber-300">
            Guest
          </span>
          <span className="text-xs font-medium text-amber-100">{guestName}</span>
        </div>
      ))}
    </div>
  );
}

function CastStripItem({ person }) {
  const img = person?.profile_path ? tmdbImageUrl(person.profile_path, "w342") : "";
  const name = person?.name || "";
  const character = person?.character || "";

  return (
    <div className="flex w-[200px] sm:w-[230px] shrink-0 snap-start items-center gap-3 rounded-2xl bg-zinc-950/60 p-3 ring-1 ring-white/[0.08]">
      <div className="h-12 w-12 sm:h-14 sm:w-14 overflow-hidden rounded-xl bg-zinc-800 ring-1 ring-white/10 shrink-0">
        {img ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={img} alt={name} className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-sm font-semibold text-zinc-500">
            {name ? name.slice(0, 1).toUpperCase() : "?"}
          </div>
        )}
      </div>

      <div className="min-w-0">
        <div className="truncate text-xs sm:text-sm font-semibold text-white">{name}</div>
        {character ? (
          <div className="mt-0.5 line-clamp-2 text-[11px] sm:text-xs text-zinc-400">{character}</div>
        ) : (
          <div className="mt-0.5 text-xs text-zinc-500">Cast</div>
        )}
      </div>
    </div>
  );
}

function DirectorCard({ director }) {
  if (!director) return null;

  const name = director?.name || "";
  const img = director?.profile_path ? tmdbImageUrl(director.profile_path, "w342") : "";
  const personUrl = director?.id ? `https://www.themoviedb.org/person/${director.id}` : "";

  return (
    <section className="rounded-2xl sm:rounded-3xl bg-zinc-900/60 p-5 sm:p-6 ring-1 ring-white/[0.08]">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-base font-semibold text-white">Director</h2>
        {personUrl ? (
          <a
            className="text-xs text-zinc-400 hover:text-white transition"
            href={personUrl}
            target="_blank"
            rel="noreferrer"
          >
            TMDB →
          </a>
        ) : null}
      </div>

      <div className="mt-4 flex items-center gap-4">
        <div className="h-14 w-14 sm:h-16 sm:w-16 overflow-hidden rounded-2xl bg-zinc-800 ring-1 ring-white/10 shrink-0">
          {img ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={img} alt={name} className="h-full w-full object-cover" loading="lazy" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-sm font-semibold text-zinc-500">
              {name ? name.slice(0, 1).toUpperCase() : "?"}
            </div>
          )}
        </div>

        <div>
          <div className="text-base font-semibold text-white">{name}</div>
          <div className="mt-0.5 text-xs text-zinc-400">Director</div>
        </div>
      </div>
    </section>
  );
}

function sanitizeShowNotesHtml(html) {
  return String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript:/gi, "");
}

export async function generateMetadata({ params }) {
  const { slug } = await params;
  const episodes = await getEpisodesFromRss();
  const ep = episodes.find((e) => e.slug === slug);

  if (!ep) return { title: "Episode not found" };

  const title = decodeEntities(ep.title);
  const description = decodeEntities(ep.descriptionText || "").slice(0, 160);
  const epNum = getEpisodeNumberIfFullReview(ep.title);
  const verified = epNum ? getVerifiedEpisodeTmdb(epNum) : null;
  const poster = verified?.movie?.poster_path
    ? tmdbImageUrl(verified.movie.poster_path, "w780")
    : ep.posterUrl || ep.image || "/bfe-logo-512.png";

  return {
    title,
    description,
    openGraph: {
      title: `${title} • Best Film Ever`,
      description,
      images: poster ? [{ url: poster }] : undefined,
    },
    twitter: {
      card: "summary",
      title: `${title} • Best Film Ever`,
      description,
      images: poster ? [poster] : undefined,
    },
  };
}

export default async function EpisodePage({ params }) {
  const { slug } = await params;

  const episodes = await getEpisodesFromRss();
  const ep = episodes.find((e) => e.slug === slug);
  if (!ep) notFound();

  const epNum = getEpisodeNumberIfFullReview(ep.title);
  const isFullReview = epNum !== null;
  const bfeScorecard = epNum
    ? await getMergedEpisodeDataByNumber(epNum, { revalidate: 3600 })
    : null;

  let resolved = null;
  let bundle = null;

  if (isFullReview) {
    try {
      resolved = await resolveEpisodeMovieCached(ep.title, {
        epNum,
        tmdbId: bfeScorecard?.tmdbId,
        descriptionText: ep.descriptionText || "",
        revalidate: 86400,
        minScore: 55,
      });
      if (resolved?.movieId) {
        bundle = await getMovieBundle(resolved.movieId, {
          epNum,
          ageGameOverride: bfeScorecard?.ageGameOverride || null,
        });
      }
    } catch (e) {
      console.error("[TMDB] lookup failed:", e);
      resolved = null;
      bundle = null;
    }
  }

  const details = bundle?.details || null;
  const director = bundle?.director || null;
  const cast = Array.isArray(bundle?.cast) ? bundle.cast : [];
  const images = bundle?.images || null;
  const ageGameCast = Array.isArray(bundle?.ageGameCast) ? bundle.ageGameCast : [];

  const tmdbId = resolved?.movieId ? String(resolved.movieId) : "";
  const fallbackTitle = isFullReview ? stripLeadingEpisodeNumber(ep.title) : ep.title;

  const movieTitle = decodeEntities(
    details?.title || resolved?.movie?.title || fallbackTitle || "Episode"
  );

  const year =
    (resolved?.verified && resolved?.guess?.year) ||
    (details?.release_date
      ? String(details.release_date).slice(0, 4)
      : resolved?.movie?.release_date
        ? String(resolved.movie.release_date).slice(0, 4)
        : "");

  const runtime = details?.runtime ? formatRuntime(details.runtime) : "";
  const directorName = director?.name || "";
  const genres = Array.isArray(details?.genres) ? details.genres : [];

  const posterPath = details?.poster_path || resolved?.movie?.poster_path || "";
  const backdropPath =
    details?.backdrop_path ||
    images?.backdrops?.[0]?.file_path ||
    resolved?.movie?.backdrop_path ||
    "";

  const rssCoverUrl = ep.posterUrl || ep.image || "";
  const posterUrl = posterPath ? tmdbImageUrl(posterPath, "w780") : rssCoverUrl;
  const backdropUrl = backdropPath ? tmdbImageUrl(backdropPath, "w1280") : "";

  const letterboxdUrl = tmdbId
    ? `https://letterboxd.com/tmdb/${tmdbId}/`
    : movieTitle
      ? `https://letterboxd.com/search/${encodeURIComponent(movieTitle)}/`
      : "https://letterboxd.com/";

  const tmdbUrl = tmdbId ? `https://www.themoviedb.org/movie/${tmdbId}` : "";
  const published = formatDateStable(ep.isoDate || ep.pubDate);

  const metaItems = [
    epNum ? `Episode ${epNum}` : "",
    directorName ? `Dir. ${directorName}` : "",
    runtime,
    published,
    ep.durationPretty ? `${ep.durationPretty} pod` : "",
  ].filter(Boolean);

  const decodedNotes = decodeEntities(ep.descriptionText || "")
    .trim()
    .replace(/\s+/g, " ");
  const notesPreview = decodedNotes.slice(0, 320);

  return (
    <main className="min-h-screen bg-zinc-950 text-white">
      <div className="pointer-events-none fixed inset-0 -z-10">
        {backdropUrl ? (
          <div
            className="absolute inset-0 bg-cover bg-center opacity-20 blur-[2px] scale-[1.02]"
            style={{ backgroundImage: `url(${backdropUrl})` }}
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-zinc-900 to-zinc-950" />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-zinc-950/75 via-zinc-950/90 to-zinc-950" />
      </div>

      <div className="mx-auto max-w-6xl px-4 sm:px-6 pb-16 pt-5 sm:pt-8">
        <div className="mb-4 sm:mb-6 flex items-center justify-between gap-3">
          <Link
            href="/"
            prefetch={false}
            className="text-xs font-medium text-zinc-400 hover:text-white transition"
          >
            ← Library
          </Link>
          <Link
            href="/leaderboard"
            prefetch={false}
            className="text-xs font-medium text-zinc-400 hover:text-amber-300 transition"
          >
            Leaderboard →
          </Link>
        </div>

        {/* HERO (Compact side-by-side poster on mobile so title & meta appear right above the fold) */}
        <section className="relative overflow-hidden rounded-2xl sm:rounded-3xl ring-1 ring-white/[0.10]">
          {backdropUrl ? (
            <div className="absolute inset-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={backdropUrl} alt="" className="h-full w-full object-cover" loading="eager" />
              <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-black/70 to-black/90" />
              <div className="absolute inset-0 bg-gradient-to-r from-black/90 via-black/65 to-black/35" />
            </div>
          ) : rssCoverUrl ? (
            <div className="absolute inset-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={rssCoverUrl}
                alt=""
                className="h-full w-full object-cover scale-110 blur-2xl opacity-35"
                loading="eager"
              />
              <div className="absolute inset-0 bg-gradient-to-b from-zinc-950/50 via-zinc-950/80 to-zinc-950/95" />
            </div>
          ) : (
            <div className="absolute inset-0 bg-gradient-to-br from-zinc-900 to-zinc-950" />
          )}

          <div className="relative p-4 sm:p-6 md:p-8">
            <div className="flex items-start gap-4 sm:gap-6 md:gap-10">
              <div className="w-24 sm:w-40 md:w-[210px] shrink-0">
                <div className="overflow-hidden rounded-xl sm:rounded-2xl bg-black/30 ring-1 ring-white/15 shadow-2xl">
                  {posterPath ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={posterUrl}
                      alt={`${movieTitle} poster`}
                      className="aspect-[2/3] w-full object-cover"
                    />
                  ) : rssCoverUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={rssCoverUrl}
                      alt={`${movieTitle} cover art`}
                      className="aspect-square w-full object-cover"
                    />
                  ) : (
                    <div className="aspect-[2/3] bg-gradient-to-br from-zinc-800 to-zinc-950" />
                  )}
                </div>

                {isFullReview ? (
                  <div className="mt-3 hidden sm:flex flex-wrap gap-2">
                    <ButtonPrimary href={letterboxdUrl} title="Open on Letterboxd">
                      Letterboxd ↗
                    </ButtonPrimary>
                    {tmdbUrl ? (
                      <ButtonGhost href={tmdbUrl} title="Open on TMDB">
                        TMDB ↗
                      </ButtonGhost>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <span className="inline-flex items-center rounded-full bg-black/50 px-2.5 py-0.5 text-[10px] sm:text-[11px] font-medium tracking-[0.18em] text-zinc-300 ring-1 ring-white/10">
                    {tmdbId ? "FILM REVIEW" : "EPISODE"}
                  </span>
                  {bfeScorecard?.combinedScore ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-300/15 px-2.5 py-0.5 text-[11px] sm:text-xs font-semibold text-amber-300 ring-1 ring-amber-300/35">
                      ★ {bfeScorecard.combinedScore.toFixed(2)} BFE
                    </span>
                  ) : null}
                  {bfeScorecard?.beetrootPct !== undefined ? (
                    <span className="inline-flex items-center rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-zinc-200 ring-1 ring-white/15">
                      {bfeScorecard.beetrootPct}% Beetroot
                    </span>
                  ) : null}
                </div>

                <h1 className="mt-2 text-2xl sm:text-4xl md:text-5xl font-semibold tracking-tight leading-tight">
                  {movieTitle}
                  {year ? <span className="font-normal text-zinc-400"> ({year})</span> : null}
                </h1>

                <div className="mt-2 text-xs sm:text-sm text-zinc-300 leading-relaxed">
                  {metaItems.join(" · ")}
                </div>

                <HostStrip hostKeys={ep.hostKeys} guests={bfeScorecard?.guests || []} />

                {tmdbId && genres.length ? (
                  <div className="mt-3 hidden sm:flex flex-wrap gap-1.5">
                    {genres.map((g) => (
                      <GenreChip key={g.id || g.name}>{g.name}</GenreChip>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>

            {/* Mobile External Links + Genre Row */}
            {isFullReview ? (
              <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 sm:hidden">
                <div className="flex items-center gap-2">
                  <ButtonPrimary href={letterboxdUrl} title="Open on Letterboxd">
                    Letterboxd ↗
                  </ButtonPrimary>
                  {tmdbUrl ? (
                    <ButtonGhost href={tmdbUrl} title="Open on TMDB">
                      TMDB ↗
                    </ButtonGhost>
                  ) : null}
                </div>
                {tmdbId && genres.length ? (
                  <div className="flex flex-wrap gap-1">
                    {genres.slice(0, 2).map((g) => (
                      <GenreChip key={g.id || g.name}>{g.name}</GenreChip>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </section>

        {/* Official BFE Scorecard */}
        {bfeScorecard && (bfeScorecard.combinedScore || bfeScorecard.fifthSeatCount !== undefined) ? (
          <section className="mt-5 sm:mt-6 rounded-2xl sm:rounded-3xl bg-zinc-900/60 p-4 sm:p-6 ring-1 ring-white/[0.08]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-[0.16em] text-amber-300">
                  Official Episode Scorecard
                </div>
                <h2 className="mt-0.5 text-base sm:text-lg font-semibold text-white">
                  Host Verdicts & The Patron Fifth-Seat
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {bfeScorecard.randomWord ? (
                  <Link
                    href="/gif"
                    prefetch={false}
                    className="rounded-full bg-white/[0.08] px-3.5 py-1.5 text-xs font-medium text-white ring-1 ring-white/15 hover:bg-white/15 transition"
                  >
                    #BFERandomWord GIF Game →
                  </Link>
                ) : null}
                <Link
                  href="/fifth-seat"
                  prefetch={false}
                  className="rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-zinc-200 transition"
                >
                  Rate Upcoming Film →
                </Link>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-6">
              {Object.entries(bfeScorecard.hosts || {}).map(([hk, val]) => (
                <div
                  key={hk}
                  className="rounded-xl sm:rounded-2xl bg-zinc-950/75 p-3 text-center ring-1 ring-white/[0.08]"
                >
                  <div className="text-xs capitalize text-zinc-400">{hk}</div>
                  <div className="mt-0.5 text-xl sm:text-2xl font-semibold text-white tabular-nums">
                    {val}
                  </div>
                </div>
              ))}

              {(bfeScorecard.guests || []).map((g) => (
                <div
                  key={g.name}
                  className="rounded-xl sm:rounded-2xl bg-zinc-950/75 p-3 text-center ring-1 ring-white/[0.08]"
                >
                  <div className="truncate text-xs text-zinc-400">{g.name}</div>
                  <div className="mt-0.5 text-xl sm:text-2xl font-semibold text-white tabular-nums">
                    {g.score}
                  </div>
                </div>
              ))}

              <div className="rounded-xl sm:rounded-2xl bg-zinc-950/75 p-3 text-center ring-1 ring-amber-300/25">
                <div className="text-xs font-medium text-amber-300">5th Seat</div>
                <div className="mt-0.5 text-xl sm:text-2xl font-semibold text-white tabular-nums">
                  {bfeScorecard.fifthSeatAvg ?? "—"}
                </div>
                <div className="text-[10px] text-zinc-500">
                  {bfeScorecard.fifthSeatCount || 0} patron
                  {bfeScorecard.fifthSeatCount === 1 ? "" : "s"}
                </div>
              </div>

              {bfeScorecard.combinedScore ? (
                <div className="col-span-2 sm:col-span-1 rounded-xl sm:rounded-2xl bg-amber-300 text-zinc-950 p-3 text-center">
                  <div className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider">
                    Official BFE
                  </div>
                  <div className="mt-0.5 text-xl sm:text-2xl font-black tabular-nums">
                    {bfeScorecard.combinedScore.toFixed(2)}
                  </div>
                </div>
              ) : null}
            </div>

            {bfeScorecard.fifthSeatVoters?.length ? (
              <div className="mt-4 border-t border-white/[0.08] pt-4">
                <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                  Patrons in the Fifth Seat on This Episode
                </div>
                <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2 items-start">
                  {bfeScorecard.fifthSeatVoters.map((v) => (
                    <div
                      key={v.name}
                      className="rounded-xl bg-zinc-950/70 px-3.5 py-2.5 text-xs ring-1 ring-white/[0.06]"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-white">{v.name}</span>
                        <span className="font-semibold text-amber-300 tabular-nums">
                          {v.score !== null && v.score !== undefined ? `${v.score}/10` : "Read on air"}
                        </span>
                      </div>
                      {v.quote ? (
                        <p className="mt-1 text-zinc-400 leading-relaxed">“{v.quote}”</p>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </section>
        ) : null}

        {/* Cast strip */}
        {tmdbId && cast.length ? (
          <section className="mt-5 sm:mt-6 rounded-2xl sm:rounded-3xl bg-zinc-900/60 p-4 sm:p-5 ring-1 ring-white/[0.08]">
            <div className="flex items-baseline justify-between gap-4">
              <h2 className="text-base font-semibold text-white">Top Cast</h2>
              <div className="text-xs text-zinc-500">Swipe →</div>
            </div>

            <div className="mt-3.5 flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {cast.slice(0, 12).map((p) => (
                <CastStripItem key={p.credit_id || `${p.id}-${p.cast_id || ""}`} person={p} />
              ))}
            </div>
          </section>
        ) : null}

        {/* BODY */}
        <div className="mt-6 sm:mt-8 grid grid-cols-1 gap-6 sm:gap-8 lg:grid-cols-[1fr_340px]">
          <section className="space-y-6">
            {ep.audioUrl ? (
              <div className="rounded-2xl sm:rounded-3xl bg-zinc-900/60 p-4 sm:p-6 ring-1 ring-white/[0.08]">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-[0.16em] text-zinc-500">
                      Audio
                    </div>
                    <h2 className="mt-0.5 text-base font-semibold text-white">Listen to Episode</h2>
                  </div>
                  <EpisodePlayButton
                    title={decodeEntities(ep.title)}
                    slug={ep.slug}
                    audioUrl={ep.audioUrl}
                    posterUrl={posterUrl}
                  />
                </div>
                <div className="mt-3.5">
                  <audio controls preload="metadata" src={ep.audioUrl} className="w-full" />
                </div>
              </div>
            ) : null}

            {isFullReview ? (
              <BfeEndgameGames
                movieTitle={movieTitle}
                releaseYear={year}
                ageGameCast={ageGameCast}
                onAirMatched={Boolean(bundle?.ageGameOnAirMatched)}
                budget={details?.budget || 0}
                revenue={details?.revenue || 0}
              />
            ) : null}

            {tmdbId && details?.overview ? (
              <div className="rounded-2xl sm:rounded-3xl bg-zinc-900/60 p-5 sm:p-6 ring-1 ring-white/[0.08]">
                <h2 className="text-base font-semibold text-white">Synopsis</h2>
                <p className="mt-2 max-w-3xl text-sm leading-relaxed text-zinc-300">
                  {details.overview}
                </p>
              </div>
            ) : null}

            <div className="rounded-2xl sm:rounded-3xl bg-zinc-900/60 p-5 sm:p-6 ring-1 ring-white/[0.08]">
              <h2 className="text-base font-semibold text-white">Show Notes</h2>

              {notesPreview ? (
                <p className="mt-2 text-sm text-zinc-300 leading-relaxed">
                  {notesPreview}
                  {decodedNotes.length > notesPreview.length ? "…" : ""}
                </p>
              ) : (
                <p className="mt-2 text-sm text-zinc-500">No show notes.</p>
              )}

              <details className="mt-4 rounded-xl sm:rounded-2xl bg-zinc-950/70 ring-1 ring-white/[0.08] p-3.5 sm:p-4">
                <summary className="cursor-pointer select-none text-xs font-semibold text-zinc-200">
                  Read full show notes
                </summary>

                <div
                  id="full-notes"
                  className="prose prose-invert mt-3.5 max-w-none text-sm prose-a:text-amber-300 prose-a:underline hover:prose-a:no-underline break-words"
                  style={{ lineHeight: 1.65 }}
                  dangerouslySetInnerHTML={{ __html: sanitizeShowNotesHtml(ep.descriptionHtml) }}
                />
              </details>
            </div>
          </section>

          <aside className="space-y-6">
            {tmdbId && director ? <DirectorCard director={director} /> : null}

            <section className="rounded-2xl sm:rounded-3xl bg-zinc-900/60 p-5 sm:p-6 ring-1 ring-white/[0.08]">
              <h2 className="text-base font-semibold text-white">Join the Fifth Seat</h2>
              <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                BFE Patrons vote on upcoming films, submit Fifth-Seat rankings (counting as one
                equal co-host chair), and unlock the advance film slate.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <a
                  href={BFE_LINKS.patreon}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center justify-center rounded-full bg-amber-300 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-200 transition"
                >
                  Join Patreon ↗
                </a>
                <Link
                  href="/fifth-seat"
                  prefetch={false}
                  className="inline-flex items-center justify-center rounded-full bg-white/[0.08] px-4 py-2 text-xs font-medium text-white ring-1 ring-white/15 hover:bg-white/15 transition"
                >
                  This Week’s Film
                </Link>
              </div>
            </section>

            <section className="rounded-2xl sm:rounded-3xl bg-zinc-900/60 p-5 sm:p-6 ring-1 ring-white/[0.08]">
              <h2 className="text-base font-semibold text-white">Details</h2>

              <div className="mt-4 space-y-2.5 text-xs text-zinc-400">
                <div className="flex items-center justify-between gap-3">
                  <div>Episode #</div>
                  <div className="text-zinc-200">{epNum ? String(epNum) : "—"}</div>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div>Director</div>
                  <div className="text-zinc-200">{directorName || "—"}</div>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div>Runtime</div>
                  <div className="text-zinc-200">{runtime || "—"}</div>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div>Release year</div>
                  <div className="text-zinc-200">{year || "—"}</div>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div>Published</div>
                  <div className="text-zinc-200">{published || "—"}</div>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div>Episode length</div>
                  <div className="text-zinc-200">{ep.durationPretty || "—"}</div>
                </div>
                {bfeScorecard?.guests?.length ? (
                  <div className="flex items-center justify-between gap-3">
                    <div>Guest{bfeScorecard.guests.length === 1 ? "" : "s"}</div>
                    <div className="text-right text-amber-300">
                      {bfeScorecard.guests.map((g) => g.name).join(", ")}
                    </div>
                  </div>
                ) : null}
              </div>
            </section>
          </aside>
        </div>
      </div>
    </main>
  );
}
