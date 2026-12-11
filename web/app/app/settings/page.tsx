import { redirect } from "next/navigation";

// How patients are contacted now lives on the Patients page; old links (and their saved/ran states) land there.
export default async function Settings({ searchParams }: PageProps<"/app/settings">) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) if (typeof v === "string") q.set(k, v);
  redirect(`/app/patients${q.size ? `?${q}` : ""}`);
}
