// The ONE check for a stored file path before the service role touches it (download, sign, copy, remove).
// The service role ignores storage policies, so the path is the only boundary: a database row is never trusted to
// name a file, whatever table it came from. A path is accepted only when it sits inside the caller's own workspace
// folder (and, where given, the record's folder under it).
//
// Refused characters matter because storage-js puts the path into a URL without encoding it: ".." and "%2e%2e" are
// collapsed by URL parsing (into another workspace's folder, or another bucket), "\" is read as "/", tabs and
// newlines are silently dropped (".\t." becomes ".."), and "?" or "#" cut the path short.

const UNSAFE = /[\u0000-\u001f\u007f\\%?#]/;
const MAX_PATH = 1024;

const safeSegment = (s: string) => s !== "" && s !== "." && !s.includes("..");

export function isOwnStoragePath(path: unknown, tenantId: string, ...folders: string[]): path is string {
  if (typeof path !== "string" || path.length === 0 || path.length > MAX_PATH || UNSAFE.test(path)) return false;
  const prefix = [tenantId, ...folders];
  if (prefix.some((p) => typeof p !== "string" || UNSAFE.test(p) || p.includes("/") || !safeSegment(p))) return false;
  const segments = path.split("/");
  // At least one segment (the file) after the prefix.
  if (segments.length <= prefix.length || !segments.every(safeSegment)) return false;
  return prefix.every((p, i) => segments[i] === p);
}

/** The object path inside `bucket` that a stored public URL names, decoded once. Check it with isOwnStoragePath before use. */
export function storagePathFromPublicUrl(url: unknown, bucket: string): string | null {
  if (typeof url !== "string") return null;
  const marker = `/storage/v1/object/public/${bucket}/`;
  const at = url.indexOf(marker);
  if (at < 0) return null;
  try {
    // Cut the raw string rather than parsing a URL: URL parsing would resolve ".." before it could be seen.
    return decodeURIComponent(url.slice(at + marker.length).split(/[?#]/)[0]);
  } catch {
    return null;
  }
}
