import Image from "next/image";
import { notFound } from "next/navigation";
import { isUuid, sharedReel } from "@/lib/queries/showcase";

export const dynamic = "force-dynamic";
export const metadata = { title: "Shared ad · AdPilot", robots: { index: false, follow: false } };

export default async function SharedAd({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const reel = isUuid(id) ? await sharedReel(id) : null;
  if (!reel) notFound();
  const mediaUrl = `/reels/${reel.id}/media`;

  return (
    <main className="min-h-screen bg-[#0c0b12] px-5 py-8 text-white sm:py-12">
      <article className="mx-auto max-w-lg">
        <header className="mb-5 flex items-center gap-3">
          <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-full bg-violet-600 font-bold">
            {Array.from(reel.advertiserName.trim())[0]?.toUpperCase() || "A"}
          </span>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-violet-300">Shared from AdPilot</p>
            <h1 className="break-words text-xl font-semibold">{reel.advertiserName}</h1>
          </div>
        </header>
        <div className="overflow-hidden rounded-3xl border border-white/10 bg-black">
          {reel.kind === "video" ? (
            <video src={mediaUrl} controls playsInline preload="metadata" className="max-h-[72vh] w-full" aria-label={`Ad by ${reel.advertiserName}`} />
          ) : (
            <Image unoptimized src={mediaUrl} width={512} height={512} alt={`Ad by ${reel.advertiserName}`} className="max-h-[72vh] w-full object-contain" />
          )}
        </div>
        {reel.caption && <p className="mt-5 whitespace-pre-wrap break-words text-sm leading-relaxed text-white/80">{reel.caption}</p>}
        {reel.orderUrl && (
          <a href={reel.orderUrl} rel="noreferrer" className="mt-5 inline-flex rounded-full bg-white px-5 py-3 text-sm font-semibold text-black">
            Visit advertiser’s store ↗
          </a>
        )}
      </article>
    </main>
  );
}
