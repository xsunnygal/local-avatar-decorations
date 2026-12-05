/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { NativeSettings } from "@main/settings";
import type { IpcMainInvokeEvent } from "electron";
import { Resolver } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

import { MAX_IMAGE_BYTES, parseGalleryDecoration } from "./assets";
import { fetchPinnedHttp } from "./nativeHttp";
import { relayProofFormat, relayProofHeader } from "./relayProof";
import { FULL_LOOK_JSON_BYTES, FULL_LOOK_SLOTS, FULL_SNAPSHOT_BYTES, RELAY_SNAPSHOT_BYTES, relayKey, relayOrigin } from "./relayProtocol";

const discordOrigins = new Set(["https://discord.com", "https://canary.discord.com", "https://ptb.discord.com", "https://discordapp.com"]);

const resolver = new Resolver({ timeout: 2500, tries: 1 });
const privateV4 = new BlockList();
for (const [prefix, bits] of [
    ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
    ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
    ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]
] as const) privateV4.addSubnet(prefix, bits, "ipv4");
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
const reservedV6 = new BlockList();
for (const [prefix, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) {
    reservedV6.addSubnet(prefix, bits, "ipv6");
}

async function pinDestination(url: URL) {
    if (url.hostname === "localhost" || isIP(url.hostname.replace(/^\[|\]$/g, ""))) return url.origin;
    const [v4, v6] = await Promise.allSettled([resolver.resolve4(url.hostname), resolver.resolve6(url.hostname)]);
    const publicV4 = v4.status === "fulfilled" && v4.value.find(ip => isIP(ip) === 4 && !privateV4.check(ip, "ipv4"));
    const publicV6 = v6.status === "fulfilled" && v6.value.find(ip => isIP(ip) === 6 &&
        globalV6.check(ip, "ipv6") && !reservedV6.check(ip, "ipv6"));
    const address = publicV4 || (publicV6 ? "[" + publicV6 + "]" : undefined);
    if (!address) throw new Error("Relay hostname does not resolve to a public IP.");
    // Connect to the checked address, not the hostname, so fetch can't resolve it again.
    return "http://" + address + (url.port ? ":" + url.port : "");
}

interface RelayRequest {
    origin: string;
    method: "GET" | "POST";
    path: string;
    key?: string;
    proof?: string;
    type?: string;
    body?: ArrayBuffer;
}

export async function requestHttpRelay(event: IpcMainInvokeEvent, input: RelayRequest) {
    const frame = event.senderFrame;
    if (!frame || frame.parent || !discordOrigins.has(new URL(frame.url).origin)) throw new Error("Unexpected Discord frame.");
    if (!input || typeof input.origin !== "string" || relayOrigin(input.origin) !== input.origin ||
        !input.origin.startsWith("http://")) throw new Error("Invalid HTTP relay address.");
    const url = new URL(input.origin);
    const { host } = url;
    if (!Object.hasOwn(NativeSettings.store.customCspRules, host) ||
        !NativeSettings.store.customCspRules[host].includes("connect-src")) throw new Error("Relay host is not approved.");

    const { method, path, key, proof, type, body } = input;
    if (typeof path !== "string") throw new Error("Invalid relay route.");
    const fullUpload = path === "/v2/me" || path === "/v3/me" || path === "/v4/me";
    const fullSnapshot = path === "/v2/looks" || path === "/v3/looks" || path === "/v4/looks";
    const art = /^\/v1\/art\/[0-9]{16,22}\/[a-f0-9]{32}$/.test(path) ||
        /^\/v[23]\/art\/[0-9]{16,22}\/[a-f0-9]{32}\/(?:decoration|avatar|banner)$/.test(path) ||
        /^\/v3\/art\/[0-9]{16,22}\/[a-f0-9]{32}\/background$/.test(path);
    const get = method === "GET" && (path === "/v1/info" || path === "/v1/looks" || fullSnapshot || art);
    const postBody = method === "POST" && (path === "/v1/me" || fullUpload || path === "/v1/auth/start");
    const postEmpty = method === "POST" && (path === "/v1/me/clear" || /^\/v1\/me\/[a-f0-9]{32}$/.test(path) ||
        path === "/v1/auth/claim" || path === "/v1/auth/logout");
    if (!get && !postBody && !postEmpty) throw new Error("Invalid relay route.");
    if (postBody) {
        const max = path === "/v1/auth/start" ? 512 : fullUpload ? 4 + FULL_LOOK_JSON_BYTES + (FULL_LOOK_SLOTS.length - (path === "/v2/me" ? 1 : 0)) * MAX_IMAGE_BYTES
            : type === "application/json" ? 2048 : MAX_IMAGE_BYTES;
        if (!(body instanceof ArrayBuffer) || !body.byteLength || body.byteLength > max ||
            !(!fullUpload && type === "application/json" || (path === "/v1/me" || fullUpload) && type === "application/octet-stream")) {
            throw new Error("Invalid relay payload.");
        }
    } else if (body !== undefined || type !== undefined) throw new Error("Unexpected relay payload.");
    if (path === "/v1/info" || path === "/v1/auth/start") {
        if (key !== undefined || proof !== undefined) throw new Error("Unexpected relay credential.");
    } else if (typeof key !== "string" || (path === "/v1/auth/claim" ? !/^[a-f0-9]{64}$/.test(key) : !relayKey.test(key)) ||
        typeof proof !== "string" || !relayProofFormat.test(proof)) throw new Error("HTTP relay requires a signed credential.");

    const destination = await pinDestination(url);
    const signal = AbortSignal.timeout(8000);
    const headers = {
        ...(key ? { Authorization: "Bearer " + key } : {}),
        ...(proof ? { [relayProofHeader]: proof } : {}),
        ...(type ? { "Content-Type": type } : {})
    };
    const response = destination !== input.origin
        ? await fetchPinnedHttp(destination + path, method, { ...headers, Host: host }, signal, body)
        : await fetch(destination + path, { method, body, redirect: "error", credentials: "omit", cache: "no-store", signal, headers });
    const limit = art ? MAX_IMAGE_BYTES : fullSnapshot ? FULL_SNAPSHOT_BYTES : RELAY_SNAPSHOT_BYTES;
    return boundedResponse(response, limit);
}

export async function fetchGalleryImage(event: IpcMainInvokeEvent, address: string) {
    const frame = event.senderFrame;
    if (!frame || frame.parent || !discordOrigins.has(new URL(frame.url).origin)) throw new Error("Unexpected Discord frame.");
    const selection = typeof address === "string" && parseGalleryDecoration(address);
    if (!selection || address !== selection.url) throw new Error("Invalid gallery image.");
    const response = await fetch(selection.url, {
        signal: AbortSignal.timeout(8000), redirect: "error", credentials: "omit", referrerPolicy: "no-referrer"
    });
    if (!response.ok) throw new Error("Gallery image unavailable.");
    return (await boundedResponse(response, MAX_IMAGE_BYTES)).body;
}

async function boundedResponse(response: Response, limit: number) {
    const reader = response.body?.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
        if (Number(response.headers.get("content-length")) > limit) throw new Error("Relay response too large.");
        while (reader) {
            const result = await reader.read();
            if (result.done) break;
            if ((length += result.value.byteLength) > limit) throw new Error("Relay response too large.");
            chunks.push(result.value);
        }
    } finally {
        void reader?.cancel().catch(() => {});
    }
    const result = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return { status: response.status, body: result.buffer, type: response.headers.get("content-type") ?? "" };
}
