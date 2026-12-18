// Safari probes MP4 files with bytes=0-1 before fetching the remaining ranges.
// Only call this after authorizing access to the entire object.
export function videoResponse(request: Request, bytes: Uint8Array, disposition: string) {
  const length = bytes.byteLength;
  const headers = new Headers({
    "Accept-Ranges": "bytes",
    "Content-Type": "video/mp4",
    "Content-Disposition": disposition,
    "Cache-Control": "private, no-store, no-transform",
    "X-Content-Type-Options": "nosniff",
  });
  const head = request.method === "HEAD";
  // No validator is emitted for private media. An If-Range request must get
  // a fresh representation. Ignore unsupported units and multipart ranges.
  const range = !head && !request.headers.has("if-range")
    ? request.headers.get("range")?.trim().match(/^bytes=(\d*)-(\d*)$/i)
    : null;
  let start = 0, end = length - 1;
  if (range) {
    if (range[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(end, Number(range[2]));
    } else {
      start = Math.max(0, length - Number(range[2]));
    }
    if (start > end || start >= length) {
      headers.set("Content-Range", `bytes */${length}`);
      headers.set("Content-Length", "0");
      return new Response(null, { status: 416, headers });
    }
    headers.set("Content-Range", `bytes ${start}-${end}/${length}`);
  }
  headers.set("Content-Length", String(end - start + 1));
  return new Response(head ? null : new Uint8Array(bytes.subarray(start, end + 1)), {
    status: range ? 206 : 200, headers,
  });
}
