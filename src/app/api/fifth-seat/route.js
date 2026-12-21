// src/app/api/fifth-seat/route.js
import { NextResponse, after } from "next/server";
import { revalidatePath } from "next/cache";
import {
  readBfeState,
  writeBfeState,
  computeFifthSeatSummary,
  getPatronContributorLeaderboard,
  forwardToGoogleSheetWebhook,
} from "@/lib/bfeStore";
import { canonicalizePatronName } from "@/lib/bfeRoster";
import { hasPatronCookie } from "@/lib/patronAuth";

export async function GET() {
  const [state, isPatron] = await Promise.all([readBfeState(), hasPatronCookie()]);
  const visibleSchedule = isPatron
    ? state.schedule
    : state.schedule.filter((s) => s.status !== "upcoming");

  const summaries = {};
  for (const s of visibleSchedule) {
    const raw = computeFifthSeatSummary(state.fifthSeats?.[s.id] || []);
    // Never expose individual Patron scores/thoughts before the episode airs
    summaries[s.id] =
      s.status === "closed"
        ? raw
        : { count: raw.count, average: null, entries: [] };
  }
  return NextResponse.json({
    ok: true,
    schedule: visibleSchedule,
    summaries,
    contributors: await getPatronContributorLeaderboard(state),
  });
}

export async function POST(req) {
  if (!(await hasPatronCookie())) {
    return NextResponse.json(
      {
        ok: false,
        error: "BFE Patron access required. Unlock via the Magic Link on patreon.com/BFE first!",
      },
      { status: 403 }
    );
  }

  try {
    const body = await req.json();
    if (body?.website) {
      return NextResponse.json({ ok: true });
    }

    const filmId = String(body?.filmId || "").trim();
    const name = String(body?.name || "").trim().slice(0, 80);
    const score = Number.parseInt(String(body?.score ?? ""), 10);
    const thoughts = String(body?.thoughts || "").trim().slice(0, 2000);
    const hostQuestion = String(body?.hostQuestion || "").trim().slice(0, 500);

    if (!filmId) {
      return NextResponse.json({ ok: false, error: "Missing film ID." }, { status: 400 });
    }
    if (!name) {
      return NextResponse.json({ ok: false, error: "Please enter your name." }, { status: 400 });
    }
    if (!Number.isInteger(score) || score < 1 || score > 10) {
      return NextResponse.json(
        { ok: false, error: "Please choose an integer score from 1 to 10." },
        { status: 400 }
      );
    }

    // Validate film exists & is still open BEFORE acquiring write lock / writing to Redis
    const preState = await readBfeState({ fresh: true });
    const preFilm = (preState.schedule || []).find((s) => s.id === filmId);
    if (!preFilm) {
      return NextResponse.json({ ok: false, error: "Film not found in schedule." }, { status: 404 });
    }
    if (preFilm.status === "closed") {
      return NextResponse.json(
        { ok: false, error: "Fifth-Seat submissions have closed for this episode." },
        { status: 400 }
      );
    }

    const entry = {
      id: `5th-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      score,
      thoughts,
      hostQuestion,
      source: "site",
      readOnAir: false,
      createdAt: new Date().toISOString(),
    };

    let filmTitle = preFilm.title || filmId;
    let closedDuringWrite = false;
    const nextState = await writeBfeState(
      (draft) => {
        const film = draft.schedule.find((s) => s.id === filmId);
        if (!film || film.status === "closed") {
          closedDuringWrite = true;
          return draft;
        }
        filmTitle = film.title;
        if (!draft.fifthSeats[filmId]) draft.fifthSeats[filmId] = [];
        const existingIdx = draft.fifthSeats[filmId].findIndex(
          (e) => e.name.toLowerCase() === name.toLowerCase() && e.source === "site"
        );
        if (existingIdx >= 0) {
          draft.fifthSeats[filmId][existingIdx] = {
            ...draft.fifthSeats[filmId][existingIdx],
            score,
            thoughts,
            hostQuestion,
            updatedAt: entry.createdAt,
          };
        } else {
          draft.fifthSeats[filmId].push(entry);
        }
        return draft;
      },
      { type: "fifth_seat", filmId, name, score, thoughts, hostQuestion }
    );

    if (closedDuringWrite) {
      return NextResponse.json(
        { ok: false, error: "Fifth-Seat submissions have closed for this episode." },
        { status: 400 }
      );
    }

    revalidatePath("/");
    revalidatePath("/fifth-seat");

    after(async () => {
      await forwardToGoogleSheetWebhook("fifth_seat_submission", {
        filmId,
        filmTitle,
        ...entry,
      });
    });

    const summary = computeFifthSeatSummary(nextState.fifthSeats?.[filmId] || []);
    const contributors = await getPatronContributorLeaderboard(nextState);
    const canonicalName = canonicalizePatronName(name) || name;
    const myRank =
      contributors.find((c) => c.name.toLowerCase() === canonicalName.toLowerCase()) ||
      contributors.find((c) => c.name.toLowerCase() === name.toLowerCase()) ||
      null;

    return NextResponse.json({
      ok: true,
      count: summary.count,
      myContributorProfile: myRank,
    });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e?.message || "Failed saving Fifth-Seat submission." },
      { status: 500 }
    );
  }
}
