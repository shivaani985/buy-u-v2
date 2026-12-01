import sharp from "sharp";
import { resolveLandingThumbnail } from "@/lib/landing-preview";
import { getPublicSupabaseEnv } from "@/lib/supabase/env";

const missing = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const env = getPublicSupabaseEnv();
  if (!env || !/^[0-9a-f]{64}$/.test(token)) return missing();
  try {
    const path = await resolveLandingThumbnail(token);
    if (!path) return missing();
    const upstream = await fetch(new URL("/storage/v1/object/public/listings/" + path, env.url), {
      cache: "no-store", redirect: "error",
    });
    const type = upstream.headers.get("content-type");
    if (!upstream.ok || !type || !["image/webp", "image/jpeg", "image/png"].includes(type)) return missing();
    const maxBytes = 5 * 1024 * 1024;
    if (Number(upstream.headers.get("content-length")) > maxBytes) return missing();
    const source = await upstream.arrayBuffer();
    if (source.byteLength > maxBytes) return missing();
    const thumbnail = await sharp(Buffer.from(source), { limitInputPixels: 24_000_000 })
      .rotate().resize({ width: 540, height: 360, fit: "inside", withoutEnlargement: true }).webp({ quality: 84 }).toBuffer();
    return new Response(new Uint8Array(thumbnail), {
      headers: { "Content-Type": "image/webp", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch {
    return missing();
  }
}
