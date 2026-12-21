// src/app/api/admin/route.js
import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import {
  readBfeState,
  writeBfeState,
  checkRateLimit,
  computeFifthSeatSummary,
  computeBeetrootSummary,
  computeCombinedEpisodeScore,
  buildGoogleFormLink,
  buildFullBackupCsv,
  hasCloudKv,
  GOOGLE_BACKUP_SHEET_URL,
} from "@/lib/bfeStore";
import { searchMovie } from "@/lib/tmdb";
import { getExpectedPatronKey } from "@/lib/patronAuth";
import { syncNewEpisodesAutomatically } from "@/lib/autoEpisodeSync";
import { ensureDynamicTranscriptsLoaded } from "@/lib/transcriptSearch";

export const maxDuration = 300;

function getClientIp(req) {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown"
  );
}

function verifyAdmin(req) {
  const expected = process.env.ADMIN_PASSCODE || "bfe-vault";
  const provided = String(req.headers.get("x-bfe-passcode") || "").trim();
  return Boolean(provided && provided === expected);
}

export async function GET(req) {
  if (!verifyAdmin(req)) {
    await checkRateLimit(`admin_fail:${getClientIp(req)}`, { limit: 15, windowSec: 900 });
    return NextResponse.json({ ok: false, error: "Invalid admin passcode." }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);

  if (searchParams.get("export") === "csv") {
    const state = await readBfeState({ fresh: true });
    const csv = buildFullBackupCsv(state);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="bfe-submissions-backup-${new Date()
          .toISOString()
          .slice(0, 10)}.csv"`,
      },
    });
  }

  const tmdbQuery = String(searchParams.get("tmdbQuery") || "").trim();
  if (tmdbQuery) {
    const results = await searchMovie(tmdbQuery).catch(() => []);
    return NextResponse.json({
      ok: true,
      movies: results.slice(0, 6).map((m) => ({
        id: m.id,
        title: m.title,
        year: m.release_date ? String(m.release_date).slice(0, 4) : "",
        posterPath: m.poster_path || "",
      })),
    });
  }

  const state = await readBfeState({ fresh: true });
  const detailedSchedule = state.schedule.map((s) => ({
    ...s,
    fifthSummary: computeFifthSeatSummary(state.fifthSeats?.[s.id] || []),
    beetSummary: computeBeetrootSummary(state.beetroot?.[s.id]),
    googleFormLink: buildGoogleFormLink(s, state.evergreenGoogleForm),
  }));

  return NextResponse.json({
    ok: true,
    cloudKvActive: hasCloudKv(),
    googleSheetUrl: GOOGLE_BACKUP_SHEET_URL,
    patronAccessKey: getExpectedPatronKey(),
    evergreenGoogleForm: state.evergreenGoogleForm,
    schedule: detailedSchedule,
    gifRounds: state.gifRounds || [],
  });
}

