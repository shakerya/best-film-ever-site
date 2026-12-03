// src/app/chat/page.js
import { getArchiveStats, ensureDynamicTranscriptsLoaded } from "@/lib/transcriptSearch";
import ArchiveChatClient from "@/components/ArchiveChatClient";

export const revalidate = 3600;

export const metadata = {
  title: "BFE Vault AI",
  robots: { index: false, follow: false },
};

export default async function ArchiveChatPage() {
  await ensureDynamicTranscriptsLoaded({ revalidate: 3600 });
  const stats = getArchiveStats();
  const hasLlmKey = Boolean(
    process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY || process.env.OPENAI_API_KEY
  );
  const requiresPasscode = process.env.PUBLIC_PATRON_CHAT !== "true";

  return (
    <main className="min-h-[calc(100vh-5.5rem)] bg-zinc-950 text-white">
      <div className="pointer-events-none fixed inset-0 -z-10">
        <div className="absolute inset-0 bg-[radial-gradient(900px_circle_at_50%_-10%,rgba(251,191,36,0.07),transparent_55%)]" />
        <div className="absolute inset-0 bg-[radial-gradient(700px_circle_at_85%_20%,rgba(255,255,255,0.03),transparent_50%)]" />
      </div>
      <ArchiveChatClient
        stats={stats}
        hasLlmKey={hasLlmKey}
        requiresPasscode={requiresPasscode}
      />
    </main>
  );
}
