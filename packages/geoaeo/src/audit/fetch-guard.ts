import http from "node:http";
import https from "node:https";
import * as dns from "node:dns/promises";
import { PassThrough, pipeline, Readable } from "node:stream";
import zlib from "node:zlib";
import { VERSION } from "../constants.js";

export const DEFAULT_USER_AGENT = `Mozilla/5.0 (compatible; geoaeo/${VERSION}; +https://usegeoaeo.com)`;
export const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
export const HTML_ACCEPT = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

export interface OpenAuditOptions {
  method?: "GET" | "HEAD";
  headers?: Record<string, string>;
}

function buildRequestHeaders(extra?: Record<string, string>): Record<string, string> {
  const merged: Record<string, string> = {
    "user-agent": DEFAULT_USER_AGENT,
    accept: "*/*",
  };
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      merged[key.toLowerCase()] = value;
    }
  }
  return merged;
}

import { BlockList, isIP } from "node:net";
export const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
export const MAX_AUDIT_BYTES = 8 * 1024 * 1024;
const DNS_TIMEOUT_MS = 1_000;
const NULL_BODY = new Set([204, 205, 304]); // no body allowed
const nativeFetch = globalThis.fetch;
interface PinnedAddress {
  address: string;
  family: number;
}
const blocked = new BlockList();
// prettier-ignore
for (const spec of ["0.0.0.0/8/ipv4", "10.0.0.0/8/ipv4", "100.64.0.0/10/ipv4", "127.0.0.0/8/ipv4", "169.254.0.0/16/ipv4", "172.16.0.0/12/ipv4", "192.168.0.0/16/ipv4", "224.0.0.0/4/ipv4", "::/128/ipv6", "::1/128/ipv6", "fc00::/7/ipv6", "fe80::/10/ipv6"]) {
  const [subnet, prefix, family] = spec.split("/") as [string, string, "ipv4" | "ipv6"];
  blocked.addSubnet(subnet, Number(prefix), family);
}
// prettier-ignore
export interface AuditFetchPolicy { host: string; allowPrivate: boolean; bytes: number; signal: AbortSignal; abort: () => void; dnsCache: Map<string, PinnedAddress[] | false> }
export function createFetchPolicy(target: URL): AuditFetchPolicy {
  const controller = new AbortController();
  // prettier-ignore
  return { host: target.host, allowPrivate: isOperatorLocalHost(target.hostname), bytes: 0, signal: controller.signal, abort: () => controller.abort(), dnsCache: new Map() };
}
function bareHost(hostname: string): string {
  return hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
}
function isOperatorLocalHost(hostname: string): boolean {
  const ip = literalIp(hostname);
  return isLocalName(hostname) || (ip !== undefined && isBlockedIp(ip));
}
function isLocalName(hostname: string): boolean {
  const name = bareHost(hostname).toLowerCase().replace(/\.+$/, "");
  // prettier-ignore
  return name === "localhost" || name.endsWith(".localhost") || name.endsWith(".local") || name === "metadata.google.internal" || name === "metadata.internal";
}
function literalIp(hostname: string): string | undefined {
  const host = bareHost(hostname);
  if (isIP(host)) return host;
  if (!/^\d+$/.test(host)) return undefined;
  const value = Number(host);
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) return undefined;
  return [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join(".");
}
function isBlockedIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return blocked.check(ip, "ipv4");
  if (family === 6) return blocked.check(ip, "ipv6");
  return false;
}
function hostKey(hostname: string): string {
  return bareHost(hostname).toLowerCase().replace(/\.+$/, "");
}
function onWorkers(): boolean {
  return typeof navigator !== "undefined" && navigator.userAgent.includes("Cloudflare-Workers");
}
async function resolvePinned(
  hostname: string,
  cache: Map<string, PinnedAddress[] | false>,
  allowBlocked: boolean,
): Promise<PinnedAddress[] | false> {
  const key = hostKey(hostname);
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  let resolved: PinnedAddress[] | false = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const records = await Promise.race([
      dns.lookup(bareHost(hostname), { all: true, verbatim: true }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("dns-timeout")), DNS_TIMEOUT_MS);
      }),
    ]);
    const addresses = records.map((record) => ({ address: record.address, family: record.family }));
    const blockedAddress =
      addresses.length === 0 || addresses.some((item) => isBlockedIp(item.address));
    resolved = addresses.length > 0 && (allowBlocked || !blockedAddress) ? addresses : false;
  } catch {
    resolved = false;
  } finally {
    if (timer) clearTimeout(timer);
  }
  cache.set(key, resolved);
  return resolved;
}
// A replaced fetch means a stubbed or wrapped transport, so the connection
// cannot be pinned. The name is still checked when a resolver is present: an
// unknown answer must not refuse a public host, but a private answer refuses it.
async function stubDestinationAllowed(url: URL, policy: AuditFetchPolicy): Promise<boolean> {
  const ip = literalIp(url.hostname);
  if (ip) return policy.allowPrivate || !isBlockedIp(ip);
  if (policy.allowPrivate) return true;
  try {
    const records = await dns.lookup(bareHost(url.hostname), { all: true });
    return records.every((record) => !isBlockedIp(record.address));
  } catch {
    return true;
  }
}
function rememberLiteral(url: URL, policy: AuditFetchPolicy): boolean {
  const ip = literalIp(url.hostname);
  if (!ip || (!policy.allowPrivate && isBlockedIp(ip))) return false;
  policy.dnsCache.set(hostKey(url.hostname), [{ address: ip, family: isIP(ip) }]);
  return true;
}
export async function destinationAllowed(url: URL, policy: AuditFetchPolicy): Promise<boolean> {
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.host !== policy.host) return false;
  if (globalThis.fetch !== nativeFetch) return stubDestinationAllowed(url, policy);
  if (!policy.allowPrivate && isLocalName(url.hostname)) return false;
  if (rememberLiteral(url, policy)) return true;
  if (literalIp(url.hostname)) return false;
  // Workers cannot resolve a name: dns.lookup throws there, and caching that
  // failure would refuse every public host. Its egress is public only.
  if (onWorkers()) return true;
  return (await resolvePinned(url.hostname, policy.dnsCache, policy.allowPrivate)) !== false;
}
function lookupPinned(
  addresses: PinnedAddress[],
  options: object | null | undefined,
  callback: (err: null, address: string | PinnedAddress[], family?: number) => void,
): void {
  if (options && "all" in options && options.all) callback(null, addresses);
  else callback(null, addresses[0].address, addresses[0].family);
}
// prettier-ignore
const DECODERS: Record<string, () => NodeJS.ReadWriteStream> = { gzip: () => zlib.createGunzip(), "x-gzip": () => zlib.createGunzip(), deflate: () => zlib.createInflate(), br: () => zlib.createBrotliDecompress() };
if (typeof zlib.createZstdDecompress === "function")
  DECODERS.zstd = () => zlib.createZstdDecompress();
