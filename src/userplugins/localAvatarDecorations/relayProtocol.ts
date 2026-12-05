/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { DiscordReference, NativeWearable } from "./assets";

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

export const FULL_LOOK_JSON_BYTES = 16 * 1024;
export const FULL_SNAPSHOT_BYTES = RELAY_MEMBER_LIMIT * (FULL_LOOK_JSON_BYTES + 128) + 128;
export const FULL_LOOK_SLOTS = ["decoration", "avatar", "banner", "background"] as const;
export const RELAY_LOOK_VERSION = 4;
export type LookSlot = typeof FULL_LOOK_SLOTS[number];
export type ProfileColors = [number, number];
export interface GradientStop { at: number; color: number; }
export interface ProfileGradient { angle: number; stops: GradientStop[]; }
export interface ProfileVariants {
    bannerHidden?: true;
    splitProfileGradients?: true;
    fullProfileGradient?: ProfileGradient;
}
export const MAX_GRADIENT_STOPS = 8;
export const DEFAULT_BACKGROUND_SHADE = 50;
export type FullLook = ProfileVariants & {
    decoration?: PublishedLook["look"];
    avatar?: true;
    banner?: true;
    background?: true;
    backgroundShade?: number;
    gradient?: ProfileGradient;
    colors?: ProfileColors;
    nameStyle?: import("./nameStyles").LocalNameStyle;
    equipped?: import("./wearables").Equipped;
};
export type PublishedFullLook = { userId: string; revision: string; look: FullLook; };

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const color = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 0xffffff;
export const isProfileColors = (v: unknown): v is ProfileColors => Array.isArray(v) && v.length === 2 && v.every(color);
const assetId = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9_-]{1,128}$/i.test(v);
const assetPath = (v: unknown): v is string => typeof v === "string" && v.length <= 384 &&
    /^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*(?:\.[a-z0-9]+)?$/i.test(v);
const numberRange = (v: unknown, min: number, max: number): v is number =>
    typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const safeText = (v: unknown): v is string => typeof v === "string" && v.length <= 192 && !/[\x00-\x1f]/.test(v);
export function parseProfileGradient(value: unknown): ProfileGradient | undefined {
    if (!record(value) || !hasOnly(value, ["angle", "stops"]) || !numberRange(value.angle, 0, 359) ||
        !Number.isInteger(value.angle) || !Array.isArray(value.stops) || value.stops.length < 2 ||
        value.stops.length > MAX_GRADIENT_STOPS) return;
    const stops: GradientStop[] = [];
    for (const stop of value.stops) {
        if (!record(stop) || !hasOnly(stop, ["at", "color"]) || !numberRange(stop.at, 0, 100) ||
            !Number.isInteger(stop.at) || !color(stop.color)) return;
        stops.push({ at: stop.at, color: stop.color });
    }
    return { angle: value.angle, stops: stops.sort((a, b) => a.at - b.at) };
}

export const isBackgroundShade = (value: unknown): value is number =>
    numberRange(value, 0, 90) && Number.isInteger(value);
export function gradientColors(gradient: ProfileGradient): ProfileColors {
    return [gradient.stops[0].color, gradient.stops[gradient.stops.length - 1].color];
}

