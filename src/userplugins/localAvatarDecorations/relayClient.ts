/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import type { PluginNative } from "@utils/types";
import { React } from "@webpack/common";

import { getAppearance, readProfileImage, setPeerLooks, subscribeAppearance } from "./appearance";
import type { PeerLook } from "./appearance";
import { getOwnStyle, subscribeNameStyle } from "./nameStyles";
import { getOwnItems, subscribeWearables } from "./wearables";
import { getDiscordImageSources, MAX_IMAGE_BYTES, readCustomDecoration, wearableLabels } from "./assets";
import type { ImageSources, Selection } from "./assets";
import { getDecorImageSources } from "./decor";
import { checkRelayAnimation } from "./relayImages";
import { relayHex, relayProofEpoch, relayProofHeader, relayProofMessage, relayPublicKey } from "./relayProof";
import { FULL_LOOK_SLOTS, FULL_SNAPSHOT_BYTES, RELAY_LOOK_VERSION, lookHasFile, packLook, parseFullLook, isLoopbackRelay, parseAssetLook, RELAY_LEASE_MS, RELAY_MEMBER_LIMIT, RELAY_SNAPSHOT_BYTES, relayKey, relayOrigin, relayRevision, relayUserId } from "./relayProtocol";
import type { AssetLook, FullLook, LookSlot, PublishedFullLook, PublishedLook } from "./relayProtocol";
import { currentUserId, getActive, isEnabled, renderSources, setPeerSources, subscribeActive } from "./state";

interface RelayConfig {
    origin: string;
    key: string;
    share: boolean;
    auth?: "discord";
    signingKey?: CryptoKey;
}

interface Session {
    userId: string;
    config: RelayConfig;
    cancel: AbortController;
    peerCache: Map<string, { revision: string; look: PeerLook; complete: boolean; }>;
    published?: { local: ReturnType<typeof localSnapshot>; revision: string; galleryShared: boolean; };
    relayVersion?: number;
    snapshotVersion?: number;
    nextVersionProbe?: number;
    unshared?: string[];
    gallery?: { url: string; file?: Blob; retryAt: number; failures: number; };
    upload?: Promise<Response>;
    attempted: boolean;
    lastSnapshot: number;
    timer?: ReturnType<typeof setTimeout>;
    busy?: Promise<void>;
    dirty?: boolean;
    unsubscribe: () => void;
}

interface SyncStatus {
    origin?: string;
    addressHint?: string;
    share?: boolean;
    peers?: number;
    detail?: string;
}

const idle: SyncStatus = {};
const statuses = new Set<() => void>();
let status: SyncStatus = idle;
let session: Session | undefined;
let loadSequence = 0;
const configKey = (id: string) => "localAvatarDecorations:relay:v1:" + id;
const addressKey = (id: string) => "localAvatarDecorations:relayAddress:v1:" + id;
const POLL_MS = 12_000;
const REQUEST_MS = 8_000;
const GALLERY_RETRY_MS = 2 * POLL_MS;
const pendingRestart = new Set<string>();

function setStatus(next: SyncStatus) {
    status = next;
    for (const listener of statuses) listener();
}

function subscribeStatus(listener: () => void) {
    statuses.add(listener);
    return () => { statuses.delete(listener); };
}

export function useSyncStatus() {
    return React.useSyncExternalStore(subscribeStatus, () => status);
}

function active(s: Session) {
    return session === s && !s.cancel.signal.aborted && isEnabled() && currentUserId() === s.userId;
}

interface RelayTransport {
    origin: string;
    key?: string;
    signingKey?: CryptoKey;
}

interface RequestOptions {
    signal?: AbortSignal;
    body?: Blob | string;
    type?: string;
}

const proofEpochs = new Map<string, string>();

function needsHttpBridge(origin: string, signingKey?: CryptoKey) {
    return origin.startsWith("http://") && (!isLoopbackRelay(origin) || !!signingKey);
}

function httpBridge() {
    return IS_WEB ? undefined : VencordNative.pluginHelpers?.LocalAvatarDecorations as
        PluginNative<typeof import("./native")> | undefined;
}

async function encodedBody(body?: Blob | string) {
    return typeof body === "string" ? new TextEncoder().encode(body).buffer : body?.arrayBuffer();
}

