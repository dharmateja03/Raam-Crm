import { ZodError } from "zod";
export function errorResponse(error: unknown) {
  if(error instanceof ZodError)return Response.json({error:error.issues.map(issue=>issue.message).join(" ")},{status:400});
  const message = error instanceof Error ? error.message : "Unexpected error";
  const status = message.startsWith("401:") ? 401 : message.startsWith("403:") ? 403 : 400;
  const unsafe = /connect|ECONN|password authentication|relation .*does not exist|Failed query|DATABASE_URL|SESSION_SECRET/i.test(message);
  if (unsafe) console.error("Ledger request failed:", error);
  return Response.json({ error: unsafe ? "The database or application configuration is unavailable. Check setup and try again." : message.replace(/^\d{3}:\s*/, "") }, { status: unsafe ? 503 : status });
}
export function xlsxResponse(bytes: Buffer, filename: string) {
  return new Response(new Uint8Array(bytes), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "private, no-store" } });
}
