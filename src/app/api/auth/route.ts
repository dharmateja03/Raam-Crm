import { login, logout, assertOrigin } from "@/lib/auth";
import { errorResponse } from "@/lib/http";
import { z } from "zod";
const credentials=z.object({username:z.string().trim().email().max(200),password:z.string().min(1).max(200)});
export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const body = await request.json();
    if (body.action === "logout") { await logout(); return Response.json({ ok: true }); }
    const input=credentials.parse(body);
    const actor = await login(input.username, input.password);
    return Response.json({ actor });
  } catch (error) { return errorResponse(error); }
}
