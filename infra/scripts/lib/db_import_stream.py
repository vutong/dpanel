#!/usr/bin/env python3
"""Stream an uploaded SQL dump to stdout, gunzipping when needed, and record progress.

Usage: db_import_stream.py <file> <progress_file>

Progress = bytes of <file> read so far (compressed bytes for .gz), rewritten about once a
second so the panel can show a progress bar. Used by db-import.sh:
  db_import_stream.py file progress | docker compose exec -T mariadb mariadb ... <db>
"""
import os
import sys
import time
import zlib

CHUNK = 1024 * 1024


def write_progress(path: str, n: int) -> None:
    tmp = f"{path}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(str(n))
    os.replace(tmp, path)


def main() -> int:
    if len(sys.argv) != 3:
        print("usage: db_import_stream.py <file> <progress_file>", file=sys.stderr)
        return 2
    src, progress = sys.argv[1], sys.argv[2]
    out = sys.stdout.buffer
    read = 0
    last = 0.0

    with open(src, "rb") as f:
        head = f.read(2)
        f.seek(0)
        gz = head == b"\x1f\x8b"
        # wbits 16+MAX_WBITS: gzip header; loop handles concatenated gzip members.
        dec = zlib.decompressobj(16 + zlib.MAX_WBITS) if gz else None
        try:
            while True:
                buf = f.read(CHUNK)
                if not buf:
                    break
                read += len(buf)
                if dec is not None:
                    data = dec.decompress(buf)
                    while dec.unused_data:
                        rest = dec.unused_data
                        out.write(data)
                        dec = zlib.decompressobj(16 + zlib.MAX_WBITS)
                        data = dec.decompress(rest)
                    out.write(data)
                else:
                    out.write(buf)
                now = time.monotonic()
                if now - last >= 1.0:
                    write_progress(progress, read)
                    last = now
            if dec is not None:
                out.write(dec.flush())
            out.flush()
        except BrokenPipeError:
            write_progress(progress, read)
            print("[dpanel] mariadb client stopped reading (see error above)", file=sys.stderr)
            return 1
        except zlib.error as e:
            write_progress(progress, read)
            print(f"[dpanel] ERROR: invalid gzip data: {e}", file=sys.stderr)
            return 1

    write_progress(progress, read)
    return 0


if __name__ == "__main__":
    sys.exit(main())
