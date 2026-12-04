import { requireActor } from "@/lib/auth";
import { errorResponse } from "@/lib/http";
import { loadState, getQuality } from "@/services/ledger";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const actor = await requireActor();
    const state = await loadState();
    if (actor.role !== "accountant") { state.imports = []; state.batches = []; }
    return Response.json({...state,quality:getQuality(state)}, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return errorResponse(error); }
}
