import { getDb } from '@/server/db';
import { loadSharedTranscript } from '@/server/sharing';

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const cursor = new URL(request.url).searchParams.get('cursor');
  const transcript = await loadSharedTranscript(getDb(), token, cursor);
  const headers = { 'Cache-Control': 'private, no-store' };
  return transcript
    ? Response.json(transcript, { headers })
    : new Response(null, { status: 404, headers });
}
