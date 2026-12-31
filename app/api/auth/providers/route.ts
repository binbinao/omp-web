export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({
    providers: [],
    oauthProviders: [],
    apiKeyProviders: [],
    providerNames: {},
    runtime: "omp",
  });
}
