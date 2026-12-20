import { localize } from "@/lib/i18n";
import Link from "next/link";
import { useSession } from "@/components/providers";

export function StudioLinks({ assistantId, video = "/create?studio=video" }: {
  assistantId?: string;
  video?: string;
}) {
  const { language } = useSession();
  const items = [
    ...(assistantId ? [{
      href: `/business/${assistantId}`,
      label: localize(language, "Assistant", "المساعد"),
      path: "M9 19H6l-4 3V8a5 5 0 0 1 5-5h10a5 5 0 0 1 5 5v6a5 5 0 0 1-5 5H9ZM7 9h10M7 13h6",
    }] : []),
    {
      href: video,
      label: localize(language, "Create video", "إنشاء فيديو"),
      path: "M5 5h9a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3Zm12 5 5-3v10l-5-3M7 12h5m-2.5-2.5v5",
    },
    {
      href: "/create?studio=video&view=library",
      label: localize(language, "My videos", "فيديوهاتي"),
      path: "M6 3h12M5 7h14a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3v-8a3 3 0 0 1 3-3Zm5 4 5 3-5 3Z",
    },
    {
      href: "/monthly-plan",
      label: localize(language, "Monthly plan", "خطة الشهر"),
      path: "M4 5h16v16H4zM4 10h16M8 3v4m8-4v4M8 15h2m4 0h2",
    },
  ];
  return (
    <nav aria-label={localize(language, "Ad tools", "أدوات الإعلان")} className="studio-links">
      {items.map(({ href, path, label }) => (
        <Link key={href} href={href}>
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
            <path d={path} />
          </svg>
          {label}
        </Link>
      ))}
    </nav>
  );
}
