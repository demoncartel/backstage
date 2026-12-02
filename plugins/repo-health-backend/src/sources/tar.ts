import { createGunzip } from 'zlib';
import { Readable } from 'stream';

export type ExtractOptions = {
  /** Keep this entry? Called with the path as stored and its size in bytes. */
  select(path: string, size: number): boolean;
  /** Stop with an error once more than this many compressed bytes arrive. */
  maxCompressedBytes: number;
  /** Stop (without error, `truncated: true`) after this many kept files. */
  maxFiles: number;
};

export type ExtractResult = { files: Map<string, string>; truncated: boolean };

export class ArchiveTooLargeError extends Error {}

function cstring(buf: Buffer, start: number, length: number): string {
  const end = buf.indexOf(0, start);
  return buf
    .subarray(start, end >= 0 && end < start + length ? end : start + length)
    .toString('utf8');
}

function parseSize(header: Buffer): number {
  // Base-256 for very large entries, otherwise NUL/space-terminated octal.
  if (header[124] & 0x80) {
    let size = 0;
    for (let i = 125; i < 136; i++) size = size * 256 + header[i];
    return size;
  }
  return parseInt(cstring(header, 124, 12).trim() || '0', 8);
}

/** `path` from a PAX extended header body (`<len> path=<value>\n` records). */
function paxPath(body: Buffer): string | undefined {
  let pos = 0;
  while (pos < body.length) {
    const space = body.indexOf(0x20, pos);
    if (space < 0) break;
    const len = parseInt(body.subarray(pos, space).toString('utf8'), 10);
    if (!len) break;
    const record = body.subarray(space + 1, pos + len - 1).toString('utf8');
    if (record.startsWith('path=')) return record.slice(5);
    pos += len;
  }
  return undefined;
}

/**
 * Streams a .tar.gz and keeps the text of the selected regular files only, so
 * memory stays proportional to what is kept, not to the archive.
 */
export async function extractTarGz(
  input: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  options: ExtractOptions,
): Promise<ExtractResult> {
  let compressed = 0;
  async function* counted() {
    for await (const chunk of input) {
      compressed += chunk.length;
      if (compressed > options.maxCompressedBytes) {
        throw new ArchiveTooLargeError(
          `Repository archive is over ${Math.round(
            options.maxCompressedBytes / 1024 / 1024,
          )} MB`,
        );
      }
      yield chunk;
    }
  }
  const source = Readable.from(counted());
  const gunzip = createGunzip();
  source.on('error', e => gunzip.destroy(e));
  source.pipe(gunzip);

  const files = new Map<string, string>();
  let pending: Buffer = Buffer.alloc(0);
  let skip = 0;
  let body:
    | {
        kind: 'file' | 'pax' | 'longname';
        path: string;
        size: number;
        parts: Buffer[];
        got: number;
        pad: number;
      }
    | undefined;
  let nextPath: string | undefined;

  try {
    for await (const chunk of gunzip as AsyncIterable<Buffer>) {
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      for (;;) {
        if (skip > 0) {
          const n = Math.min(skip, pending.length);
          pending = pending.subarray(n);
          skip -= n;
          if (skip > 0) break;
          continue;
        }
        if (body) {
          const n = Math.min(body.size - body.got, pending.length);
          body.parts.push(pending.subarray(0, n));
          body.got += n;
          pending = pending.subarray(n);
          if (body.got < body.size) break;
          const data = Buffer.concat(body.parts);
          if (body.kind === 'file') {
            let text = data.toString('utf8');
            if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
            files.set(body.path, text);
          } else if (body.kind === 'pax') {
            nextPath = paxPath(data) ?? nextPath;
          } else {
            nextPath = cstring(data, 0, data.length);
          }
          skip = body.pad;
          body = undefined;
          if (files.size >= options.maxFiles) {
            return { files, truncated: true };
          }
          continue;
        }
        if (pending.length < 512) break;
        const header = pending.subarray(0, 512);
        pending = pending.subarray(512);
        if (header.every(b => b === 0)) continue;
        const size = parseSize(header);
        const padded = Math.ceil(size / 512) * 512;
        const type = String.fromCharCode(header[156] || 0x30);
        if (type === 'x' || type === 'L') {
          body = {
            kind: type === 'x' ? 'pax' : 'longname',
            path: '',
            size,
            parts: [],
            got: 0,
            pad: padded - size,
          };
          continue;
        }
        let path = cstring(header, 0, 100);
        if (cstring(header, 257, 6).startsWith('ustar')) {
          const prefix = cstring(header, 345, 155);
          if (prefix) path = `${prefix}/${path}`;
        }
        path = nextPath ?? path;
        nextPath = undefined;
        if (
          (type === '0' || type === '7') &&
          size > 0 &&
          options.select(path, size)
        ) {
          body = {
            kind: 'file',
            path,
            size,
            parts: [],
            got: 0,
            pad: padded - size,
          };
        } else {
          skip = padded;
        }
      }
    }
  } finally {
    source.destroy();
    gunzip.destroy();
  }
  return { files, truncated: false };
}
