"use client";

import { PageState } from "@/components/page-state";
import { Mark } from "@/components/shell";

export default function PageError({ retry }: { retry: () => void }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-4">
      <Mark />
      <PageState error retry={retry} />
    </main>
  );
}
