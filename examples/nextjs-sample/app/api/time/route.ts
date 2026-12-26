// Existing endpoint the factory can use as a pattern.
export function GET() {
  return Response.json({ now: new Date().toISOString() });
}
