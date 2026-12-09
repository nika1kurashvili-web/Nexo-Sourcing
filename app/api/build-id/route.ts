// Which deployment is serving right now. Open pages compare it with the one that rendered them and offer a reload when it changed.
export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({ id: process.env.VERCEL_DEPLOYMENT_ID ?? "dev" }, { headers: { "Cache-Control": "no-store, max-age=0" } });
}
