import { authorizeAdmin } from "@/lib/v2-admin/dashboard";
import { isAccountPaused } from "@/lib/v2-admin/controls";
import { localTestAccessEnabled, needsSetup, requireV2Session } from "@/lib/v2-auth/session";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const user = await requireV2Session(request);
  const admin = user ? await authorizeAdmin(request) : null;
  return Response.json({ user, paused: user ? isAccountPaused(user.userId) : false, canManageStudio: !!admin && !("response" in admin), setupRequired: process.env.VIBEKIDDING_PUBLIC_MODE !== "1" && needsSetup(), inviteOnly: process.env.VIBEKIDDING_PUBLIC_MODE === "1", localTestAccess: localTestAccessEnabled(request) }, { headers: { "Cache-Control": "no-store" } });
}
