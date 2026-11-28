// Each caller checks database access before looking up a rendered document.
const documents = new Map<string, { bytes: Uint8Array; expires: number }>();
const pending = new Map<string, Promise<Uint8Array>>();
const budget = 32 * 1024 * 1024;
let used = 0;

export async function cachedPdf(
  key: string,
  render: () => Promise<Uint8Array>,
) {
  const hit = documents.get(key);
  if (hit && hit.expires > Date.now()) return hit.bytes;
  if (hit) {
    documents.delete(key);
    used -= hit.bytes.byteLength;
  }
  const running = pending.get(key);
  if (running) return running;
  const job = render();
  pending.set(key, job);
  try {
    const bytes = await job;
    if (bytes.byteLength <= budget) {
      for (const [oldKey, old] of documents) {
        if (used + bytes.byteLength <= budget && documents.size < 128) break;
        documents.delete(oldKey);
        used -= old.bytes.byteLength;
      }
      documents.set(key, { bytes, expires: Date.now() + 300_000 });
      used += bytes.byteLength;
    }
    return bytes;
  } finally {
    pending.delete(key);
  }
}
