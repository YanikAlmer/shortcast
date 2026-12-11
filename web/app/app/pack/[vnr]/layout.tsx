import { orNotFound, packExists } from "@/lib/not-found-gate";

// The pack's existence is checked here, above loading.tsx, so an unknown VNR answers HTTP 404 (lib/not-found-gate.ts).
export default async function PackLayout({ children, params }: LayoutProps<"/app/pack/[vnr]">) {
  orNotFound(await packExists((await params).vnr));
  return children;
}
