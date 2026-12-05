/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";

import { relayProofFormat, relayProofMessage, relayPublicKey } from "../src/userplugins/localAvatarDecorations/relayProof.ts";

export const bodyDigest = body => createHash("sha256").update(body).digest("hex");
export const emptyDigest = bodyDigest("");
const tolerance = 60_000;

export function importProofKey(input) {
    const jwk = relayPublicKey(input);
    if (!jwk) return;
    try {
        return createPublicKey({ key: jwk, format: "jwk" });
    } catch { }
}

export function createProofVerifier(origin, now) {
    const epoch = randomBytes(16).toString("hex");
    const seen = new Map();
    function clean() {
        for (const [nonce, expires] of seen) if (now() > expires) seen.delete(nonce);
    }
    function check(header, key, credential, method, path) {
        const match = relayProofFormat.exec(typeof header === "string" ? header : "");
        if (!match) return;
        const [, timestamp, nonce, digest, signature] = match;
        const t = now();
        if (Math.abs(t - Number(timestamp)) > tolerance) return;
        if (seen.has(nonce)) return;
        if (seen.size >= 16_384) {
            clean();
            if (seen.size >= 16_384) return;
        }
        const message = relayProofMessage(origin, epoch, credential, method, path, timestamp, nonce, digest);
        if (!verify("sha256", Buffer.from(message), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "hex"))) return;
        seen.set(nonce, Number(timestamp) + tolerance);
        return digest;
    }
    return { epoch, clean, check };
}
