import { assertOrigin, requireActor } from "@/lib/auth";
import { errorResponse } from "@/lib/http";
import { previewImport } from "@/services/workbooks";
import { MAX_UPLOAD, uploadTicket, readUpload } from "@/lib/storage";
export const runtime="nodejs";
export const maxDuration=60;
function checkArchive(buffer:Buffer) {
  if(buffer[0]!==0x50||buffer[1]!==0x4b)throw new Error("This is not a valid .xlsx workbook.");
  let expanded=0;
  for(let offset=0;offset<buffer.length-46;offset++)if(buffer.readUInt32LE(offset)===0x02014b50){expanded+=buffer.readUInt32LE(offset+24);if(expanded>80*1024*1024)throw new Error("This workbook expands beyond the safe processing limit. Split it into smaller files.");offset+=45+buffer.readUInt16LE(offset+28)+buffer.readUInt16LE(offset+30)+buffer.readUInt16LE(offset+32);}
}
export async function POST(request:Request) {
 try {
  assertOrigin(request);const actor=await requireActor(true);
  if(Number(request.headers.get("content-length")||0)>MAX_UPLOAD+1024*1024)throw new Error("Choose a workbook no larger than 10 MB.");
  let buffer:Buffer;let filename:string;
  if(request.headers.get("content-type")?.includes("application/json")) {
    const body=await request.json();
    if(body.action==="ticket")return Response.json(await uploadTicket(actor,String(body.filename),Number(body.size)));
    filename=String(body.filename||"upload.xlsx");buffer=await readUpload(actor,String(body.storagePath));
  } else {
    const data=await request.formData();const file=data.get("file");
    if(!(file instanceof File))throw new Error("Choose an Excel workbook.");
    if(file.size===0||file.size>MAX_UPLOAD)throw new Error("Choose a workbook no larger than 10 MB.");
    filename=file.name;buffer=Buffer.from(await file.arrayBuffer());
  }
  if(!filename.toLowerCase().endsWith(".xlsx"))throw new Error("Only .xlsx files are supported. Macro-enabled files are not accepted.");
  checkArchive(buffer);
  const result=await previewImport(buffer,filename,actor);
  return Response.json({ok:true,result});
 }catch(error){return errorResponse(error);}
}
