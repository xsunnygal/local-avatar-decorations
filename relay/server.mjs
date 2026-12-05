/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createServer as createSecureServer } from "node:https";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { MAX_IMAGE_BYTES, readCustomDecoration } from "../src/userplugins/localAvatarDecorations/assets.ts";
import { checkRelayAnimation } from "../src/userplugins/localAvatarDecorations/relayImages.ts";
import { FULL_LOOK_JSON_BYTES, FULL_LOOK_SLOTS, RELAY_LOOK_VERSION, unpackLook, parseAssetLook, RELAY_LEASE_MS, RELAY_MEMBER_LIMIT, relayKey, relayRevision, relayUserId } from "../src/userplugins/localAvatarDecorations/relayProtocol.ts";

import { relayPublicKey } from "../src/userplugins/localAvatarDecorations/relayProof.ts";

import { readRelayListener } from "./listener.mjs";
import { createDiscordAuth, DISCORD_CALLBACK } from "./oauth.mjs";
import { bodyDigest, createProofVerifier, emptyDigest } from "./proof.mjs";

export const digestKey = key => createHash("sha256").update(key).digest("hex");
const origins = new Set(["https://discord.com", "https://canary.discord.com", "https://ptb.discord.com", "https://discordapp.com"]);
const noCache = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };

