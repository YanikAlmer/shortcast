// Shown at once while a workspace page's data loads on the server (each page's loading.tsx), so a tap never feels frozen.
// Today (/app) has none on purpose: it is where the app opens, and it should arrive whole.
export function PageSkeleton() {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">Loading</span>
      <div className="skeleton h-10 w-64 max-w-full" />
      <div className="skeleton mt-3 h-4 w-96 max-w-full" />
      <div className="panel mt-6 h-14" />
      <div className="panel mt-4 h-80" />
    </div>
  );
}
