"use client";

import Image from "next/image";
import { useEffect, useId, useState, type FormEvent } from "react";
import { useSession } from "@/components/providers";
import { api } from "@/lib/api-client";
import type { BusinessAsset, Campaign } from "@/lib/types";

export function CampaignStartForm({ businessId, onStart, className }: {
  businessId: string;
  onStart: (campaign: Campaign) => void;
  className: string;
}) {
  const { t } = useSession();
  const photoId = useId();
  const [prompt, setPrompt] = useState("");
  const [assets, setAssets] = useState<BusinessAsset[]>([]);
  const [assetError, setAssetError] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api<{ assets: BusinessAsset[] }>(`/api/businesses/${businessId}/assets`, { signal: controller.signal })
      .then(({ assets }) => setAssets(assets.filter((asset) => asset.kind === "product_photo")))
      .catch(() => {
        if (!controller.signal.aborted) setAssetError(true);
      });
    return () => controller.abort();
  }, [businessId]);

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || prompt.trim().length < 3) return;
    setError("");
    setBusy(true);
    try {
      let productPhotoAssetId = selectedId;
      if (file) {
        const form = new FormData();
        form.set("kind", "product_photo");
        form.set("file", file);
        const upload = await api<{ assetId: string; assets: BusinessAsset[] }>(`/api/businesses/${businessId}/assets`, {
          method: "POST",
          body: form,
        });
        productPhotoAssetId = upload.assetId;
        setAssets(upload.assets.filter((asset) => asset.kind === "product_photo"));
        setSelectedId(upload.assetId);
        setFile(null);
      }

      const { campaign } = await api<{ campaign: Campaign }>("/api/campaigns", {
        method: "POST",
        body: JSON.stringify({ prompt, businessId, productPhotoAssetId: productPhotoAssetId || undefined }),
      });
      onStart(campaign);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  const selected = assets.find((asset) => asset.id === selectedId);
  return (
    <form onSubmit={start} className={className}>
      <textarea
        aria-label={t("create.briefLabel")}
        value={prompt}
        disabled={busy}
        onChange={(event) => setPrompt(event.target.value)}
        placeholder={t("home.placeholder")}
        rows={5}
        className="w-full resize-none bg-transparent text-lg outline-none placeholder:text-[var(--muted)]"
      />
      <fieldset disabled={busy} className="border-t border-[var(--line)] pt-4">
        <label htmlFor={photoId} className="text-sm font-medium">{t("create.productPhoto")}</label>
        <p id={`${photoId}-hint`} className="mt-1 text-sm text-[var(--muted)]">{t("create.productPhotoHint")}</p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {selected && !file ? (
            <Image src={`/api/assets/${selected.id}`} alt={selected.originalName} width={54} height={54} unoptimized className="size-[54px] rounded-md border border-[var(--line)] object-contain" />
          ) : null}
          <select
            id={photoId}
            aria-describedby={`${photoId}-hint`}
            value={file ? "upload" : selectedId}
            onChange={(event) => {
              setSelectedId(event.target.value);
              setFile(null);
            }}
            className="max-w-full rounded-lg border border-[var(--line)] bg-[var(--ink)] px-3 py-2 text-sm"
          >
            <option value="">{t("create.noProductPhoto")}</option>
            {file ? <option value="upload">{file.name}</option> : null}
            {assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.originalName}</option>)}
          </select>
          <label className="focus-within:ring-2 focus-within:ring-[var(--gold)] cursor-pointer rounded-full border border-[var(--line)] px-4 py-2 text-sm text-[var(--gold)]">
            {t("create.uploadProductPhoto")}
            <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="sr-only" onChange={(event) => {
              const next = event.target.files?.[0];
              if (next) setFile(next);
              event.target.value = "";
            }} />
          </label>
        </div>
        {assetError ? <p className="mt-2 text-sm text-[var(--muted)]">{t("create.photosUnavailable")}</p> : null}
      </fieldset>
      {error ? <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{error}</p> : null}
      <div className="mt-5 flex justify-end">
        <button type="submit" disabled={busy || prompt.trim().length < 3}
          className="rounded-full bg-[var(--gold)] px-6 py-3 text-sm font-medium text-[var(--ink)] disabled:opacity-40">
          {busy ? t("common.loading") : t("home.create")}
        </button>
      </div>
    </form>
  );
}
