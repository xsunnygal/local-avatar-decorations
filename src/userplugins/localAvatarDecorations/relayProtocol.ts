/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { DiscordReference } from "./assets";

export const RELAY_MEMBER_LIMIT = 32;
export const RELAY_SNAPSHOT_BYTES = 64 * 1024;
export const RELAY_LEASE_MS = 60_000;
export const relayUserId = /^[0-9]{16,22}$/;
export const relayKey = /^([0-9]{16,22})\.([a-f0-9]{64})$/;
export const relayRevision = /^[a-f0-9]{32}$/;

export type AssetLook =
    | { kind: "discord"; reference: DiscordReference; animated: boolean; }
    | { kind: "decor"; hash: string; animated: boolean; };

export type PublishedLook = { userId: string; revision: string; look: AssetLook | { kind: "file"; }; };

function hasOnly(value: object, keys: readonly string[]) {
    return Object.keys(value).every(key => keys.includes(key));
}

export function parseAssetLook(value: unknown): AssetLook | undefined {
    if (!value || typeof value !== "object" || Array.isArray(value) || !("kind" in value) ||
        !("animated" in value) || typeof value.animated !== "boolean") return;
    if (value.kind === "decor" && hasOnly(value, ["kind", "animated", "hash"]) &&
        "hash" in value && typeof value.hash === "string" && /^[a-f0-9]{32}$/i.test(value.hash)) {
        return { kind: "decor", hash: value.hash.toLowerCase(), animated: value.animated };
    }
    if (value.kind !== "discord" || !("reference" in value) || !hasOnly(value, ["kind", "animated", "reference"])) return;
    const ref = value.reference;
    if (!ref || typeof ref !== "object" || Array.isArray(ref) || !("type" in ref)) return;
    if (ref.type === "hash" && hasOnly(ref, ["type", "hash"]) && "hash" in ref &&
        typeof ref.hash === "string" && /^(?:a_)?[a-f0-9]{32}$/i.test(ref.hash)) {
        return { kind: "discord", reference: { type: "hash", hash: ref.hash.toLowerCase() }, animated: value.animated };
    }
    if (ref.type === "sku" && hasOnly(ref, ["type", "skuId", "assetId"]) && "skuId" in ref &&
        typeof ref.skuId === "string" && relayUserId.test(ref.skuId)) {
        const asset = "assetId" in ref ? ref.assetId : undefined;
        if (asset !== undefined && (typeof asset !== "string" || !/^[a-z0-9_-]{1,128}$/i.test(asset))) return;
        return { kind: "discord", reference: { type: "sku", skuId: ref.skuId, assetId: asset }, animated: value.animated };
    }
}

export function relayOrigin(address: string): string | undefined {
    try {
        const value = address.trim();
        if (!value || /[\s\\]/.test(value)) return;
        const url = new URL(value.includes("://") ? value : "https://" + value);
        if (url.username || url.password || url.search || url.hash || url.pathname !== "/" || !url.hostname) return;
        if (url.protocol === "https:" || url.protocol === "http:" &&
            (isRelayIpOrLoopback(url.hostname) || isRelayHostname(url.hostname))) return url.origin;
    } catch { }
}

export function isRelayIpOrLoopback(host: string) {
    // URL parsing has already canonicalized IP literals.
    return host === "localhost" || /^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/.test(host) ||
        host.startsWith("[") && host.endsWith("]");
}

function isRelayHostname(host: string) {
    return host.length <= 253 && host.includes(".") && host.split(".").every(label =>
        /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

export function isLoopbackRelay(origin: string) {
    return ["127.0.0.1", "localhost", "[::1]"].includes(new URL(origin).hostname);
}