async function rawRequest(config: RelayTransport, path: string, method: "GET" | "POST",
    options: RequestOptions, proof?: string, bytes?: ArrayBuffer) {
    const timeout = AbortSignal.timeout(REQUEST_MS);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    signal.throwIfAborted();
    if (!IS_WEB && needsHttpBridge(config.origin, config.signingKey)) {
        const bridge = httpBridge();
        if (!bridge?.requestHttpRelay) throw new Error("Restart Vesktop with the full plugin build to use an HTTP relay.");
        const body = bytes ?? await encodedBody(options.body);
        signal.throwIfAborted();
        const result = await bridge.requestHttpRelay({
            origin: config.origin, method, path, key: config.key, proof, type: options.type, body
        });
        signal.throwIfAborted();
        return new Response([204, 205, 304].includes(result.status) ? null : result.body, {
            status: result.status, headers: { "Content-Type": result.type }
        });
    }
    return fetch(config.origin + path, {
        method, signal, body: options.body, redirect: "error", credentials: "omit", cache: "no-store",
        referrerPolicy: "no-referrer",
        headers: {
            ...(config.key ? { Authorization: "Bearer " + config.key } : {}),
            ...(proof ? { [relayProofHeader]: proof } : {}),
            ...(options.type ? { "Content-Type": options.type } : {})
        }
    });
}

async function request(config: RelayTransport, path: string, method: "GET" | "POST", options: RequestOptions = {}) {
    if (!config.key || !config.signingKey) return rawRequest(config, path, method, options);
    let epoch = proofEpochs.get(config.origin);
    if (!epoch) {
        const info = await rawRequest({ origin: config.origin, signingKey: config.signingKey }, "/v1/info", "GET", { signal: options.signal });
        if (!info.ok) throw new Error("Couldn't identify the HTTP relay.");
        const current = JSON.parse(await (await limitedBody(info, 2048)).text()).proofEpoch;
        if (typeof current !== "string" || !relayProofEpoch.test(current)) throw new Error("The HTTP relay doesn't support signed requests.");
        proofEpochs.set(config.origin, current);
        epoch = current;
    }
    const credential = config.key;
    const signer = config.signingKey;
    const bytes = await encodedBody(options.body);
    const digest = relayHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes ?? new ArrayBuffer(0))));
    async function send(epoch: string) {
        const timestamp = String(Date.now());
        const nonce = relayHex(crypto.getRandomValues(new Uint8Array(16)));
        const message = relayProofMessage(config.origin, epoch, credential, method, path, timestamp, nonce, digest);
        const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signer, new TextEncoder().encode(message));
        const proof = timestamp + "." + nonce + "." + digest + "." + relayHex(new Uint8Array(signature));
        return rawRequest(config, path, method, options, proof, bytes);
    }
    const response = await send(epoch);
    if (response.status !== 428) return response;
    const current = JSON.parse(await (await limitedBody(response, 2048)).text()).proofEpoch;
    if (typeof current !== "string" || !relayProofEpoch.test(current) || epoch === current) {
        throw new Error("The relay rejected the signed request. Check your system clock or verify with Discord again.");
    }
    proofEpochs.set(config.origin, current);
    return send(current);
}

async function limitedBody(response: Response, max: number) {
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Missing relay response.");
    let length = 0;
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    try {
        if (Number(response.headers.get("content-length")) > max) throw new Error("Relay response too large.");
        while (true) {
            const chunk = await reader.read();
            if (chunk.done) return new Blob(chunks);
            length += chunk.value.length;
            if (length > max) throw new Error("Relay response too large.");
            chunks.push(chunk.value);
        }
    } finally {
        void reader.cancel().catch(() => {});
    }
}

export function parseRelaySnapshot(value: unknown, self: string): PublishedLook[] {
    if (!value || typeof value !== "object" || !("userId" in value) || value.userId !== self ||
        !("looks" in value) || !Array.isArray(value.looks) || value.looks.length > RELAY_MEMBER_LIMIT) {
        throw new Error("Wrong account or invalid response from relay.");
    }
    const result: PublishedLook[] = [];
    const seen = new Set<string>();
    for (const item of value.looks) {
        if (typeof item?.userId !== "string" || !relayUserId.test(item.userId) || seen.has(item.userId) ||
            typeof item?.revision !== "string" || !relayRevision.test(item.revision)) throw new Error("Invalid relay entry.");
        const look = item.look?.kind === "file" ? { kind: "file" as const } : parseAssetLook(item.look);
        if (!look) throw new Error("Invalid relay decoration.");
        seen.add(item.userId);
        if (item.userId !== self) result.push({ userId: item.userId, revision: item.revision, look });
    }
    return result;
}

