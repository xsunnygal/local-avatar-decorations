/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { createHash, randomBytes } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";

import { relayOrigin, relayUserId } from "../src/userplugins/localAvatarDecorations/relayProtocol.ts";

import { importProofKey } from "./proof.mjs";

export const DISCORD_CALLBACK = "/oauth/discord/callback";
const proof = /^[a-f0-9]{64}$/;
const pairingLifetime = 5 * 60_000;
const sessionLifetime = 30 * 24 * 60 * 60_000;
const hash = (value, encoding = "hex") => createHash("sha256").update(value).digest(encoding);
const random = () => randomBytes(32).toString("hex");

export async function createDiscordAuth({ origin, clientId, clientSecret, file = "./sessions.json", fetcher = fetch, now = Date.now, allowHttp = false, httpsProxy = false }) {
    const plainHttp = typeof origin === "string" && origin.startsWith("http://") && allowHttp;
    const signed = plainHttp || httpsProxy;
    if (typeof origin !== "string" || relayOrigin(origin) !== origin || !(plainHttp || origin.startsWith("https://")) ||
        httpsProxy && !origin.startsWith("https://") || !relayUserId.test(clientId ?? "") ||
        typeof clientSecret !== "string" || !clientSecret || clientSecret.length > 256) throw new Error("Invalid Discord OAuth configuration.");
    const callback = origin + DISCORD_CALLBACK;
    const client = "Basic " + Buffer.from(clientId + ":" + clientSecret).toString("base64");
    const operations = new Map();
    const pairs = new Map();
    const sessions = new Map();
    let writes = Promise.resolve();
    const stored = JSON.parse(await readFile(file, "utf8").catch(error => {
        if (error.code === "ENOENT") return "{}";
        throw error;
    }));
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) throw new Error("Invalid session file.");
    for (const [id, entry] of Object.entries(stored)) {
        if (!relayUserId.test(id) || !proof.test(entry?.digest ?? "") || !Number.isSafeInteger(entry?.expires)) {
            throw new Error("Invalid session file.");
        }
        const verifier = entry.proofKey ? importProofKey(entry.proofKey) : undefined;
        if (entry.proofKey && !verifier) throw new Error("Invalid session proof key.");
        if (entry.expires > now() && signed === !!verifier) sessions.set(id, { ...entry, verifier });
    }
    function clean() {
        for (const [digest, entry] of pairs) if (entry.expires <= now()) {
            pairs.delete(digest);
            operations.delete(entry.state);
        }
    }

    function save(change) {
        const job = writes.then(async () => {
            const next = new Map([...sessions].filter(([, entry]) => entry.expires > now()));
            change(next);
            const temp = file + "." + randomBytes(8).toString("hex") + ".tmp";
            try {
                await writeFile(temp, JSON.stringify(Object.fromEntries([...next].map(([id, { digest, expires, proofKey }]) => [id, { digest, expires, proofKey }]))) + "\n", { mode: 0o600, flag: "wx" });
                await rename(temp, file);
            } finally {
                await rm(temp, { force: true });
            }
            sessions.clear();
            for (const [id, entry] of next) sessions.set(id, entry);
        });
        writes = job.catch(() => {});
        return job;
    }

    function begin(id, proofKey) {
        if (typeof id !== "string" || !relayUserId.test(id)) return;
        const proofVerifier = signed ? importProofKey(proofKey) : undefined;
        if (signed && !proofVerifier) return;
        clean();
        if (pairs.size >= 128 || [...pairs.values()].filter(pair => pair.id === id).length >= 5) return;
        const ticket = random();
        const digest = hash(ticket);
        const state = random();
        const verifier = random();
        const entry = { id, state, verifier, status: "pending", expires: now() + pairingLifetime,
            proofKey: proofVerifier?.export({ format: "jwk" }), proofVerifier };
        pairs.set(digest, entry);
        operations.set(state, digest);
        const authorize = new URL("https://discord.com/oauth2/authorize");
        authorize.search = new URLSearchParams({
            client_id: clientId, redirect_uri: callback, response_type: "code", scope: "identify",
            state, code_challenge_method: "S256", code_challenge: hash(verifier, "base64url")
        }).toString();
        return { authorizeUrl: authorize.href, ticket };
    }

    function discord(path, opts) {
        return fetcher("https://discord.com" + path, { ...opts, redirect: "error", signal: AbortSignal.timeout(6000) });
    }

    async function complete(params) {
        clean();
        const state = params.get("state");
        if (!proof.test(state ?? "") || params.getAll("state").length !== 1) return false;
        const digest = operations.get(state);
        const entry = pairs.get(digest);
        if (!entry || !operations.delete(state)) return false;
        const code = params.get("code");
        if (params.get("iss") !== "https://discord.com" || params.has("error") ||
            !code || !/^[a-zA-Z0-9._~-]{1,512}$/.test(code) || params.getAll("code").length !== 1) {
            entry.status = "failed";
            return false;
        }
        let accessToken, refreshToken;
        try {
            const result = await discord("/api/v10/oauth2/token", {
                method: "POST",
                headers: { Authorization: client, "Content-Type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: callback, code_verifier: entry.verifier })
            });
            if (!result.ok) throw new Error("Token exchange failed.");
            const token = await result.json();
            accessToken = typeof token.access_token === "string" && token.access_token.length < 2048 ? token.access_token : undefined;
            refreshToken = typeof token.refresh_token === "string" && token.refresh_token.length < 2048 ? token.refresh_token : undefined;
            if (!accessToken || token.scope !== "identify" || token.token_type?.toLowerCase() !== "bearer") throw new Error("Unexpected OAuth scope.");
            const identity = await discord("/api/v10/users/@me", { headers: { Authorization: "Bearer " + accessToken } });
            if (!identity.ok || (await identity.json()).id !== entry.id ||
                pairs.get(digest) !== entry || entry.expires <= now()) throw new Error("Discord account did not match.");
            entry.status = "ready";
            return true;
        } catch {
            entry.status = "failed";
            return false;
        } finally {
            if (refreshToken || accessToken) {
                void discord("/api/v10/oauth2/token/revoke", {
                    method: "POST",
                    headers: { Authorization: client, "Content-Type": "application/x-www-form-urlencoded" },
                    body: new URLSearchParams({
                        token: refreshToken || accessToken,
                        token_type_hint: refreshToken ? "refresh_token" : "access_token"
                    })
                }).then(r => r.body?.cancel(), () => {}).catch(() => {});
            }
        }
    }

    async function claim(ticket) {
        if (!proof.test(ticket)) return { code: 404 };
        clean();
        const digest = hash(ticket);
        const entry = pairs.get(digest);
        if (!entry) return { code: 404 };
        if (entry.status === "pending") return { code: 202 };
        pairs.delete(digest);
        if (entry.status !== "ready") return { code: 403 };
        const key = entry.id + "." + random();
        const expires = now() + sessionLifetime;
        try {
            await save(next => {
                if (next.size >= 512 && !next.has(entry.id)) throw new Error("Session capacity reached.");
                next.set(entry.id, { digest: hash(key), expires, proofKey: entry.proofKey, verifier: entry.proofVerifier });
            });
        } catch {
            return { code: 503 };
        }
        return { code: 200, body: { key, expires } };
    }

    function lookup(id) {
        const saved = sessions.get(id);
        return saved?.expires > now() ? saved.digest : undefined;
    }

    async function revoke(id, digest) {
        let removed = false;
        await save(next => {
            if (next.get(id)?.digest === digest) removed = next.delete(id);
        });
        return removed;
    }

    function sessionProof(id) {
        return lookup(id) ? sessions.get(id)?.verifier : undefined;
    }

    function pairingProof(ticket) {
        if (!proof.test(ticket)) return;
        const pair = pairs.get(hash(ticket));
        return pair?.expires > now() ? pair.proofVerifier : undefined;
    }

    return { begin, complete, claim, lookup, revoke, clean, signed, origin, sessionProof, pairingProof };
}
