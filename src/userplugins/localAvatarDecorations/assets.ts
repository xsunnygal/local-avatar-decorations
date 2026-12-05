/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

const CDN = "https://cdn.discordapp.com";
const CDN_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);
const HASH = /^(?:a_)?[a-f0-9]{32}$/i;
const SKU = /^[0-9]{16,22}$/;
const ASSET_ID = /^[a-z0-9_-]{1,128}$/i;
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_IMAGE_DIMENSION = 1024;

export type DiscordReference =
    | { type: "hash"; hash: string; }
    | { type: "sku"; skuId: string; assetId?: string; };

export interface AvatarAsset {
    asset?: string | null;
    skuId?: string | null;
}

export interface ShopItem extends AvatarAsset {
    type: number;
    label?: string;
    title?: string;
    thumbnailPreviewSrc?: string;
    localLabel?: string;
    localThumbnail?: string;
    layers?: unknown[];
    effects?: unknown[];
    innerWidth?: number;
    assets?: {
        animatedImageUrl?: string;
        staticImageUrl?: string;
        animated_image_url?: string;
        static_image_url?: string;
    } | null;
}

interface ShopProduct {
    type: number;
    name?: string;
    items?: ShopItem[] | null;
    bundledProducts?: { name?: string; previewAssets?: { fgStatic?: string; }; }[] | null;
    previewAssets?: { fgStatic?: string; } | null;
}

export interface ShopPreview {
    selectedProduct?: ShopProduct | null;
    previewingProduct?: ShopProduct | null;
    selectedBundleSlide?: number | null;
}

export const AVATAR_DECORATION = 0;
export const PROFILE_EFFECT = 1;
export const NAMEPLATE = 2;
export const PROFILE_FRAME = 3;
const BUNDLE = 1000;

export type NativeType = typeof PROFILE_EFFECT | typeof NAMEPLATE | typeof PROFILE_FRAME;
export type CosmeticType = typeof AVATAR_DECORATION | NativeType;
export type NativeWearable = ShopItem & { type: NativeType; skuId: string; };

export const wearableLabels = {
    [PROFILE_EFFECT]: "Profile effect",
    [NAMEPLATE]: "Nameplate",
    [PROFILE_FRAME]: "Profile frame"
};

export type Selection =
    | { version: 1; kind: "discord"; references: DiscordReference[]; label?: string; }
    | { version: 1; kind: "decor"; hash: string; animated: boolean; label: string; }
    | { version: 1; kind: "gallery"; url: string; label: string; }
    | { version: 1; kind: "local"; filename: string; image: Blob; };

export interface ImageSources {
    staticUrl: string;
    animatedUrl?: string;
}

export function parseDiscordReference(input: string): DiscordReference | undefined {
    const value = input.trim();
    if (HASH.test(value)) return { type: "hash", hash: value.toLowerCase() };
    if (SKU.test(value)) return { type: "sku", skuId: value };

    let url: URL;
    try {
        url = new URL(value);
    } catch {
        return;
    }
    if (url.protocol !== "https:" || !CDN_HOSTS.has(url.hostname) || url.port || url.username || url.password) return;

    const legacy = /^\/avatar-decoration-presets\/([^/]+)\.png$/.exec(url.pathname);
    if (legacy && HASH.test(legacy[1])) return { type: "hash", hash: legacy[1].toLowerCase() };

    const modern = /^\/media\/v1\/collectibles-shop\/([^/]+)(?:\/([^/]+))?\/(?:animated|static)$/.exec(url.pathname);
    if (modern && SKU.test(modern[1]) && (!modern[2] || ASSET_ID.test(modern[2]))) {
        return modern[2]
            ? { type: "sku", skuId: modern[1], assetId: modern[2] }
            : { type: "sku", skuId: modern[1] };
    }
}

export function referencesFromAvatar(avatar: AvatarAsset): DiscordReference[] {
    const refs: DiscordReference[] = [];
    if (avatar.skuId && SKU.test(avatar.skuId)) refs.push({ type: "sku", skuId: avatar.skuId });
    if (avatar.asset && HASH.test(avatar.asset)) refs.push({ type: "hash", hash: avatar.asset.toLowerCase() });
    return refs;
}

export function referenceKey(ref: DiscordReference): string {
    return ref.type === "hash" ? "hash:" + ref.hash : "sku:" + ref.skuId + (ref.assetId ? "/" + ref.assetId : "");
}

export function itemFromShopPreview(preview: ShopPreview): ShopItem | undefined {
    const product = preview.previewingProduct ?? preview.selectedProduct;
    if (!product) return;

    // Follow Discord's avatar preview, including its currently visible variant or bundle slide.
    const item = product.type === BUNDLE
        ? product.items?.[preview.selectedBundleSlide ?? 0]
        : product.items?.find(item => item.type === product.type);
    if (item && [AVATAR_DECORATION, PROFILE_EFFECT, NAMEPLATE, PROFILE_FRAME].includes(item.type)) return item;
}

