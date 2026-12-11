"use client";
import { ErrorView, useErrorLang } from "@/components/error-view";

// Any page under /app that throws while rendering, for example a database timeout on the pack page. The app shell
// around it stays; a failure in the shell itself reaches app/global-error.tsx.
export default function AppError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="py-6">
      <ErrorView lang={useErrorLang()} retry={retry} />
    </div>
  );
}