export function parseFullSnapshot(value: unknown, self: string): PublishedFullLook[] {
    const data = value as { userId?: unknown; looks?: unknown; } | null;
    if (data?.userId !== self || !Array.isArray(data.looks) || data.looks.length > RELAY_MEMBER_LIMIT) {
        throw new Error("Wrong account or invalid response from relay.");
    }
    const seen = new Set<string>();
    return data.looks.flatMap(item => {
        if (typeof item?.userId !== "string" || !relayUserId.test(item.userId) || seen.has(item.userId) ||
            typeof item?.revision !== "string" || !relayRevision.test(item.revision)) throw new Error("Invalid relay entry.");
        const look = parseFullLook(item.look);
        if (!look) throw new Error("Invalid shared profile.");
        seen.add(item.userId);
        return item.userId === self ? [] : [{ userId: item.userId, revision: item.revision, look }];
    });
}

async function fetchFile(s: Session, item: PublishedFullLook, slot: LookSlot, signal: AbortSignal, version: number) {
    const suffix = item.userId + "/" + item.revision;
    const path = version > 1 ? "/v" + Math.min(version, 3) + "/art/" + suffix + "/" + slot : "/v1/art/" + suffix;
    const response = await request(s.config, path, "GET", { signal });
    if (!response.ok) return;
    const file = await limitedBody(response, MAX_IMAGE_BYTES);
    const { image } = await readCustomDecoration(file);
    checkRelayAnimation(new Uint8Array(await image.arrayBuffer()));
    if (signal.aborted) return;
    return renderSources({ version: 1, kind: "local", filename: "shared-profile-image", image }, false);
}

function cdnSources(look: AssetLook): ImageSources {
    const sources = look.kind === "discord" ? getDiscordImageSources(look.reference)
        : getDecorImageSources({ ...look, version: 1, label: "" });
    return look.animated ? sources : { staticUrl: sources.staticUrl };
}

function refreshPeerSources(s: Session) {
    if (!active(s)) return;
    const looks = new Map([...s.peerCache].map(([id, entry]) => [id, entry.look]));
    setPeerLooks(looks);
    setPeerSources(new Map([...looks].flatMap(([id, look]) => look.decoration ? [[id, look.decoration] as const] : [])));
}

async function receive(s: Session) {
    const probe = Date.now() >= (s.nextVersionProbe ?? 0);
    const latest = probe ? RELAY_LOOK_VERSION : s.relayVersion ?? RELAY_LOOK_VERSION;
    for (let version = latest; version >= 1; version--) {
        const response = await request(s.config, "/v" + version + "/looks", "GET", { signal: s.cancel.signal });
        if (response.status === 404 && version > 1) continue;
        if (response.ok) {
            if (s.relayVersion !== undefined && s.relayVersion !== version) {
                s.published = undefined;
                s.dirty = true;
            }
            s.relayVersion = version;
            if (probe) s.nextVersionProbe = Date.now() + RELAY_LEASE_MS;
        }
        return receiveResponse(s, response, version);
    }
}

async function receiveResponse(s: Session, response: Response, version: number) {
    if (response.status === 401 || response.status === 428) {
        s.lastSnapshot = 0;
        throw new Error("Relay key rejected.");
    }
    if (!response.ok) throw new Error("Relay unavailable.");
    const full = version > 1;
    const json = JSON.parse(await (await limitedBody(response, full ? FULL_SNAPSHOT_BYTES : RELAY_SNAPSHOT_BYTES)).text());
    const entries: PublishedFullLook[] = full ? parseFullSnapshot(json, s.userId)
        : parseRelaySnapshot(json, s.userId).map(item => ({ ...item, look: { decoration: item.look } }));
    if (!active(s)) return;
    if (s.snapshotVersion !== version) {
        s.peerCache.clear();
        s.snapshotVersion = version;
    }
    s.lastSnapshot = Date.now();
    const revisions = new Map(entries.map(({ userId, revision }) => [userId, revision] as const));
    for (const [id, item] of s.peerCache) {
        if (revisions.get(id) !== item.revision) s.peerCache.delete(id);
    }
    const imageJobs: { entry: PublishedFullLook; slot: LookSlot; }[] = [];
    for (const entry of entries) {
        const { userId, look, revision } = entry;
        let cached = s.peerCache.get(userId);
        if (cached?.complete) continue;
        if (!cached) {
            const {
                decoration, colors, gradient, backgroundShade, bannerHidden, splitProfileGradients, fullProfileGradient, equipped, nameStyle
            } = look;
            cached = { revision, complete: false, look: { revision, colors, gradient, backgroundShade, bannerHidden, splitProfileGradients, fullProfileGradient, equipped, nameStyle,
                decoration: decoration && decoration.kind !== "file" ? cdnSources(decoration) : undefined } };
            s.peerCache.set(userId, cached);
        }
        const missing = FULL_LOOK_SLOTS.filter(slot => lookHasFile(look, slot) && !cached!.look[slot]);
        cached.complete = !missing.length;
        for (const slot of missing) imageJobs.push({ entry, slot });
    }
    refreshPeerSources(s);
    // Keep requests bounded even when all other members publish a new image at once.
    const signal = AbortSignal.any([s.cancel.signal, AbortSignal.timeout(REQUEST_MS)]);
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(4, imageJobs.length) }, async () => {
        while (cursor < imageJobs.length && !signal.aborted && active(s)) {
            const { entry, slot } = imageJobs[cursor++];
            try {
                const sources = await fetchFile(s, entry, slot, signal, version);
                const cached = s.peerCache.get(entry.userId);
                if (sources && active(s) && cached?.revision === entry.revision) {
                    cached.look = { ...cached.look, [slot]: sources };
                    refreshPeerSources(s);
                }
            } catch {
                // A failed download should not hide other peers. Retry on the next snapshot.
            }
        }
    }));
}

