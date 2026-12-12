import { createHash } from 'node:crypto';

/** Configuration and capabilities can change without a new snapshot. */
export function publishedViewEtag(data: {
  view: unknown;
  snapshot: { id: string; versionNo: number };
  capabilities?: unknown;
}) {
  return `W/"${createHash('sha256')
    .update(
      JSON.stringify({
        view: data.view,
        snapshot: data.snapshot.id,
        version: data.snapshot.versionNo,
        capabilities: data.capabilities,
      }),
    )
    .digest('hex')}"`;
}

export function matchesEtag(header: string | undefined, etag: string): boolean {
  if (header?.trim() === '*') return true;
  return Boolean(
    header
      ?.split(',')
      .some(
        (value) =>
          value.trim().replace(/^W\//, '') === etag.replace(/^W\//, ''),
      ),
  );
}
