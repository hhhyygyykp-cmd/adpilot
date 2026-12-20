"use client";

import { localize } from "@/lib/i18n";
import { PageState } from "@/components/page-state";
import { useSession } from "@/components/providers";
import { Mark } from "@/components/shell";

export default function MissingPage() {
  const { t, language } = useSession();
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-4 text-center">
      <Mark />
      <h1 className="serif mt-8 text-4xl">{localize(language, "Page unavailable", "الصفحة غير متاحة")}</h1>
      <PageState empty={localize(language, "Check the link or return to the home page.", "تأكّد من الرابط أو ارجع للرئيسية.")}
        action={{ href: "/", label: t("nav.home") }} />
    </main>
  );
}