async function withdraw(config: RelayConfig, signal?: AbortSignal) {
    const response = await request(config, "/v1/me/clear", "POST", { signal });
    return response.ok;
}

function localSnapshot() {
    return [getActive(), getAppearance()?.saved, getOwnItems(), getOwnStyle()] as const;
}

function selectionAsset(selection: Selection, sources: ImageSources): AssetLook | undefined {
    if (selection.kind === "decor") return parseAssetLook({ kind: "decor", hash: selection.hash, animated: selection.animated });
    if (selection.kind === "discord") return parseAssetLook({
        kind: "discord",
        reference: selection.references.find(ref => getDiscordImageSources(ref).staticUrl === sources.staticUrl),
        animated: !!sources.animatedUrl
    });
}
async function validatedImage(file: Blob) {
    const { image } = await readCustomDecoration(file);
    checkRelayAnimation(new Uint8Array(await image.arrayBuffer()));
    return image;
}
async function galleryFile(url: string, signal: AbortSignal) {
    const bridge = httpBridge();
    let file: Blob;
    if (bridge?.fetchGalleryImage) {
        const buffer = await bridge.fetchGalleryImage(url);
        file = new Blob([buffer], { type: /\.webp$/i.test(url) ? "image/webp" : "" });
    } else {
        const response = await fetch(url, {
            signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_MS)]),
            redirect: "error", credentials: "omit", referrerPolicy: "no-referrer"
        });
        if (!response.ok) throw new Error("Gallery image unavailable.");
        file = await limitedBody(response, MAX_IMAGE_BYTES);
    }
    return validatedImage(await readProfileImage(file));
}

async function sharedGalleryFile(s: Session, url: string) {
    const gallery = s.gallery ??= { url, retryAt: 0, failures: 0 };
    if (gallery.file || Date.now() < gallery.retryAt) return gallery.file;
    try {
        gallery.file = await galleryFile(url, s.cancel.signal);
    } catch {
        s.cancel.signal.throwIfAborted();
        gallery.retryAt = Date.now() + Math.min(RELAY_LEASE_MS * 8, GALLERY_RETRY_MS * 2 ** Math.min(gallery.failures++, 5));
    }
    return gallery.file;
}

async function shareImage(file: Blob | undefined, label: string, skipped: string[]) {
    if (!file) return;
    try { return await validatedImage(file); }
    catch { skipped.push(label); }
}

function shareWearables(items: FullLook["equipped"], skipped: string[]) {
    const equipped: NonNullable<FullLook["equipped"]> = {};
    for (const type of [1, 2, 3] as const) {
        if (!items?.[type]) continue;
        const item = parseFullLook({ equipped: { [type]: items[type] } })?.equipped?.[type];
        if (item) equipped[type] = item;
        else skipped.push(wearableLabels[type].toLowerCase());
    }
    if (Object.keys(equipped).length) return equipped;
}

let applyDepth = 0;
export async function publishAfterApply<T>(work: () => Promise<T>): Promise<T> {
    applyDepth++;
    try {
        return await work();
    } finally {
        if (--applyDepth === 0 && session?.config.share) schedule(session, 0);
    }
}

