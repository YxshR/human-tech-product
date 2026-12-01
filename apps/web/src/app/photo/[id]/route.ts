import { NextRequest, NextResponse } from 'next/server';
import { env } from '@/lib/env';
import { getAccessToken, getTenantId } from '@/lib/session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FILE_PATH = /^\/files\/[0-9a-f-]{36}\/download\?exp=\d{1,12}&sig=[A-Za-z0-9_-]{20,128}$/i;

/**
 * An employee's profile photo, shown inline. The API decides whether the viewer may see that person's documents
 * (and logs the access); this only ever serves the newest JPEG or PNG uploaded as a photo.
 */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const token = await getAccessToken();
  if (!token || !UUID.test(id)) return new NextResponse(null, { status: 404 });
  const api = env('API_URL').replace(/\/$/, '');
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  const tenant = await getTenantId();
  if (tenant) headers['X-Tenant-Id'] = tenant;
  const list = await fetch(`${api}/employees/${id}/documents`, { headers, cache: 'no-store' });
  if (!list.ok) return new NextResponse(null, { status: 404 });
  const docs = ((await list.json()) as { data?: Array<{ id: string; documentType: string; contentType: string; status: string }> }).data ?? [];
  const photo = docs.find((d) => d.documentType === 'photo' && d.status === 'clean' && (d.contentType === 'image/jpeg' || d.contentType === 'image/png'));
  if (!photo) return new NextResponse(null, { status: 404 });
  const link = await fetch(`${api}/documents/${photo.id}/download-link`, { headers, cache: 'no-store' });
  const url = link.ok ? ((await link.json()) as { data?: { url?: string } }).data?.url ?? '' : '';
  if (!FILE_PATH.test(url)) return new NextResponse(null, { status: 404 });
  const f = await fetch(`${api}${url}`, { headers, cache: 'no-store' });
  if (!f.ok || !f.body) return new NextResponse(null, { status: 404 });
  return new NextResponse(f.body, { status: 200, headers: { 'Content-Type': photo.contentType, 'Content-Disposition': 'inline', 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff' } });
}