export function isNativeWearable(item?: ShopItem | null): item is NativeWearable {
    if (typeof item?.skuId !== "string" || !SKU.test(item.skuId)) return false;
    switch (item.type) {
        case PROFILE_EFFECT: return Array.isArray(item.effects) && !!item.effects.length;
        case NAMEPLATE: return typeof item.asset === "string" && !!item.asset;
        case PROFILE_FRAME: return Array.isArray(item.layers) && !!item.layers.length && Number.isFinite(item.innerWidth);
        default: return false;
    }
}

export function referencesFromShopPreview(preview: ShopPreview): DiscordReference[] {
    const item = itemFromShopPreview(preview);
    if (item?.type !== AVATAR_DECORATION) return [];

    const { assets } = item;
    const references = new Map<string, DiscordReference>();
    for (const url of [assets?.animatedImageUrl, assets?.animated_image_url, assets?.staticImageUrl, assets?.static_image_url]) {
        if (typeof url !== "string") continue;
        const reference = parseDiscordReference(url);
        if (reference) references.set(referenceKey(reference), reference);
    }
    for (const ref of referencesFromAvatar(item)) references.set(referenceKey(ref), ref);
    return [...references.values()];
}

export function getDiscordImageSources(reference: DiscordReference): ImageSources {
    if (reference.type === "hash" && HASH.test(reference.hash)) {
        const url = CDN + "/avatar-decoration-presets/" + reference.hash + ".png?size=160";
        return reference.hash.startsWith("a_")
            ? { staticUrl: url + "&passthrough=false", animatedUrl: url }
            : { staticUrl: url };
    }
    if (reference.type === "sku" && SKU.test(reference.skuId) &&
        (!reference.assetId || ASSET_ID.test(reference.assetId))) {
        const path = CDN + "/media/v1/collectibles-shop/" + reference.skuId +
            (reference.assetId ? "/" + reference.assetId : "");
        return { staticUrl: path + "/static", animatedUrl: path + "/animated" };
    }
    throw new Error("Invalid Discord decoration reference.");
}

export function referenceLabel(reference: DiscordReference): string {
    return reference.type === "hash" ? reference.hash : "SKU " + reference.skuId;
}

export const GALLERY_PAGE = "https://discord-decoration.art/discord_avatar_decoration/";

export function parseGalleryDecoration(input: string): Extract<Selection, { kind: "gallery"; }> | undefined {
    try {
        const url = new URL(input.trim());
        if (url.origin !== "https://discord-decoration.art" || url.username || url.password) return;
        const match = /^\/decorations\/([a-z0-9_-]{1,140})\.(?:png|apng|gif|webp)$/i.exec(url.pathname);
        if (!match) return;
        return { version: 1, kind: "gallery", url: url.origin + url.pathname, label: match[1].replace(/[_-]+/g, " ") };
    } catch { }
}

export type WardrobeEntry = {
    key: string;
    label: string;
    thumbnail?: string;
} & (
    { type: typeof AVATAR_DECORATION; selection: Selection; }
    | { type: NativeType; item: NativeWearable; }
);

export function avatarEntryKey(selection: Selection): string {
    switch (selection.kind) {
        case "discord": {
            const ref = selection.references.find(ref => ref.type === "sku" && !ref.assetId) ?? selection.references[0];
            return "0:" + referenceKey(ref);
        }
        case "decor": return "0:decor:" + selection.hash.toLowerCase();
        case "gallery": return "0:gallery:" + selection.url;
        case "local": return "0:file:" + JSON.stringify([selection.filename, selection.image.size,
            "lastModified" in selection.image ? selection.image.lastModified : null]);
    }
}

export function avatarEntry(selection: Selection, label: string, thumbnail?: string): Extract<WardrobeEntry, { type: 0; }> {
    return { type: 0, key: avatarEntryKey(selection), selection, label, thumbnail };
}

export function nativeEntry(item: NativeWearable): Extract<WardrobeEntry, { type: NativeType; }> {
    return { type: item.type, key: item.type + ":" + item.skuId, item,
        label: item.localLabel || item.title || item.label || wearableLabels[item.type],
        thumbnail: item.localThumbnail || item.thumbnailPreviewSrc };
}

