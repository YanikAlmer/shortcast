import { handleRulesPost } from "@/lib/ch-rules";
import { takeBudget } from "@/lib/daily-budget";
import { currentUser } from "@/lib/session";
import { sql } from "@/lib/sql";

// The Swiss rules question box (ARC-68): body `{ question }`, answered by the local rules service (rag/serve.py)
// at RAG_SERVICE_URL. Signed-in pharmacies only, the same check as requirePharmacy. Only the question is sent on.
// Each pharmacy may ask QUESTIONS_PER_DAY questions in 24 hours. The logic and its tests are in lib/ch-rules.ts.

export const maxDuration = 100; // the service gets 90 seconds

export async function POST(request: Request) {
  let pharmacyId: string | null = null;
  return handleRulesPost(request, {
    signedIn: async () => {
      pharmacyId = await ownPharmacy();
      return pharmacyId !== null;
    },
    takeBudget: () => takeBudget(pharmacyId!, "rules_question"),
    serviceUrl: process.env.RAG_SERVICE_URL,
  });
}

async function ownPharmacy(): Promise<string | null> {
  const user = await currentUser();
  if (!user) return null;
  const [pharmacy] = await sql<{ id: string }[]>`select id from pharmacy where owner = ${user.id}`;
  return pharmacy?.id ?? null;
}