export async function POST(req) {
  if (!verifyAdmin(req)) {
    const rl = await checkRateLimit(`admin_fail:${getClientIp(req)}`, {
      limit: 15,
      windowSec: 900,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { ok: false, error: "Too many failed passcode attempts. Try again later." },
        { status: 429 }
      );
    }
    return NextResponse.json({ ok: false, error: "Invalid admin passcode." }, { status: 401 });
  }

  try {
    const body = await req.json();
    const action = String(body?.action || "");

    if (action === "toggle_read") {
      const { filmId, entryId } = body;
      await writeBfeState(
        (draft) => {
          const list = draft.fifthSeats?.[filmId] || [];
          const target = list.find((e) => e.id === entryId);
          if (target) target.readOnAir = !target.readOnAir;
          return draft;
        },
        { type: "toggle_read", filmId, entryId }
      );
      return NextResponse.json({ ok: true });
    }

    if (action === "crown_gif") {
      const { roundId, entryId } = body;
      await writeBfeState(
        (draft) => {
          const round = (draft.gifRounds || []).find((r) => r.id === roundId);
          if (round) round.winnerEntryId = entryId;
          return draft;
        },
        { type: "crown_gif", roundId, entryId }
      );
      revalidatePath("/gif");
      return NextResponse.json({ ok: true });
    }

    if (action === "delete_fifth_seat") {
      const { filmId, entryId } = body;
      await writeBfeState(
        (draft) => {
          if (Array.isArray(draft.fifthSeats?.[filmId])) {
            draft.fifthSeats[filmId] = draft.fifthSeats[filmId].filter((e) => e.id !== entryId);
          }
          return draft;
        },
        { type: "delete_fifth_seat", filmId, entryId }
      );
      revalidatePath("/");
      revalidatePath("/fifth-seat");
      return NextResponse.json({ ok: true });
    }

    if (action === "delete_beetroot_comment") {
      const { filmId, commentId } = body;
      await writeBfeState(
        (draft) => {
          if (Array.isArray(draft.beetroot?.[filmId]?.comments)) {
            draft.beetroot[filmId].comments = draft.beetroot[filmId].comments.filter(
              (c) => c.id !== commentId
            );
          }
          return draft;
        },
        { type: "delete_beetroot_comment", filmId, commentId }
      );
      revalidatePath("/fifth-seat");
      return NextResponse.json({ ok: true });
    }

    if (action === "delete_gif_entry") {
      const { roundId, entryId } = body;
      await writeBfeState(
        (draft) => {
          const round = (draft.gifRounds || []).find((r) => r.id === roundId);
          if (round && Array.isArray(round.entries)) {
            round.entries = round.entries.filter((e) => e.id !== entryId);
            if (round.winnerEntryId === entryId) round.winnerEntryId = null;
          }
          return draft;
        },
        { type: "delete_gif_entry", roundId, entryId }
      );
      revalidatePath("/gif");
      return NextResponse.json({ ok: true });
    }

    if (action === "set_schedule_status") {
      const filmId = String(body?.filmId || "").trim();
      const status = String(body?.status || "").trim();
      if (!["open", "upcoming", "closed"].includes(status)) {
        return NextResponse.json({ ok: false, error: "Invalid status." }, { status: 400 });
      }
      await writeBfeState(
        (draft) => {
          if (status === "open") {
            for (const s of draft.schedule || []) {
              if (s.status === "open" && s.id !== filmId) s.status = "closed";
            }
          }
          const target = (draft.schedule || []).find((s) => s.id === filmId);
          if (target) target.status = status;
          draft.schedule.sort((a, b) =>
            a.status === "open" ? -1 : b.status === "open" ? 1 : (b.episodeNum || 0) - (a.episodeNum || 0)
          );
          return draft;
        },
        { type: "set_schedule_status", filmId, status }
      );
      revalidatePath("/");
      revalidatePath("/fifth-seat");
      revalidatePath("/fifth-seat/opengraph-image");
      return NextResponse.json({ ok: true });
    }

    if (action === "delete_schedule") {
      const filmId = String(body?.filmId || "").trim();
      await writeBfeState(
        (draft) => {
          draft.schedule = (draft.schedule || []).filter((s) => s.id !== filmId);
          return draft;
        },
        { type: "delete_schedule", filmId }
      );
      revalidatePath("/");
      revalidatePath("/fifth-seat");
      revalidatePath("/fifth-seat/opengraph-image");
      return NextResponse.json({ ok: true });
    }

    if (action === "save_episode_scores") {
      const epNum = Number(body?.episodeNum);
      const filmId = String(body?.filmId || "").trim();
      const rawHosts = body?.hosts || {};
      const guestName = String(body?.guestName || "").trim();
      const guestScore = Number(body?.guestScore);
      if (!epNum || !Number.isFinite(epNum)) {
        return NextResponse.json({ ok: false, error: "Missing episode number." }, { status: 400 });
      }
      const cleanHosts = {};
      for (const k of ["ian", "liam", "megan", "georgia", "kevin"]) {
        const raw = rawHosts[k];
        if (raw !== "" && raw !== null && raw !== undefined) {
          const val = Number(raw);
          if (Number.isFinite(val) && val >= 0 && val <= 10) cleanHosts[k] = val;
        }
      }
      const cleanGuests =
        guestName && Number.isFinite(guestScore) && guestScore >= 0 && guestScore <= 10
          ? [{ name: guestName, score: guestScore }]
          : [];
      await writeBfeState(
        (draft) => {
          draft.episodeOverrides = draft.episodeOverrides || {};
          const sched = (draft.schedule || []).find(
            (s) => s.id === filmId || Number(s.episodeNum) === epNum
          );
          const fifthSummary = sched ? computeFifthSeatSummary(draft.fifthSeats?.[sched.id] || []) : null;
          const prev = draft.episodeOverrides[String(epNum)] || {};
          const fifthSeatAvg = fifthSummary?.average ?? prev.fifthSeatAvg ?? null;
          const combinedScore = computeCombinedEpisodeScore({
            hosts: cleanHosts,
            guests: cleanGuests,
            fifthSeatAvg,
          });
          draft.episodeOverrides[String(epNum)] = {
            ...prev,
            epNum,
            title: prev.title || (sched ? `Episode ${epNum} - ${sched.title}` : `Episode ${epNum}`),
            filmTitle: prev.filmTitle || sched?.title || "",
            year: prev.year || sched?.year || "",
            tmdbId: prev.tmdbId || sched?.tmdbId || null,
            hosts: cleanHosts,
            ...(cleanGuests.length ? { guests: cleanGuests } : {}),
            ...(fifthSummary?.count
              ? {
                  fifthSeatAvg: fifthSummary.average,
                  fifthSeatCount: fifthSummary.count,
                  fifthSeatVoters: fifthSummary.entries.map((e) => ({
                    name: e.name,
                    score: e.score,
                    quote: e.thoughts || "",
                  })),
                }
              : {}),
            combinedScore,
          };
          return draft;
        },
        { type: "save_episode_scores", epNum }
      );
      revalidatePath("/");
      revalidatePath("/leaderboard");
      return NextResponse.json({ ok: true });
    }

    if (action === "set_gif_thread") {
      const roundId = String(body?.roundId || "").trim();
      const threadTweetUrl = String(body?.threadTweetUrl || "").trim();
      await writeBfeState(
        (draft) => {
          const round = (draft.gifRounds || []).find((r) => r.id === roundId);
          if (round) round.threadTweetUrl = threadTweetUrl;
          return draft;
        },
        { type: "set_gif_thread", roundId, threadTweetUrl }
      );
      revalidatePath("/gif");
      return NextResponse.json({ ok: true });
    }

    if (action === "save_evergreen_form") {
      const baseUrl = String(body?.baseUrl || "").trim();
      const filmEntryId = String(body?.filmEntryId || "").trim();
      await writeBfeState(
        (draft) => {
          draft.evergreenGoogleForm = { baseUrl, filmEntryId };
          return draft;
        },
        { type: "save_evergreen_form" }
      );
      return NextResponse.json({ ok: true });
    }

    if (action === "upsert_schedule") {
      const film = body?.film || {};
      const id =
        String(film.id || "").trim() ||
        `sched-${Date.now()}-${String(film.title || "film")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")}`;

      await writeBfeState(
        (draft) => {
          if (film.makePrimaryOpen) {
            for (const s of draft.schedule) {
              if (s.status === "open") s.status = "closed";
            }
          }
          const entry = {
            id,
            title: String(film.title || "").trim(),
            year: String(film.year || "").trim(),
            tmdbId: film.tmdbId ? Number(film.tmdbId) : null,
            episodeNum: film.episodeNum ? Number(film.episodeNum) : null,
            episodeDate: String(film.episodeDate || "").trim(),
            cutoffIso: String(film.cutoffIso || "").trim(),
            pickNote: String(film.pickNote || "").trim(),
            googleFormUrl: String(film.googleFormUrl || "").trim(),
            status: film.status || "open",
          };
          const idx = draft.schedule.findIndex((s) => s.id === id);
          if (idx >= 0) draft.schedule[idx] = entry;
          else draft.schedule.unshift(entry);

          if (film.randomWord && entry.episodeNum) {
            const roundId = `ep-${entry.episodeNum}`;
            const existingRound = draft.gifRounds.find((r) => r.epNum === entry.episodeNum);
            if (existingRound) {
              existingRound.randomWord = String(film.randomWord).trim();
              existingRound.filmTitle = entry.title;
            } else {
              for (const r of draft.gifRounds) {
                if (r.status === "open") r.status = "closed";
              }
              draft.gifRounds.unshift({
                id: roundId,
                epNum: entry.episodeNum,
                filmTitle: entry.title,
                randomWord: String(film.randomWord).trim(),
                hint: `Announced in Episode ${entry.episodeNum} Endgame.`,
                status: "open",
                winnerEntryId: null,
                entries: [],
              });
            }
          }
          return draft;
        },
        { type: "upsert_schedule", title: film.title, episodeNum: film.episodeNum }
      );
      revalidatePath("/");
      revalidatePath("/fifth-seat");
      revalidatePath("/fifth-seat/opengraph-image");
      revalidatePath("/gif");
      revalidatePath("/leaderboard");
      return NextResponse.json({ ok: true });
    }

    if (action === "sync_latest_rss") {
      const result = await syncNewEpisodesAutomatically({ maxToProcess: 1 });
      await ensureDynamicTranscriptsLoaded();
      revalidatePath("/");
      revalidatePath("/fifth-seat");
      revalidatePath("/fifth-seat/opengraph-image");
      revalidatePath("/gif");
      revalidatePath("/leaderboard");
      revalidatePath("/chat");
      return NextResponse.json(result);
    }

    return NextResponse.json({ ok: false, error: "Unknown action." }, { status: 400 });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e?.message || "Admin update failed." },
      { status: 500 }
    );
  }
}