function decodedSource(incoming: http.IncomingMessage, headers: Headers): Readable | null {
  if (NULL_BODY.has(incoming.statusCode ?? 0)) {
    // A body here is unexpected, so it must not be read: draining it would
    // spend bytes the audit budget never counts.
    incoming.destroy();
    return null;
  }
  // prettier-ignore
  const codings = (headers.get("content-encoding") ?? "").split(",").map((item) => item.trim().toLowerCase()).filter((item) => item && item !== "identity");
  if (codings.length === 0) return incoming;
  const decoders = [...codings].reverse().map((coding) => {
    const decoder = DECODERS[coding]?.();
    if (!decoder) throw new Error(`unsupported content-encoding: ${coding}`);
    return decoder;
  });
  const output = new PassThrough();
  // prettier-ignore
  pipeline([incoming, ...decoders, output], (error) => { if (error && !output.destroyed) output.destroy(error); });
  headers.delete("content-encoding");
  headers.delete("content-length");
  return output;
}
function responseFrom(incoming: http.IncomingMessage): Response {
  const headers = new Headers();
  for (const [key, value] of Object.entries(incoming.headers)) {
    if (typeof value === "string") headers.set(key, value);
    else if (Array.isArray(value)) for (const item of value) headers.append(key, item);
  }
  const source = decodedSource(incoming, headers);
  const body = source ? (Readable.toWeb(source) as ReadableStream<Uint8Array>) : null;
  return new Response(body, { status: incoming.statusCode ?? 0, headers });
}
// prettier-ignore
function pinnedRequest(current: URL, addresses: PinnedAddress[], signal: AbortSignal, options?: OpenAuditOptions): Promise<Response> {
  const lib = current.protocol === "https:" ? https : http;
  const hostname = bareHost(current.hostname);
  const method = options?.method ?? "GET";
  const headers = { ...buildRequestHeaders(options?.headers), host: current.host };
  return new Promise((resolve, reject) => {
    // prettier-ignore
    const req = lib.request({ hostname, port: current.port || undefined, path: `${current.pathname}${current.search}`, method, headers, servername: hostname, signal, lookup: (_hostname, options, callback) => lookupPinned(addresses, options, callback) }, (incoming) => {
      try {
        resolve(responseFrom(incoming));
      } catch (error) {
        incoming.destroy();
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
    req.on("error", reject);
    // A 101 arrives as an upgrade and a closed request arrives as neither, so
    // both must settle here or the request outlives its own timeout.
    // prettier-ignore
    req.on("upgrade", (_res, socket) => { socket.destroy(); reject(new Error("upgrade")); });
    req.on("close", () => reject(new Error("closed")));
    req.end();
  });
}
// prettier-ignore
export async function openAudit(requestUrl: string, current: URL, policy: AuditFetchPolicy, options?: OpenAuditOptions): Promise<Response> {
  // The budget is shared across the whole audit, so a spent budget stops new
  // connections instead of opening one only to cancel it.
  if (policy.bytes >= MAX_AUDIT_BYTES) throw new Error("budget-spent");
  const signal = AbortSignal.any([policy.signal, AbortSignal.timeout(8000)]);
  if (globalThis.fetch !== nativeFetch || onWorkers())
    return fetch(requestUrl, {
      method: options?.method ?? "GET",
      headers: buildRequestHeaders(options?.headers),
      redirect: "manual",
      signal,
    });
  const pinned = policy.dnsCache.get(hostKey(current.hostname));
  if (!pinned || pinned.length === 0) throw new Error("unpinned");
  return pinnedRequest(current, pinned, signal, options);
}
function chunkFits(size: number, value: Uint8Array, policy: AuditFetchPolicy): boolean {
  policy.bytes += value.byteLength;
  return size + value.byteLength <= MAX_RESPONSE_BYTES && policy.bytes <= MAX_AUDIT_BYTES;
}
// prettier-ignore
async function readChunks(reader: ReadableStreamDefaultReader<Uint8Array>, policy: AuditFetchPolicy): Promise<Uint8Array[] | undefined> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return chunks;
    if (!value || value.byteLength === 0) continue;
    if (!chunkFits(size, value, policy)) {
      await reader.cancel().catch(() => undefined);
      return undefined;
    }
    chunks.push(value);
    size += value.byteLength;
  }
}
export async function readLimited(
  response: Response,
  policy: AuditFetchPolicy,
): Promise<string | undefined> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks = await readChunks(reader, policy);
  return chunks ? Buffer.concat(chunks).toString("utf8") : undefined;
}
