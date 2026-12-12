import { authorize, failure, requestJson } from "@/lib/v2/http";
import { accountEmailStatus, requestAccountEmail, verifyAccountEmail } from "@/lib/v2-auth/otp";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const json = (body: unknown) => Response.json(body, { headers: { "Cache-Control": "no-store" } });
export async function GET(request: Request) {
  const auth = await authorize(request);
  if (auth.response) return auth.response;
  try { return json(accountEmailStatus(auth.session!.userId)); }
  catch (error) { return failure(error); }
}
export async function POST(request: Request) {
  const auth = await authorize(request, true);
  if (auth.response) return auth.response;
  try {
    const body = await requestJson(request, 2000);
    if (Object.keys(body).some(key => !["action", "email", "code"].includes(key))) throw new Error("Unsupported account email fields.");
    if (body.action === "request") return json(await requestAccountEmail(auth.session!.userId, body.email));
    if (body.action === "verify") return json(verifyAccountEmail(auth.session!.userId, body.email, body.code));
    throw new Error("Choose request or verify for the email action.");
  } catch (error) { return failure(error); }
}
