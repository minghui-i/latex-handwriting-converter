import { compilerHealthy } from "@/lib/server/compiler-client";
import { activeProvider, mockAllowed } from "@/lib/server/recognize-ai";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/health          -> readiness: compiler reachable and recognition configured
 * GET /api/health?live=1   -> liveness only (used by the container healthcheck)
 *
 * Never calls the AI provider, so monitoring costs nothing.
 */
export async function GET(request: Request) {
  if (new URL(request.url).searchParams.has("live")) {
    return Response.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
  }

  const provider = activeProvider();
  const recognition = provider !== "mock" || mockAllowed() ? "ok" : "not_configured";
  const compiler = (await compilerHealthy()) ? "ok" : "down";
  const healthy = recognition === "ok" && compiler === "ok";

  return Response.json(
    {
      status: healthy ? "ok" : "degraded",
      checks: { compiler, recognition, provider },
      version: process.env.APP_VERSION ?? "dev",
    },
    { status: healthy ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