async function publish(s: Session) {
    if (!s.config.share || applyDepth) return;
    const local = localSnapshot();
    const [activeDecoration, appearance, equipped, nameStyle] = local;
    const selection = activeDecoration?.selection;
    const variants = !!(appearance?.bannerHidden || appearance?.splitProfileGradients);
    const extended = !!(appearance?.background || appearance?.gradient);
    const hasExtra = !!(appearance?.avatar || appearance?.banner || appearance?.colors || extended || variants || nameStyle || Object.keys(equipped ?? {}).length);
    if (selection?.kind !== "gallery" || s.gallery?.url !== selection.url) s.gallery = undefined;
    if (!selection && !hasExtra || s.relayVersion === 1 && (!selection || selection.kind === "gallery")) {
        if (s.attempted) {
            if (!await withdraw(s.config, s.cancel.signal)) throw new Error("Couldn't clear the shared look.");
            s.published = undefined;
            s.attempted = false;
        }
        s.unshared = undefined;
        return;
    }
    const sameLook = s.published?.local.every((value, index) => value === local[index]);
    const galleryRecovered = sameLook && selection?.kind === "gallery" && !s.published?.galleryShared &&
        await sharedGalleryFile(s, selection.url);
    if (sameLook && !galleryRecovered && s.published) {
        const response = await request(s.config, "/v1/me/" + s.published.revision, "POST", { signal: s.cancel.signal });
        if (response.ok) return;
        if (response.status !== 404) throw new Error("Couldn't refresh the shared look.");
        s.published = undefined;
    }

    const skipped: string[] = [];
    const files: Partial<Record<LookSlot, Blob>> = {};
    let decoration: PublishedLook["look"] | undefined;
    if (selection && activeDecoration) {
        if (selection.kind === "local") files.decoration = await shareImage(selection.image, "avatar decoration", skipped);
        else if (selection.kind === "gallery") {
            files.decoration = await sharedGalleryFile(s, selection.url);
            if (!files.decoration) skipped.push("gallery decoration");
        } else {
            decoration = selectionAsset(selection, activeDecoration.sources);
            if (!decoration) skipped.push("avatar decoration");
        }
        if (files.decoration) decoration = { kind: "file" };
    }
    if (!active(s)) return;
    const send = async (path: string, body: Blob | string, type: string) => {
        s.cancel.signal.throwIfAborted();
        s.attempted = true;
        const upload = s.upload = request(s.config, path, "POST", { signal: s.cancel.signal, body, type });
        try { return await upload; }
        finally { if (s.upload === upload) s.upload = undefined; }
    };
    let response: Response | undefined;
    if (s.relayVersion !== 1 && (hasExtra || selection?.kind === "gallery")) {
        const avatar = await shareImage(appearance?.avatar, "avatar picture", skipped);
        const banner = await shareImage(appearance?.banner, "banner", skipped);
        const background = s.relayVersion === 2 ? undefined : await shareImage(appearance?.background, "profile background", skipped);
        if (avatar) files.avatar = avatar;
        if (banner) files.banner = banner;
        const base = { decoration, avatar: avatar ? true : undefined, banner: banner ? true : undefined,
            colors: appearance?.colors, equipped: shareWearables(equipped, skipped), nameStyle };
        const target = variants ? RELAY_LOOK_VERSION : extended ? 3 : 2;
        for (let version = Math.min(target, s.relayVersion ?? RELAY_LOOK_VERSION); version >= 2; version--) {
            if (version >= 3 && background) files.background = background;
            else delete files.background;
            const input = {
                ...base,
                ...(version >= 3 ? { gradient: appearance?.gradient, background: files.background ? true : undefined,
                    backgroundShade: files.background ? appearance?.backgroundShade : undefined } : {}),
                ...(version >= 4 ? { bannerHidden: appearance?.bannerHidden, splitProfileGradients: appearance?.splitProfileGradients,
                    fullProfileGradient: appearance?.fullProfileGradient } : {})
            };
            const hasBase = decoration || base.avatar || base.banner || base.colors || base.nameStyle || base.equipped;
            if (!(hasBase || version >= 3 && (files.background || appearance?.gradient) || version >= 4 && variants)) continue;
            const look = parseFullLook(input);
            if (!look) throw new Error("Invalid shared profile surface.");
            if (!active(s)) return;
            response = await send("/v" + version + "/me", packLook(look, files), "application/octet-stream");
            if (response.status !== 404) break;
            s.relayVersion = version - 1;
            s.nextVersionProbe = Date.now() + RELAY_LEASE_MS;
            response = undefined;
        }
    }
    if (!response) {
        if (selection?.kind === "gallery" || !decoration) {
            if (s.attempted && !await withdraw(s.config, s.cancel.signal)) throw new Error("Couldn't clear the shared look.");
            s.attempted = false;
            s.published = undefined;
            s.unshared = skipped;
            return;
        }
        response = files.decoration ? await send("/v1/me", files.decoration, "application/octet-stream")
            : await send("/v1/me", JSON.stringify(decoration), "application/json");
    }
    if (!response.ok) throw new Error("Relay rejected the look.");
    const { revision } = JSON.parse(await (await limitedBody(response, 2048)).text());
    if (typeof revision !== "string" || !relayRevision.test(revision)) throw new Error("Invalid relay revision.");
    s.published = { local, revision, galleryShared: selection?.kind === "gallery" && !!files.decoration };
    s.unshared = skipped;
}

