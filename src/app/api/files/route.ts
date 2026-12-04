import { requireActor } from "@/lib/auth";
import { errorResponse,xlsxResponse } from "@/lib/http";
import { makeTemplate,importErrors,ledgerWorkbook,downloadBatch } from "@/services/workbooks";
import { loadState } from "@/services/ledger";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=60;
export async function GET(request:Request) {
 try {
  const q=new URL(request.url).searchParams;const type=q.get("type");
  await requireActor(type!=="ledger");
  if(type==="template")return xlsxResponse(await makeTemplate(),"RAAM_Ledger_Template_v1.xlsx");
  if(type==="errors")return xlsxResponse(await importErrors(Number(q.get("id"))),`Import-${q.get("id")}-errors.xlsx`);
  if(type==="batch")return xlsxResponse(await downloadBatch(Number(q.get("id"))),`CA-batch-${q.get("id")}.xlsx`);
  if(type!=="ledger")throw new Error("Choose a valid download.");
  const state=await loadState();const rows=state.txns.filter(t=>
    (q.get("includeVoid")==="true"||t.status==="ACTIVE")&&
    (!q.get("site")||t.siteId===Number(q.get("site")))&&(!q.get("party")||t.partyId===Number(q.get("party")))&&
    (!q.get("account")||t.accountId===Number(q.get("account"))||t.toAccountId===Number(q.get("account")))&&
    (!q.get("costHead")||t.costHeadId===Number(q.get("costHead")))&&(!q.get("books")||t.booksStatus===q.get("books"))&&
    (!q.get("kind")||t.kind===q.get("kind"))&&(!q.get("obligation")||t.obligationId===Number(q.get("obligation")))&&
    (!q.get("receiptType")||t.receiptType===q.get("receiptType"))&&(!q.get("from")||t.txnDate>=q.get("from")!)&&(!q.get("to")||t.txnDate<=q.get("to")!)&&
    (!q.get("direction")||(q.get("direction")==="in"?t.toAccountId===Number(q.get("account")):t.accountId===Number(q.get("account"))))&&
    (!q.get("measure")||(t.booksStatus!=="NOT_CLASSIFIED"&&t.siteId!==null&&(q.get("measure")==="paid"?(t.kind==="PAYMENT"&&t.costNature==="SITE_COST")||(t.kind==="RECEIPT"&&t.receiptType==="VENDOR_REFUND"):t.kind==="RECEIPT"&&t.receiptType!=="VENDOR_REFUND")))&&
    (!q.get("search")||`${t.description} ${t.voucherNo} ${t.instrumentRef} ${t.id} ${state.parties.find(p=>p.id===t.partyId)?.name}`.toLowerCase().includes(q.get("search")!.toLowerCase()))
  );
  return xlsxResponse(await ledgerWorkbook(rows,state),"RAAM_Filtered_Ledger.xlsx");
 }catch(error){return errorResponse(error);}
}
