import { cronSecretOk } from "@/lib/cronSecret";
import { handle } from "@/migration/api/router";

// A static route beside the catch-all so the scheduled-job guards can see it; the secret is checked here and again in the router.
export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(request: Request): Promise<Response> {
  if (!cronSecretOk(request.headers.get("authorization"), process.env.CRON_SECRET)) return new Response("Unauthorized", { status: 401 });
  return handle(request, ["cron"]);
}