async function cycle(s: Session) {
    let detail: string | undefined;
    try {
        await publish(s);
    } catch {
        if (active(s)) {
            // Don't keep showing the previous decoration after an unsupported or failed change.
            if (!s.published?.local.every((value, index) => value === localSnapshot()[index]) && s.attempted) {
                try {
                    if (await withdraw(s.config, s.cancel.signal)) s.attempted = false;
                } catch { }
                s.published = undefined;
            }
            detail = "Couldn't share this look. It still works locally.";
        }
    }
    if (!active(s)) return;
    try {
        await receive(s);
    } catch (error) {
        if (Date.now() - s.lastSnapshot >= RELAY_LEASE_MS) {
            s.peerCache.clear();
            refreshPeerSources(s);
        }
        detail = error instanceof Error && error.message === "Relay key rejected."
            ? s.config.auth === "discord" ? "Relay session expired. Disconnect and verify again to reconnect."
                : "Relay key rejected. Ask the host for an active key."
            : "Can't reach the relay. Retrying…";
    }
    if (active(s)) {

        setStatus({ origin: s.config.origin, share: s.config.share, peers: s.peerCache.size,
            detail: detail ?? (s.relayVersion === 1 ? "Update the relay to share your whole look." :
                s.config.share && s.relayVersion !== undefined &&
                    (s.relayVersion < 4 && (getAppearance()?.saved.bannerHidden || getAppearance()?.saved.splitProfileGradients) ||
                        s.relayVersion < 3 && (getAppearance()?.saved.gradient || getAppearance()?.saved.background))
                    ? "Update the relay to share the latest profile appearance settings." :
                s.unshared?.length ? "Not shared: " + s.unshared.join(", ") + "." +
                    (s.unshared.includes("gallery decoration") ? " Gallery artwork will retry automatically." : "") : undefined) });
    }
}

function schedule(s: Session, delay: number) {
    if (!active(s)) return;
    if (s.busy) {
        s.dirty = true;
        return;
    }
    clearTimeout(s.timer);
    s.timer = setTimeout(() => {
        if (!active(s)) return;
        s.dirty = false;
        s.busy = cycle(s).finally(() => {
            s.busy = undefined;
            schedule(s, s.dirty ? 300 : POLL_MS);
        });
    }, delay);
}

export function clearRelaySession() {
    loadSequence++;
    if (session) {
        clearTimeout(session.timer);
        session.unsubscribe();
        session.cancel.abort();
        session = undefined;
    }
    setPeerSources(new Map());
    setPeerLooks(new Map());
    setStatus(idle);
}

function startRelay(userId: string, config: RelayConfig) {
    clearRelaySession();
    const changed = () => { if (config.share) schedule(s, 300); };
    const subscriptions = [subscribeActive(changed), subscribeAppearance(changed), subscribeWearables(changed), subscribeNameStyle(changed)];
    const s: Session = {
        userId, config, cancel: new AbortController(), peerCache: new Map(), attempted: config.share, lastSnapshot: 0,
        unsubscribe: () => { for (const unsubscribe of subscriptions) unsubscribe(); }
    };
    session = s;
    setStatus({ origin: config.origin, share: config.share, detail: "Connecting…" });
    schedule(s, 0);
}

export async function loadRelay() {
    const id = currentUserId();
    if (!id || !isEnabled()) return;
    if (session && session.userId !== id) clearRelaySession();
    const ticket = ++loadSequence;
    try {
        const config = await DataStore.get<RelayConfig>(configKey(id));
        if (ticket !== loadSequence || currentUserId() !== id || !isEnabled() || session?.userId === id) return;
        if (!config) {
            const addressHint = await DataStore.get<string>(addressKey(id));
            if (ticket === loadSequence && addressHint && relayOrigin(addressHint) === addressHint) setStatus({ addressHint });
            return;
        }
        if (relayOrigin(config.origin) !== config.origin || relayKey.exec(config.key)?.[1] !== id ||
            typeof config.share !== "boolean" || pendingRestart.has(id) ||
            needsHttpBridge(config.origin) && !config.signingKey) return;
        startRelay(id, config);
    } catch {
        if (ticket === loadSequence) setStatus({ detail: "Couldn't load your relay settings." });
    }
}

