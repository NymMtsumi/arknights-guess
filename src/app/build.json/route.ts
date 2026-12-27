export const dynamic = 'force-static';

export function GET() {
  return Response.json({
    commit: process.env.NEXT_PUBLIC_RELEASE,
    dataVersion: process.env.NEXT_PUBLIC_DATA_VERSION,
  });
}
