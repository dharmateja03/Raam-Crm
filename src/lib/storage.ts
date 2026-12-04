import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import type { Actor } from "@/db/schema";
export const MAX_UPLOAD = 10 * 1024 * 1024;
export function storageConfigured() { return !!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY); }
function storage() {
  if (!storageConfigured()) throw new Error("Private file storage has not been configured.");
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false }, global:{fetch:(input,init)=>fetch(input,{...init,signal:AbortSignal.timeout(15_000)})} }).storage.from(process.env.SUPABASE_STORAGE_BUCKET || "ledger-files");
}
export async function uploadTicket(actor:Actor, filename:string,size:number) {
  if (!filename.toLowerCase().endsWith(".xlsx") || size<=0 || size>MAX_UPLOAD) throw new Error("Choose an .xlsx workbook no larger than 10 MB.");
  const path=`imports/${actor.id}/${randomUUID()}.xlsx`;
  const {data,error}=await storage().createSignedUploadUrl(path);
  if(error)throw new Error("Unable to prepare the private upload. Check the storage bucket configuration.");
  return {path,signedUrl:data.signedUrl};
}
export async function readUpload(actor:Actor,path:string) {
  if (!path.startsWith(`imports/${actor.id}/`) || !/^imports\/\d+\/[a-z0-9-]+\.xlsx$/.test(path)) throw new Error("403: This upload does not belong to your account.");
  const {data,error}=await storage().download(path);
  if(error||!data)throw new Error("The uploaded workbook could not be retrieved. Upload it again.");
  if(data.size>MAX_UPLOAD)throw new Error("The workbook exceeds 10 MB.");
  return Buffer.from(await data.arrayBuffer());
}
export async function storeExport(batchNo:string,buffer:Buffer) {
  const path=`exports/${batchNo}.xlsx`;
  const {error}=await storage().upload(path,buffer,{contentType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",upsert:false});
  if(error)throw new Error("The private export copy could not be stored.");
  return path;
}