export function profileFrameArtwork(item: NativeWearable) {
    if (item.type !== PROFILE_FRAME || !SKU.test(item.skuId) || !Array.isArray(item.layers)) return [];
    return item.layers.slice(0, 16).flatMap(layer => {
        if (!layer || typeof layer !== "object" || !("id" in layer) ||
            typeof layer.id !== "string" || !ASSET_ID.test(layer.id)) return [];
        const anchor = "anchor" in layer && (layer.anchor === "top" || layer.anchor === "bottom") ? layer.anchor : "center";
        const repeat = "type" in layer && (layer.type === "rail" || layer.type === "border");
        const front = "order" in layer && layer.order === "front";
        const { staticUrl } = getDiscordImageSources({ type: "sku", skuId: item.skuId, assetId: layer.id });
        return [{ src: staticUrl, anchor, repeat, front }];
    });
}

function safeThumbnail(value?: string) {
    if (!value) return;
    try {
        const url = new URL(value);
        if (url.protocol === "https:" && CDN_HOSTS.has(url.hostname) && !url.port && !url.username && !url.password) return url.href;
    } catch { }
}

export function entryFromShopPreview(preview: ShopPreview): WardrobeEntry | undefined {
    const item = itemFromShopPreview(preview);
    if (!item) return;
    const product = preview.previewingProduct ?? preview.selectedProduct;
    const slide = preview.selectedBundleSlide ?? 0;
    const bundleProduct = product?.type === BUNDLE ? product.bundledProducts?.[slide] : undefined;
    const title = bundleProduct?.name || item.title || (product?.type === BUNDLE ? item.label : product?.name || item.label);
    const thumbnail = safeThumbnail(item.thumbnailPreviewSrc)
        ?? safeThumbnail(bundleProduct?.previewAssets?.fgStatic)
        ?? (product?.type === BUNDLE ? undefined : safeThumbnail(product?.previewAssets?.fgStatic));

    if (item.type === AVATAR_DECORATION) {
        const references = referencesFromShopPreview(preview);
        if (!references.length) return;
        const label = title || "Avatar decoration";
        return avatarEntry({ version: 1, kind: "discord", references, label }, label,
            thumbnail ?? getDiscordImageSources(references[0]).staticUrl);
    }
    if (isNativeWearable(item)) {
        const label = title || wearableLabels[item.type];
        const artwork = thumbnail ?? (item.type === NAMEPLATE ? getDiscordImageSources({ type: "sku", skuId: item.skuId }).staticUrl : undefined);
        return { type: item.type, key: item.type + ":" + item.skuId, label, thumbnail: artwork,
            item: { ...item, localLabel: label, localThumbnail: artwork } };
    }
}

export interface DecorationImages {
    image: Blob;
    poster?: Blob;
}

export async function readCustomDecoration(file: Blob): Promise<DecorationImages> {
    if (!file.size || file.size > MAX_IMAGE_BYTES) throw new Error("Choose a PNG, APNG, or GIF up to 2 MB.");

    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const signature = String.fromCharCode(...bytes.subarray(0, 6));
    if (signature === "GIF87a" || signature === "GIF89a") {
        if (buffer.byteLength < 14) throw new Error("That GIF is incomplete or invalid.");
        const view = new DataView(buffer);
        const width = view.getUint16(6, true);
        const height = view.getUint16(8, true);
        if (!width || !height || width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
            throw new Error("Choose a GIF no larger than 1024 × 1024 pixels.");
        }
        return { image: new Blob([buffer], { type: "image/gif" }) };
    }
    if (!PNG_SIGNATURE.every((byte, i) => byte === bytes[i])) throw new Error("That file isn't a PNG, APNG, or GIF.");
    return parsePng(buffer);
}

// Preserve the PNG fallback image while stripping the APNG animation chunks.
function parsePng(buffer: ArrayBuffer): DecorationImages {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    const invalid = () => new Error("That PNG is incomplete or invalid.");
    const staticChunks: BlobPart[] = [buffer.slice(0, 8)];
    let offset = 8;
    let hasImage = false;
    let animated = false;
    let hasEnd = false;

    while (offset + 12 <= bytes.length) {
        const length = view.getUint32(offset);
        const end = offset + length + 12;
        if (end > bytes.length) throw invalid();

        const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
        if (offset === 8) {
            if (type !== "IHDR" || length !== 13) throw invalid();
            const width = view.getUint32(offset + 8);
            const height = view.getUint32(offset + 12);
            if (!width || !height || width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
                throw new Error("Choose a PNG no larger than 1024 × 1024 pixels.");
            }
        }
        if (type === "IDAT") hasImage = true;
        if (type === "acTL") animated = true;
        if (type !== "acTL" && type !== "fcTL" && type !== "fdAT") {
            staticChunks.push(buffer.slice(offset, end));
        }
        offset = end;
        if (type === "IEND") {
            hasEnd = length === 0;
            break;
        }
    }

    if (!hasImage || !hasEnd || offset !== bytes.length) throw invalid();
    const image = new Blob([buffer], { type: "image/png" });
    return animated ? { image, poster: new Blob(staticChunks, { type: "image/png" }) } : { image };
}
