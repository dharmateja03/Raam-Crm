import { requireActor, assertOrigin } from "@/lib/auth";
import { errorResponse } from "@/lib/http";
import { saveTransaction, voidTransaction, saveObligation, voidObligation, saveMaster, mergeParties, linkPayments } from "@/services/ledger";
import { approveImport, undoImport, discardImport, decideImportParty, createBatch, confirmBatch, voidBatch } from "@/services/workbooks";
import { storageConfigured,storeExport } from "@/lib/storage";
import { getDb } from "@/db";
import { caBatches } from "@/db/schema";
import { eq } from "drizzle-orm";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const actor = await requireActor(true);
    const body = await request.json();
    let result: unknown;
    const id = Number(body.id);
    switch (body.action) {
      case "saveTxn": result = await saveTransaction(body.input, actor, body.id ? id : undefined); break;
      case "voidTxn": result = await voidTransaction(id, body.reason, actor); break;
      case "saveObligation": result = await saveObligation(body.input, actor, body.id ? id : undefined); break;
      case "voidObligation": result = await voidObligation(id, body.reason, actor); break;
      case "saveMaster": result = await saveMaster(body.entity, body.input, actor, body.id ? id : undefined); break;
      case "merge": result = await mergeParties(Number(body.sourceId), Number(body.targetId), actor); break;
      case "link": result = await linkPayments(Number(body.obligationId), body.txnIds, actor); break;
      case "approveImport": result = await approveImport(id, actor); break;
      case "undoImport": result = await undoImport(id, body.reason, actor); break;
      case "discardImport": result = await discardImport(id, actor); break;
      case "decideParty": result = await decideImportParty(id, Number(body.rowIndex), body.decision, actor); break;
      case "createBatch": {
        const batch=await createBatch(body.input, actor);
        if(storageConfigured()&&batch.fileBase64) {
          try {
            const storagePath=await storeExport(batch.batchNo,Buffer.from(batch.fileBase64,"base64"));
            await getDb().update(caBatches).set({storagePath}).where(eq(caBatches.id,batch.id));
            batch.storagePath=storagePath;
          } catch { console.error("Private export copy unavailable; authoritative frozen bytes remain safely stored in PostgreSQL."); }
        }
        result=batch;
        break;
      }
      case "confirmBatch": result = await confirmBatch(id, actor); break;
      case "voidBatch": result = await voidBatch(id, body.reason, actor); break;
      default: throw new Error("Unknown action.");
    }
    if (result && typeof result === "object" && "fileBase64" in result) { const safe = { ...result }; delete safe.fileBase64; result = safe; }
    return Response.json({ ok: true, result });
  } catch (error) { return errorResponse(error); }
}