async function prepareConnection(address: string) {
    const id = currentUserId();
    const origin = relayOrigin(address);
    if (!id || !isEnabled()) throw new Error("Sign in to Discord first.");
    if (!origin) throw new Error("Enter a relay address. For HTTP, use http:// followed by the host or IP and port.");
    if (session) throw new Error("Disconnect from the current relay first.");
    if (pendingRestart.has(id)) return;
    const useHttpBridge = needsHttpBridge(origin);
    if (IS_WEB && useHttpBridge) throw new Error("Remote HTTP relays require the desktop build of this plugin.");
    if (!IS_WEB && useHttpBridge && !httpBridge()?.requestHttpRelay) throw new Error("Restart Vesktop with the full plugin build to use an HTTP relay.");
    if (!IS_WEB && !await VencordNative.csp.isDomainAllowed(origin, ["connect-src"])) {
        const result = await VencordNative.csp.requestAddOverride(origin, ["connect-src"], "Local Wardrobe Sync");
        if (result !== "ok") throw new Error("Relay connection permission wasn't granted.");
        if (currentUserId() !== id || !isEnabled()) return;
        await DataStore.set(addressKey(id), origin);
        if (useHttpBridge) return { id, origin };
        pendingRestart.add(id);
        setStatus({ addressHint: origin, detail: "Fully restart Vesktop, then select Connect again." });
        return;
    }
    return { id, origin };
}

export async function inspectRelay(address: string) {
    const details = await prepareConnection(address);
    if (!details) return;
    const response = await request(details, "/v1/info", "GET");
    if (response.status === 404) throw new Error("No compatible relay found. Check the address and update the relay if needed.");
    if (!response.ok) throw new Error("The relay is unavailable.");
    const { mode, writes, proofEpoch } = JSON.parse(await (await limitedBody(response, 2048)).text());
    if (mode === "discord" || mode === "key") {
        if (writes !== "post") throw new Error("This relay is out of date. Ask its host to install the latest version.");
        if (needsHttpBridge(details.origin) && (mode !== "discord" || !relayProofEpoch.test(proofEpoch ?? ""))) {
            throw new Error("Public HTTP requires a relay with signed Discord verification enabled.");
        }
        if (typeof proofEpoch === "string" && relayProofEpoch.test(proofEpoch)) proofEpochs.set(details.origin, proofEpoch);
        return mode;
    }
    throw new Error("This address didn't respond as a decoration relay.");
}

async function finishConnection(id: string, config: RelayConfig, signal?: AbortSignal) {
    const response = await request(config, "/v1/looks", "GET", { signal });
    if (response.status === 401) throw new Error("The relay rejected the session.");
    if (response.status === 428) throw new Error("The relay requires a signed session. Reconnect and verify with Discord again.");
    if (!response.ok) throw new Error("The relay is unavailable.");
    parseRelaySnapshot(JSON.parse(await (await limitedBody(response, RELAY_SNAPSHOT_BYTES)).text()), id);
    if (signal?.aborted || currentUserId() !== id || !isEnabled() || session) return false;
    await DataStore.set(configKey(id), config);
    if (signal?.aborted || currentUserId() !== id || !isEnabled()) {
        await DataStore.update<RelayConfig | undefined>(configKey(id), saved => saved?.key === config.key ? undefined : saved);
        return false;
    }
    startRelay(id, config);
    return true;
}

export async function connectRelay(address: string, accessKey: string) {
    const id = currentUserId();
    const key = accessKey.trim();
    if (!id || relayKey.exec(key)?.[1] !== id) throw new Error("Enter the access key issued for your Discord user ID.");
    const details = await prepareConnection(address);
    if (!details || details.id !== id) return;
    if (needsHttpBridge(details.origin)) throw new Error("Use Discord verification for a public HTTP relay.");
    await finishConnection(id, { origin: details.origin, key, share: false });
}

export interface RelayPairing {
    id: string;
    origin: string;
    ticket: string;
    authorizeUrl: string;
    signingKey?: CryptoKey;
}

export function relayAuthorizationLink(origin: string, input: unknown) {
    if (typeof input !== "string" || input.length > 2000) return;
    try {
        const url = new URL(input);
        const params = url.searchParams;
        const expected = new Set(["client_id", "redirect_uri", "response_type", "scope", "state", "code_challenge", "code_challenge_method"]);
        if (url.origin !== "https://discord.com" || url.pathname !== "/oauth2/authorize" || url.username || url.password || url.hash ||
            params.size !== expected.size || [...params.keys()].some(key => !expected.delete(key)) || expected.size ||
            params.get("scope") !== "identify" || params.get("response_type") !== "code" ||
            params.get("redirect_uri") !== origin + "/oauth/discord/callback" || params.get("code_challenge_method") !== "S256" ||
            !/^[a-f0-9]{64}$/.test(params.get("state") ?? "") || !/^[a-zA-Z0-9_-]{43}$/.test(params.get("code_challenge") ?? "") ||
            !relayUserId.test(params.get("client_id") ?? "")) return;
        return url.href;
    } catch { }
}