function json(res, code, body) {
    if (body === undefined) return res.writeHead(code, noCache).end();
    const data = JSON.stringify(body);
    res.writeHead(code, { ...noCache, "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(data) }).end(data);
}

async function bodyBytes(req, max) {
    if (req.headers["content-encoding"] && req.headers["content-encoding"] !== "identity") throw new HttpError(415);
    const length = req.headers["content-length"];
    if (length && (!/^\d+$/.test(length) || Number(length) > max)) throw new HttpError(413);
    let read = 0;
    const parts = [];
    // Don't destroy the socket before sending a 413.
    for await (const part of req.iterator({ destroyOnReturn: false })) {
        if ((read += part.length) > max) throw new HttpError(413);
        parts.push(part);
    }
    return Buffer.concat(parts, read);
}

function requireEmptyBody(req) {
    if (req.headers["transfer-encoding"] || Number(req.headers["content-length"] ?? 0) !== 0) throw new HttpError(400);
}

class HttpError extends Error {
    constructor(status) {
        super(String(status));
        this.status = status;
    }
}

export function createRelay(members, { now = Date.now, leaseMs = RELAY_LEASE_MS, oauth, tls } = {}) {
    if (!members || typeof members !== "object" || Array.isArray(members)) throw new Error("Invalid members file.");
    const allowed = new Map(Object.entries(members));
    if (allowed.size > RELAY_MEMBER_LIMIT ||
        [...allowed].some(([id, digest]) => !relayUserId.test(id) || typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest))) {
        throw new Error("Expected up to 32 Discord user IDs with SHA-256 key digests in the members file.");
    }
    const proof = oauth?.signed ? createProofVerifier(oauth.origin, now) : undefined;
    const looks = new Map();
    const queues = new Map();
    const buckets = new Map();
    const dummyDigest = "0".repeat(64);
    let pendingUploads = 0;
    let totalWindow = 0;
    let totalRequests = 0;

    function expire() {
        for (const [id, entry] of looks) if (entry.expires <= now()) looks.delete(id);
    }
    const cleanup = setInterval(() => { expire(); oauth?.clean(); proof?.clean(); }, 5_000);
    cleanup.unref();

    function rateOK(key, limit) {
        const time = now();
        let bucket = buckets.get(key);
        if (!bucket || time >= bucket.until) {
            if (buckets.size >= 256 && !buckets.has(key)) {
                for (const [k, item] of buckets) if (item.until <= time) buckets.delete(k);
                if (buckets.size >= 256) return false;
            }
            bucket = { until: time + 10_000, count: 0 };
            buckets.set(key, bucket);
        }
        return ++bucket.count <= limit;
    }

    const transport = tls ? createSecureServer : createServer;
    const server = transport({
        ...tls,
        ...(tls ? { minVersion: "TLSv1.2", handshakeTimeout: 10_000 } : {}),
        maxHeaderSize: 8 * 1024,
        requestTimeout: 12_000,
        headersTimeout: 8_000,
        keepAliveTimeout: 4_000,
        connectionsCheckingInterval: 1000
    }, async (req, res) => {
        try {
            const path = req.url;
            const time = now();
            if (time >= totalWindow) {
                totalWindow = time + 1000;
                totalRequests = 0;
            }
            if (++totalRequests > 160) throw new HttpError(429);
            if (req.headers.origin) {
                if (!origins.has(req.headers.origin)) throw new HttpError(403);
                res.setHeader("Access-Control-Allow-Origin", req.headers.origin);
                res.setHeader("Vary", "Origin");
            }
            const callback = path === DISCORD_CALLBACK || path?.startsWith(DISCORD_CALLBACK + "?");
            const variants = path?.startsWith("/v4/");
            const extended = variants || path?.startsWith("/v3/");
            const fullUpload = path === "/v2/me" || path === "/v3/me" || path === "/v4/me";
            const fullArt = /^\/v[23]\/art\/[0-9]{16,22}\/[a-f0-9]{32}\/(?:decoration|avatar|banner)$/.test(path) ||
                /^\/v3\/art\/[0-9]{16,22}\/[a-f0-9]{32}\/background$/.test(path);
            const mutation = fullUpload || path === "/v1/me" || path === "/v1/me/clear" || /^\/v1\/me\/[a-f0-9]{32}$/.test(path);
            const known = path === "/v1/info" || path === "/v1/looks" || path === "/v2/looks" || path === "/v3/looks" || path === "/v4/looks" || fullArt || mutation ||
                oauth && (callback || path === "/v1/auth/start" || path === "/v1/auth/claim" || path === "/v1/auth/logout") ||
                /^\/v1\/art\/[0-9]{16,22}\/[a-f0-9]{32}$/.test(path);
            if (!known) throw new HttpError(404);
            if (req.method === "OPTIONS") {
                requireEmptyBody(req);
                if (!req.headers.origin) throw new HttpError(403);
                res.setHeader("Access-Control-Allow-Methods", "GET, POST");
                res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Relay-Proof");
                res.setHeader("Access-Control-Max-Age", "600");
                if (req.headers["access-control-request-private-network"] === "true") {
                    res.setHeader("Access-Control-Allow-Private-Network", "true");
                }
                return json(res, 204);
            }
            if (req.method !== "GET" && req.method !== "POST") {
                res.setHeader("Allow", "GET, POST, OPTIONS");
                throw new HttpError(405);
            }
            if (req.method === "GET" || !fullUpload && path !== "/v1/me" && path !== "/v1/auth/start") requireEmptyBody(req);
            const key = req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7) : "";
            if (path === "/v1/info" && req.method === "GET") return json(res, 200, { mode: oauth ? "discord" : "key", writes: "post", fullLook: RELAY_LOOK_VERSION, proofEpoch: proof?.epoch });
            if (oauth && callback && req.method === "GET") {
                if (!rateOK("oauth-callback", 36)) throw new HttpError(429);
                const params = new URLSearchParams(path.slice(DISCORD_CALLBACK.length + 1));
                const ok = await oauth.complete(params);
                res.writeHead(ok ? 200 : 400, {
                    ...noCache, "Content-Type": "text/html; charset=utf-8",
                    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
                    "X-Frame-Options": "DENY"
                }).end(ok ? "<!doctype html><meta charset=utf-8><title>Discord verified</title><p>Verified. Return to Vesktop to finish connecting.</p>"
                    : "<!doctype html><meta charset=utf-8><title>Verification failed</title><p>Verification failed. Use the same Discord account as Vesktop and start again there.</p>");
                return;
            }
            if (oauth && path === "/v1/auth/start" && req.method === "POST") {
                if (!rateOK("oauth-start", 24)) throw new HttpError(429);
                if (req.headers["content-type"] !== "application/json") throw new HttpError(415);
                const bytes = await bodyBytes(req, 512);
                let body;
                try { body = JSON.parse(bytes.toString("utf8")); } catch { }
                if (typeof body?.userId !== "string" || !relayUserId.test(body.userId)) throw new HttpError(400);
                const publicKey = relayPublicKey(body.proofKey);
                if (proof && !publicKey) throw new HttpError(400);
                const pair = oauth.begin(body.userId, publicKey);
                if (!pair) throw new HttpError(429);
                return json(res, 200, pair);
            }
            if (oauth && path === "/v1/auth/claim" && req.method === "POST") {
                if (proof) {
                    const verifier = oauth.pairingProof(key);
                    if (!verifier) throw new HttpError(404);
                    if (proof.check(req.headers["x-relay-proof"], verifier, key, req.method, path) !== emptyDigest) {
                        return json(res, 428, { proofEpoch: proof.epoch });
                    }
                }
                const { code, body } = await oauth.claim(key);
                return json(res, code, body);
            }
            const id = relayKey.exec(key)?.[1];
            const expected = id && (oauth?.lookup(id) ?? allowed.get(id));
            const digest = digestKey(key);
            const equal = timingSafeEqual(Buffer.from(digest, "hex"), Buffer.from(expected || dummyDigest, "hex"));
            if (!expected || !equal) {
                if (!rateOK("bad:" + req.socket.remoteAddress, 24)) throw new HttpError(429);
                throw new HttpError(401);
            }
            if (!rateOK("member:" + id, 55)) throw new HttpError(429);
            let signedDigest;
            if (proof) {
                const verifier = oauth.sessionProof(id);
                signedDigest = verifier && proof.check(req.headers["x-relay-proof"], verifier, key, req.method, path);
                if (!signedDigest) return json(res, 428, { proofEpoch: proof.epoch });
                if (!fullUpload && path !== "/v1/me" && signedDigest !== emptyDigest) throw new HttpError(400);
            }
            expire();

            if ((path === "/v1/looks" || path === "/v2/looks" || path === "/v3/looks" || path === "/v4/looks") && req.method === "GET") {
                const full = path !== "/v1/looks";
                return json(res, 200, { userId: id, looks: [...looks].flatMap(([userId, entry]) => {
                    let look = full ? entry.full ?? { decoration: entry.look } : entry.look;
                    if (full && !variants) {
                        const { bannerHidden, splitProfileGradients, fullProfileGradient, ...compatible } = look;
                        look = Object.values(compatible).some(value => value !== undefined) ? compatible : undefined;
                    }
                    if (look && full && !extended) {
                        const { gradient, background, backgroundShade, ...compatible } = look;
                        look = Object.values(compatible).some(value => value !== undefined) ? compatible : undefined;
                    }
                    return look ? [{ userId, revision: entry.revision, look }] : [];
                }) });
            }
            if (oauth && path === "/v1/auth/logout" && req.method === "POST") {
                if (await oauth.revoke(id, digest)) {
                    queues.delete(id);
                    looks.delete(id);
                }
                return json(res, 204);
            }
            if (path === "/v1/me/clear" && req.method === "POST") {
                queues.delete(id);
                looks.delete(id);
                return json(res, 204);
            }
            if ((fullUpload || path === "/v1/me") && req.method === "POST") {
                if (!rateOK("upload:" + id, 14) || pendingUploads >= 8) throw new HttpError(429);
                const ticket = {};
                queues.set(id, ticket);
                pendingUploads++;
                try {
                    const content = req.headers["content-type"];
                    let look, art, mime, full, artwork;
                    if (fullUpload) {
                        if (content !== "application/octet-stream") throw new HttpError(415);
                        const bytes = await bodyBytes(req, 4 + FULL_LOOK_JSON_BYTES + (FULL_LOOK_SLOTS.length - (extended ? 0 : 1)) * MAX_IMAGE_BYTES);
                        if (signedDigest && bodyDigest(bytes) !== signedDigest) throw new HttpError(400);
                        const unpacked = unpackLook(bytes, MAX_IMAGE_BYTES);
                        if (!unpacked || !extended && (unpacked.look.background || unpacked.look.gradient) ||
                            !variants && (unpacked.look.bannerHidden || unpacked.look.splitProfileGradients)) throw new HttpError(400);
                        full = unpacked.look;
                        look = full.decoration;
                        artwork = {};
                        for (const [slot, data] of Object.entries(unpacked.files)) {
                            try {
                                const { image } = await readCustomDecoration(new Blob([data]));
                                checkRelayAnimation(data);
                                artwork[slot] = { data: Buffer.from(data), mime: image.type };
                            } catch { throw new HttpError(422); }
                        }
                    } else if (content === "application/json") {
                        const bytes = await bodyBytes(req, 2048);
                        if (signedDigest && bodyDigest(bytes) !== signedDigest) throw new HttpError(400);
                        try { look = parseAssetLook(JSON.parse(bytes.toString("utf8"))); } catch { }
                        if (!look) throw new HttpError(400);
                    } else if (content === "application/octet-stream") {
                        art = await bodyBytes(req, MAX_IMAGE_BYTES);
                        if (signedDigest && bodyDigest(art) !== signedDigest) throw new HttpError(400);
                        try {
                            const { image } = await readCustomDecoration(new Blob([art]));
                            mime = image.type;
                            checkRelayAnimation(art);
                        } catch { throw new HttpError(422); }
                        look = { kind: "file" };
                    } else {
                        throw new HttpError(415);
                    }
                    if (queues.get(id) !== ticket) throw new HttpError(409);
                    if (oauth && (oauth.lookup(id) ?? allowed.get(id)) !== digest) throw new HttpError(401);
                    expire();
                    if (!looks.has(id) && looks.size >= RELAY_MEMBER_LIMIT) throw new HttpError(429);
                    const revision = randomBytes(16).toString("hex");
                    looks.set(id, { revision, look, art, mime, full, artwork, expires: now() + leaseMs });
                    return json(res, 200, { revision });
                } finally {
                    if (queues.get(id) === ticket) queues.delete(id);
                    pendingUploads--;
                }
            }
            if (path.startsWith("/v1/me/") && req.method === "POST") {
                const entry = looks.get(id);
                if (!entry || entry.revision !== path.slice(7)) throw new HttpError(404);
                entry.expires = time + leaseMs;
                return json(res, 204);
            }
            if ((fullArt || path.startsWith("/v1/art/")) && req.method === "GET") {
                const [, , , owner, revision, slot = "decoration"] = path.split("/");
                const entry = looks.get(owner);
                if (!relayRevision.test(revision) || entry?.revision !== revision) throw new HttpError(404);
                const image = entry.artwork?.[slot] ?? (slot === "decoration" && entry.art ? { data: entry.art, mime: entry.mime } : undefined);
                if (!image) throw new HttpError(404);
                return res.writeHead(200, {
                    ...noCache, "Content-Type": image.mime, "Content-Length": image.data.length,
                    "Content-Security-Policy": "default-src 'none'; sandbox", "Cross-Origin-Resource-Policy": "cross-origin"
                }).end(image.data);
            }
            throw new HttpError(405);
        } catch (error) {
            if (res.destroyed || res.headersSent) return;
            if (!req.complete) res.setHeader("Connection", "close");
            const status = error instanceof HttpError ? error.status : 500;
            json(res, status, { error: status });
        }
    });
    server.on("close", () => clearInterval(cleanup));
    server.maxHeadersCount = 40;
    server.maxConnections = 80;
    server.maxRequestsPerSocket = 300;
    return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    try {
        const file = process.env.RELAY_MEMBERS || "./members.json";
        const { host, port, loadTLS, allowHttp, httpsProxy } = await readRelayListener();
        const tls = loadTLS && await loadTLS();
        const oauth = process.env.RELAY_PUBLIC_URL ? await createDiscordAuth({
            origin: process.env.RELAY_PUBLIC_URL, clientId: process.env.DISCORD_CLIENT_ID,
            clientSecret: process.env.DISCORD_CLIENT_SECRET, file: process.env.RELAY_SESSIONS, allowHttp, httpsProxy
        }) : undefined;
        if (httpsProxy && (!oauth?.signed || !oauth.origin.startsWith("https://"))) {
            throw new Error("RELAY_HTTPS_PROXY requires Discord verification and an https:// RELAY_PUBLIC_URL.");
        }
        if (!tls && !["127.0.0.1", "::1"].includes(host) && !oauth?.signed) {
            throw new Error("RELAY_HOST on a non-loopback HTTP interface requires Discord verification and an enabled HTTP or HTTPS proxy mode.");
        }
        const members = oauth ? {} : JSON.parse(await readFile(file, "utf8"));
        const server = createRelay(members, { oauth, tls });
        if (loadTLS && process.platform !== "win32") process.on("SIGHUP", async () => {
            try {
                server.setSecureContext({ ...await loadTLS(), minVersion: "TLSv1.2" });
            } catch {
                console.error("Could not reload relay TLS files. Keeping the current TLS configuration.");
            }
        });
        server.on("error", err => {
            console.error("Could not start relay (" + err.code + ").");
            process.exitCode = 1;
        });
        const address = host.includes(":") ? "[" + host + "]" : host;
        server.listen(port, host, () => console.log("Decoration relay listening on " + (tls ? "https://" : "http://") + address + ":" + port));
    } catch (error) {
        const message = error instanceof Error && error.message.startsWith("RELAY_") ? error.message
            : "Check the listener, TLS files and membership or OAuth configuration.";
        console.error("Could not start relay. " + message);
        process.exitCode = 1;
    }
}
