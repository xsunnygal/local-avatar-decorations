/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export const relayProofHeader = "X-Relay-Proof";
export const relayProofFormat = /^(\d{13})\.([a-f0-9]{32})\.([a-f0-9]{64})\.([a-f0-9]{128})$/;
export const relayProofEpoch = /^[a-f0-9]{32}$/;
export const relayCoordinate = /^[A-Za-z0-9_-]{43}$/;

export interface RelayProofKey {
    kty: "EC";
    crv: "P-256";
    x: string;
    y: string;
}

export function relayPublicKey(input: unknown): RelayProofKey | undefined {
    if (!input || typeof input !== "object" || !("kty" in input) || input.kty !== "EC" ||
        !("crv" in input) || input.crv !== "P-256" || !("x" in input) || !("y" in input) ||
        typeof input.x !== "string" || typeof input.y !== "string" ||
        !relayCoordinate.test(input.x) || !relayCoordinate.test(input.y)) return;
    return { kty: "EC", crv: "P-256", x: input.x, y: input.y };
}

export function relayProofMessage(origin: string, epoch: string, credential: string, method: string,
    path: string, time: string, nonce: string, bodyDigest: string) {
    return JSON.stringify(["local-wardrobe-http-v1", origin, epoch, credential, method, path, time, nonce, bodyDigest]);
}

export function relayHex(bytes: Uint8Array) {
    return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}
