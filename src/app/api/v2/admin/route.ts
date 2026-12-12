import { accountExists, adminDashboard, authorizeAdmin } from "@/lib/v2-admin/dashboard";
import { setAccountPaused } from "@/lib/v2-admin/controls";
import { requestJson } from "@/lib/v2/http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
export async function GET(request: Request) {
  const auth = await authorizeAdmin(request);
  if ("response" in auth) return auth.response;
  try { return Response.json(await adminDashboard(auth.session, auth.access), { headers }); }
  catch { return Response.json({ error: "The control panel could not load. Check the studio server and try again." }, { status: 500, headers }); }
}
export async function POST(request: Request) {
  const auth = await authorizeAdmin(request, true);
  if ("response" in auth) return auth.response;
  try {
    const body = await requestJson(request, 1024);
    if (Object.keys(body).some(key => key !== "userId" && key !== "paused") || typeof body.userId !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(body.userId) || typeof body.paused !== "boolean") {
      return Response.json({ error: "Choose an account and a valid pause state." }, { status: 400, headers });
    }
    if (!accountExists(body.userId)) return Response.json({ error: "Account not found." }, { status: 404, headers });
    setAccountPaused(body.userId, body.paused, auth.session.userId);
    return Response.json({ userId: body.userId, paused: body.paused }, { headers });
  } catch { return Response.json({ error: "The account could not be updated. Refresh and try again." }, { status: 400, headers }); }
}