export async function beginRelayVerification(address: string): Promise<RelayPairing | undefined> {
    const details = await prepareConnection(address);
    if (!details) return;
    const info = await request(details, "/v1/info", "GET");
    if (!info.ok) throw new Error("Couldn't identify the relay.");
    const { proofEpoch } = JSON.parse(await (await limitedBody(info, 2048)).text());
    const signed = typeof proofEpoch === "string" && relayProofEpoch.test(proofEpoch);
    if (signed) proofEpochs.set(details.origin, proofEpoch);
    else if (details.origin.startsWith("http://")) throw new Error("The HTTP relay doesn't support signed requests.");
    let signingKey: CryptoKey | undefined;
    let proofKey;
    if (signed) {
        const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
        signingKey = keys.privateKey;
        proofKey = relayPublicKey(await crypto.subtle.exportKey("jwk", keys.publicKey));
        if (!proofKey) throw new Error("Couldn't generate an HTTP relay signing key.");
    }
    const response = await request({ ...details, signingKey }, "/v1/auth/start", "POST", {
        type: "application/json", body: JSON.stringify({ userId: details.id, proofKey })
    });
    if (!response.ok) throw new Error("The relay couldn't start verification. Try again in a moment.");
    const { authorizeUrl, ticket } = JSON.parse(await (await limitedBody(response, 4096)).text());
    const link = relayAuthorizationLink(details.origin, authorizeUrl);
    if (!link || typeof ticket !== "string" || !/^[a-f0-9]{64}$/.test(ticket)) throw new Error("The relay returned an invalid Discord sign-in link.");
    return { ...details, authorizeUrl: link, ticket, signingKey };
}

export async function claimRelayVerification(pair: RelayPairing, signal: AbortSignal) {
    if (currentUserId() !== pair.id || session || !isEnabled() || signal.aborted) throw new Error("Start verification again from your current Discord account.");
    const response = await request({ origin: pair.origin, key: pair.ticket, signingKey: pair.signingKey }, "/v1/auth/claim", "POST", { signal });
    if (response.status === 202) return false;
    if (response.status === 403) throw new Error("Discord verification failed. Make sure your browser uses the same account as Vesktop.");
    if (response.status === 404) throw new Error("Verification expired. Connect again to get a new link.");
    if (!response.ok) throw new Error("The relay couldn't finish verification.");
    const { key } = JSON.parse(await (await limitedBody(response, 2048)).text());
    if (typeof key !== "string" || relayKey.exec(key)?.[1] !== pair.id) throw new Error("The verified Discord account doesn't match Vesktop.");
    return finishConnection(pair.id, { origin: pair.origin, key, share: false, auth: "discord", signingKey: pair.signingKey }, signal);
}

export async function changeRelaySharing(share: boolean) {
    const s = session;
    if (!s || !active(s)) throw new Error("Connect to the relay first.");
    if (s.config.share === share) return;
    const config = { ...s.config, share };
    await DataStore.set(configKey(s.userId), config);
    if (!active(s)) return;
    if (share) {
        startRelay(s.userId, config);
        return;
    }
    clearRelaySession();
    // A native upload may still be on the wire after the renderer aborts.
    await s.upload?.catch(() => {});
    let cleared = false;
    try { cleared = await withdraw(s.config); } catch { }
    if (currentUserId() !== s.userId || !isEnabled()) return;
    startRelay(s.userId, config);
    if (!cleared) return "Sharing is off. Your last shared look will expire on the relay within a minute.";
}

export async function disconnectRelay() {
    const id = currentUserId();
    if (!id) return;
    const s = session;
    await DataStore.del(configKey(id));
    pendingRestart.delete(id);
    if (currentUserId() === id) clearRelaySession();
    if (!s) return;
    await s.upload?.catch(() => {});
    if (s.config.auth === "discord") {
        try {
            if ((await request(s.config, "/v1/auth/logout", "POST")).ok) return;
        } catch { }
    }
    if (!s.config.share) return;
    try {
        if (await withdraw(s.config)) return;
    } catch { }
    return "Disconnected. Your last shared look will expire within a minute.";
}
