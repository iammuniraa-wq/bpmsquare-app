import { handle } from "@/migration/api/router";

export const runtime = "nodejs";
export const maxDuration = 300;

type Ctx = { params: Promise<{ path: string[] }> };
const run = async (request: Request, ctx: Ctx): Promise<Response> => handle(request, (await ctx.params).path);

export const GET = run;
export const POST = run;
export const PUT = run;
export const PATCH = run;
export const DELETE = run;
