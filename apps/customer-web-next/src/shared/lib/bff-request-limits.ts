import { NextRequest, NextResponse } from "next/server";
import { DocumentTransportError, readDocumentBytes } from "./document-transport";
import { isSameOrigin, socketPeerKey } from "./request-security";

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store, max-age=0", Pragma: "no-cache" };
const JSON_BYTES = 64 * 1024;
const MULTIPART_BYTES = 10 * 1024 * 1024;
// Readers are counted before the session is checked, so the slots must not be something one caller can
// hold: the totals only bound memory (128 × 64 KiB, 6 × 12 MiB), and each TCP peer gets a few of them.
const JSON_READERS = { total: 128, perPeer: 8 };
const UPLOAD_READERS = { total: 6, perPeer: 2 };
let jsonReads = 0;
let uploadReads = 0;
const peerReads = new Map<string, number>();

function peerKey(request: NextRequest, multipart: boolean): string | null {
  const peer = socketPeerKey(request);
  return peer === null ? null : `${multipart ? "upload" : "json"}:${peer}`;
}

function rejected(status: number, code: string): NextResponse {
  return NextResponse.json({ code }, { status, headers: PRIVATE_HEADERS });
}

/** Read the actual stream once, before framework JSON/multipart buffering. */
export async function boundBffRequest(request: NextRequest, options: { maxBytes?: number; timeoutMs?: number } = {}): Promise<NextRequest | NextResponse> {
  if (!isSameOrigin(request)) return rejected(403, "ORIGIN_REJECTED");
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  const multipart = contentType.startsWith("multipart/form-data;");
  const pathname = new URL(request.url).pathname;
  if (multipart && !/^\/api\/(?:chef\/(?:application\/proof-files|menu\/[0-9a-f-]{36}\/images|subscription-plans\/[0-9a-f-]{36}\/image|kitchen\/photos)|ocr\/read|fssai\/chefs\/[0-9a-f-]{36}\/certificate)$/.test(pathname)) {
    return rejected(415, "JSON_REQUIRED");
  }
  const json = /^application\/json(?:\s*;|$)/.test(contentType);
  // A bodyless DELETE/PUT carries no content type but can still arrive with an empty stream; judge it after reading.
  if (request.body && !multipart && !json && contentType) {
    return rejected(415, "JSON_REQUIRED");
  }
  const encoding = request.headers.get("content-encoding")?.trim().toLowerCase();
  if (encoding && encoding !== "identity") return rejected(415, "CONTENT_ENCODING_NOT_SUPPORTED");
  // The KYC service accepts a 10 MiB file within a 12 MiB multipart request.
  // Keep the existing menu-image request ceiling unchanged.
  const multipartLimit = pathname === "/api/chef/application/proof-files" ? 12 * 1024 * 1024 : MULTIPART_BYTES;
  const limit = Math.min(multipart ? multipartLimit : JSON_BYTES, options.maxBytes ?? Number.MAX_SAFE_INTEGER);
  const timeoutMs = Math.min(multipart ? 15_000 : 5_000, options.timeoutMs ?? Number.MAX_SAFE_INTEGER);
  if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
    throw new Error("INVALID_REQUEST_LIMIT_CONFIGURATION");
  }
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > limit)) {
    return rejected(413, "REQUEST_BODY_TOO_LARGE");
  }
  const readers = multipart ? UPLOAD_READERS : JSON_READERS;
  const peer = peerKey(request, multipart);
  if ((multipart ? uploadReads : jsonReads) >= readers.total || (peer !== null && (peerReads.get(peer) ?? 0) >= readers.perPeer)) {
    return rejected(429, "REQUEST_READER_BUSY");
  }
  if (multipart) uploadReads += 1; else jsonReads += 1;
  if (peer !== null) peerReads.set(peer, (peerReads.get(peer) ?? 0) + 1);
  try {
    const bytes = await readDocumentBytes(request.body, limit, timeoutMs);
    if (!multipart && !json && bytes.byteLength > 0) return rejected(415, "JSON_REQUIRED");
    const headers = new Headers(request.headers);
    headers.delete("transfer-encoding");
    headers.set("content-length", String(bytes.byteLength));
    // Server adapters can supply a Request from a different runtime constructor.
    // Passing that object to NextRequest can drop its method and default to GET.
    return new NextRequest(request.url, {
      method: request.method,
      headers,
      body: bytes.buffer as ArrayBuffer,
      signal: request.signal,
    });
  } catch (error) {
    if (error instanceof DocumentTransportError) {
      return rejected(error.status === 413 ? 413 : 408,
        error.status === 413 ? "REQUEST_BODY_TOO_LARGE" : "REQUEST_BODY_TIMEOUT");
    }
    return rejected(400, "INVALID_REQUEST_BODY");
  } finally {
    if (multipart) uploadReads -= 1; else jsonReads -= 1;
    if (peer !== null) {
      const remaining = (peerReads.get(peer) ?? 1) - 1;
      if (remaining > 0) peerReads.set(peer, remaining); else peerReads.delete(peer);
    }
  }
}
