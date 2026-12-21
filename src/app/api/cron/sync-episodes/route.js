// src/app/api/cron/sync-episodes/route.js
import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { syncNewEpisodesAutomatically } from "@/lib/autoEpisodeSync";
import { ensureDynamicTranscriptsLoaded, getArchiveStats } from "@/lib/transcriptSearch";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(req) {
  const cronSecret = process.env.CRON_SECRET;
  const adminCode = process.env.ADMIN_PASSCODE || "bfe-vault";
  const authHeader = req.headers.get("authorization") || "";
  const passHeader = req.headers.get("x-bfe-passcode") || "";

  const authorizedByCron = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);
  const authorizedByAdmin = Boolean(adminCode && passHeader === adminCode);

  if (!authorizedByCron && !authorizedByAdmin) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await syncNewEpisodesAutomatically({ maxToProcess: 1 });

    if (result.ok && !result.upToDate && result.processed?.length) {
      await ensureDynamicTranscriptsLoaded({ revalidate: undefined });
      revalidatePath("/");
      revalidatePath("/fifth-seat");
      revalidatePath("/fifth-seat/opengraph-image");
      revalidatePath("/gif");
      revalidatePath("/leaderboard");
      revalidatePath("/chat");
      for (const p of result.processed) {
        if (p.slug) revalidatePath(`/episodes/${p.slug}`);
      }
    }

    const stats = getArchiveStats();
    return NextResponse.json({
      ...result,
      indexedTranscriptCount: stats.episodeCount,
    });
  } catch (err) {
    console.error("[cron/sync-episodes] Error:", err);
    return NextResponse.json(
      { ok: false, error: err?.message || "Auto-sync failed" },
      { status: 500 }
    );
  }
}