function cdnUrl(v: unknown): v is string {
    if (typeof v !== "string" || v.length > 512 || !/^https:\/\/(?:cdn\.discordapp\.com|media\.discordapp\.net)\//.test(v)) return false;
    try {
        const url = new URL(v);
        return !url.hash && !url.searchParams.has("url") &&
            /^\/(?:assets|profile-effects|collectibles|media\/v1\/collectibles-shop)\//.test(url.pathname) &&
            !/[\s"'()\\]/.test(v);
    } catch { return false; }
}

function wearable(value: unknown, type: 1 | 2 | 3) {
    if (!record(value) || value.type !== type || typeof value.skuId !== "string" || !relayUserId.test(value.skuId)) return;
    const out: NativeWearable & Record<string, unknown> = { type, skuId: value.skuId, id: value.skuId };
    for (const key of ["label", "title", "description", "accessibilityLabel"]) {
        if (safeText(value[key])) out[key] = value[key];
    }
    const urls = ["thumbnailPreviewSrc", "reducedMotionSrc", "staticFrameSrc"];
    for (const key of urls) if (cdnUrl(value[key])) out[key] = value[key];
    if (type === 2) {
        if (!assetPath(value.asset)) return;
        out.asset = value.asset;
        if (assetId(value.palette)) out.palette = value.palette;
        if (record(value.assets)) {
            const assets: Record<string, string> = {};
            for (const key of ["animatedImageUrl", "staticImageUrl", "animated_image_url", "static_image_url",
                "animatedImagePath", "staticImagePath", "videoPath"]) {
                const art = value.assets[key];
                if (cdnUrl(art) || (/Path$/.test(key) && assetPath(art))) assets[key] = art;
            }
            out.assets = assets;
        }
    } else if (type === 3) {
        if (!numberRange(value.innerWidth, 1, 2000) || !Array.isArray(value.layers) ||
            !value.layers.length || value.layers.length > 16) return;
        out.innerWidth = value.innerWidth;
        for (const key of ["overflowTop", "overflowBottom", "overflowHorizontal"]) {
            out[key] = numberRange(value[key], 0, 1000) ? value[key] : 0;
        }
        const layers: unknown[] = [];
        for (const item of value.layers) {
            if (!record(item) || !assetId(item.id) || !["staple", "rail", "border"].some(t => t === item.type) ||
                !["top", "center", "bottom"].some(a => a === item.anchor) || !["front", "back"].some(o => o === item.order)) return;
            layers.push({ id: item.id, type: item.type, anchor: item.anchor, order: item.order, responsive: item.responsive === true });
        }
        out.layers = layers;
    } else {
        if (!Array.isArray(value.effects) || !value.effects.length || value.effects.length > 32) return;
        if (assetId(value.animationType) || numberRange(value.animationType, 0, 32)) out.animationType = value.animationType;
        const effects: unknown[] = [];
        for (const layer of value.effects) {
            if (!record(layer) || !cdnUrl(layer.src)) return;
            const duration = numberRange(layer.duration, 0, 180_000) ? layer.duration : 0;
            const loopDelay = numberRange(layer.loopDelay, 0, 180_000) ? layer.loopDelay : 0;
            const effect: Record<string, unknown> = {
                src: layer.src, duration, loopDelay, loop: layer.loop === true && duration + loopDelay >= 32,
                start: numberRange(layer.start, 0, 180_000) ? layer.start : 0,
                width: numberRange(layer.width, 1, 4096) ? layer.width : undefined,
                height: numberRange(layer.height, 1, 4096) ? layer.height : undefined,
                zIndex: numberRange(layer.zIndex, -100, 100) ? layer.zIndex : undefined,
                position: record(layer.position) && numberRange(layer.position.x, -4096, 4096) && numberRange(layer.position.y, -4096, 4096)
                    ? { x: layer.position.x, y: layer.position.y } : { x: 0, y: 0 }
            };
            if (Array.isArray(layer.randomizedSources)) effect.randomizedSources = layer.randomizedSources.slice(0, 12)
                .filter(s => record(s) && cdnUrl(s.src)).map(s => ({ src: s.src }));
            effects.push(Object.fromEntries(Object.entries(effect).filter(([, value]) => value !== undefined)));
        }
        out.effects = effects;
    }
    return out;
}

export function parseFullLook(value: unknown): FullLook | undefined {
    if (!record(value) || !hasOnly(value, ["decoration", "avatar", "banner", "background", "backgroundShade", "gradient", "colors", "nameStyle", "equipped", "bannerHidden", "splitProfileGradients", "fullProfileGradient"])) return;
    const out: FullLook = {};
    if (value.decoration !== undefined) {
        const decoration = value.decoration;
        out.decoration = record(decoration) && decoration.kind === "file" && hasOnly(decoration, ["kind"])
            ? { kind: "file" } : parseAssetLook(decoration);
        if (!out.decoration) return;
    }
    for (const slot of ["avatar", "banner", "background"] as const) {
        if (value[slot] === undefined) continue;
        if (value[slot] !== true) return;
        out[slot] = true;
    }
    if (value.colors !== undefined) {
        if (!isProfileColors(value.colors)) return;
        out.colors = [...value.colors];
    }
    if (value.gradient !== undefined) {
        const gradient = parseProfileGradient(value.gradient);
        if (!gradient) return;
        out.gradient = gradient;
        out.colors = gradientColors(gradient);
    }
    if (value.bannerHidden !== undefined) {
        if (value.bannerHidden !== true) return;
        out.bannerHidden = true;
    }
    if (value.splitProfileGradients !== undefined) {
        if (value.splitProfileGradients !== true) return;
        out.splitProfileGradients = true;
    }
    if (value.fullProfileGradient !== undefined) {
        if (!out.splitProfileGradients) return;
        const gradient = parseProfileGradient(value.fullProfileGradient);
        if (!gradient) return;
        out.fullProfileGradient = gradient;
    }
    if (value.backgroundShade !== undefined) {
        if (!out.background || !isBackgroundShade(value.backgroundShade)) return;
        out.backgroundShade = value.backgroundShade;
    }
    if (value.nameStyle !== undefined) {
        const style = value.nameStyle;
        const counts = [0, 1, 2, 1, 1, 1, 2, 5, 4];
        if (!record(style) || typeof style.fontId !== "number" || ![3, 4, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16, 17].includes(style.fontId) ||
            typeof style.effectId !== "number" || !Number.isInteger(style.effectId) || style.effectId < 1 || style.effectId > 8 ||
            !Array.isArray(style.colors) || !style.colors.every(color) ||
            !(style.colors.length === counts[style.effectId] || style.effectId === 1 && style.colors.length === 0)) return;
        out.nameStyle = { fontId: style.fontId, effectId: style.effectId, colors: [...style.colors] };
    }
    if (value.equipped !== undefined) {
        if (!record(value.equipped) || !hasOnly(value.equipped, ["1", "2", "3"])) return;
        const items: NonNullable<FullLook["equipped"]> = {};
        for (const type of [1, 2, 3] as const) {
            if (value.equipped[type] === undefined) continue;
            const item = wearable(value.equipped[type], type);
            if (!item) return;
            items[type] = item;
        }
        if (Object.keys(items).length) out.equipped = items;
    }
    if (Object.keys(out).length) return out;
}

export function lookHasFile(look: FullLook, slot: LookSlot) {
    return slot === "decoration" ? look.decoration?.kind === "file" : look[slot] === true;
}

export function unpackLook(bytes: Uint8Array, maxImage: number) {
    if (bytes.length < 4) return;
    const headerLength = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0);
    if (!headerLength || headerLength > FULL_LOOK_JSON_BYTES || 4 + headerLength > bytes.length) return;
    let header: unknown;
    try { header = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(4, 4 + headerLength))); }
    catch { return; }
    if (!record(header) || !hasOnly(header, ["look", "sizes"]) || !record(header.sizes) ||
        !hasOnly(header.sizes, FULL_LOOK_SLOTS)) return;
    const look = parseFullLook(header.look);
    if (!look) return;
    const files: Partial<Record<LookSlot, Uint8Array>> = {};
    let offset = 4 + headerLength;
    for (const slot of FULL_LOOK_SLOTS) {
        const size = header.sizes[slot];
        if (!lookHasFile(look, slot)) {
            if (size !== undefined) return;
            continue;
        }
        if (!numberRange(size, 1, maxImage) || !Number.isInteger(size) || offset + size > bytes.length) return;
        files[slot] = bytes.subarray(offset, offset + size);
        offset += size;
    }
    if (offset === bytes.length) return { look, files };
}

export function packLook(look: FullLook, files: Partial<Record<LookSlot, Blob>>) {
    const sizes: Partial<Record<LookSlot, number>> = {};
    const images: Blob[] = [];
    for (const slot of FULL_LOOK_SLOTS) {
        const image = files[slot];
        if (image) { sizes[slot] = image.size; images.push(image); }
    }
    const header = new TextEncoder().encode(JSON.stringify({ look, sizes }));
    if (header.length > FULL_LOOK_JSON_BYTES) throw new Error("Shared look is too large.");
    const prefix = new Uint8Array(4);
    new DataView(prefix.buffer).setUint32(0, header.length);
    return new Blob([prefix, header, ...images]);
}
