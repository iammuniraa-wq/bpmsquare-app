"use client";
import { createBrowserSupabase } from "@/lib/supabase-browser";

/** Sends one file straight to the private bucket named by the server (a signed upload URL), so its size is not bound by the request limit. */
export async function uploadToStaging(bucket: string, path: string, token: string, file: File): Promise<boolean> {
  const { error } = await createBrowserSupabase().storage.from(bucket).uploadToSignedUrl(path, token, file, { contentType: "application/octet-stream" });
  return !error;
}
