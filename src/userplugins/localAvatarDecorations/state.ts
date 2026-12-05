/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { React, UserStore } from "@webpack/common";

import { avatarEntry, getDiscordImageSources, MAX_IMAGE_DIMENSION, parseGalleryDecoration, readCustomDecoration, referenceLabel } from "./assets";
import type { DiscordReference, ImageSources, Selection } from "./assets";
import { getDecorImageSources } from "./decor";
import { recordRecent } from "./history";
import { notifyLookListeners, pendingLookWrites, queueLookWrite } from "./lookWrites";
import type { PreparedLookWrite } from "./lookWrites";

const storageKey = (userId: string) => "localAvatarDecorations:v1:" + userId;
const listeners = new Set<() => void>();
const peerListeners = new Set<() => void>();
let peerSources = new Map<string, ImageSources>();

interface Active {
    userId: string;
    label: string;
    sources: ImageSources;
    references: readonly DiscordReference[];
    selection: Selection;
}

let active: Active | undefined;
let generation = 0;
let latestRequest = 0;
let enabled = false;

export function currentUserId() {
    try {
        return UserStore.getCurrentUser()?.id;
    } catch {
        return;
    }
}

export function isEnabled() {
    return enabled;
}

function notify(next?: Active) {
    active = next;
    notifyLookListeners(listeners);
}

export function subscribeActive(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

const emptySnapshot = () => undefined;
export const getActive = () => {
    return enabled && active?.userId === currentUserId() ? active : undefined;
};

export function useActive() {
    return React.useSyncExternalStore(subscribeActive, getActive);
}

function subscribePeers(listener: () => void) {
    peerListeners.add(listener);
    return () => { peerListeners.delete(listener); };
}

export function setPeerSources(next: Map<string, ImageSources>) {
    if (peerSources.size === next.size && [...next].every(([id, sources]) => peerSources.get(id) === sources)) return;
    peerSources = next;
    for (const listener of peerListeners) listener();
}

export function useAvatarSources(user?: { id?: string; } | null) {
    const id = user?.id;
    const isSelf = id != null && id === currentUserId();
    return React.useSyncExternalStore(isSelf ? subscribeActive : id ? subscribePeers : noopSubscribe,
        isSelf ? () => getActive()?.sources : id ? () => peerSources.get(id) : emptySnapshot);
}

const noopSubscribe = () => () => {};

export function urlFor(sources: ImageSources, canAnimate: boolean) {
    return canAnimate && sources.animatedUrl ? sources.animatedUrl : sources.staticUrl;
}

export function useAvatarUrl(user: { id?: string; } | null | undefined, override: unknown,
    canAnimate: boolean, nativeUrl?: string | null) {
    const local = useAvatarSources(user);
    return override === undefined && local ? urlFor(local, canAnimate) : nativeUrl;
}

export function useAccountUrl(user?: { id?: string; } | null, nativeUrl?: string | null) {
    return useAvatarSources(user)?.staticUrl ?? nativeUrl;
}

function loadImage(url: string): Promise<boolean> {
    return new Promise(resolve => {
        const image = new Image();
        const finish = (ok: boolean) => {
            clearTimeout(timer);
            image.onload = image.onerror = null;
            if (!ok) image.removeAttribute("src");
            resolve(ok);
        };
        const timer = setTimeout(() => finish(false), 8000);
        image.onload = () => finish(image.naturalWidth > 0);
        image.onerror = () => finish(false);
        image.src = url;
    });
}

function asImageUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(new Error("Couldn't read that image."));
        reader.readAsDataURL(blob);
    });
}

async function gifPosterUrl(gif: Blob) {
    let bitmap: ImageBitmap | undefined;
    try {
        // createImageBitmap takes the first frame of an animated GIF.
        bitmap = await createImageBitmap(gif);
        const { width, height } = bitmap;
        if (!width || !height || width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) throw new Error("Invalid dimensions");
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Can't create a canvas context");
        context.drawImage(bitmap, 0, 0);
        const poster = canvas.toDataURL("image/png");
        if (!poster.startsWith("data:image/png;base64,")) throw new Error("Can't encode the first frame");
        return poster;
    } catch {
        throw new Error("Discord couldn't decode that GIF.");
    } finally {
        bitmap?.close();
    }
}

export async function renderSources(selection: Selection, checkImages: boolean): Promise<ImageSources> {
    if (selection.kind === "local") {
        const { image, poster } = await readCustomDecoration(selection.image);
        if (image.type === "image/gif") {
            const [staticUrl, animatedUrl] = await Promise.all([gifPosterUrl(image), asImageUrl(image)]);
            return { staticUrl, animatedUrl };
        }
        const imageUrl = await asImageUrl(image);
        const staticUrl = poster ? await asImageUrl(poster) : imageUrl;
        if (checkImages && !(await loadImage(imageUrl))) throw new Error("Discord couldn't decode that PNG.");
        return { staticUrl, animatedUrl: poster ? imageUrl : undefined };
    }

    if (selection.kind === "decor") {
        const sources = getDecorImageSources(selection);
        if (checkImages && !(await loadImage(sources.staticUrl))) throw new Error("This Decor artwork couldn't be loaded.");
        return sources;
    }

    if (selection.kind === "gallery") {
        const link = parseGalleryDecoration(selection.url);
        if (!link || checkImages && !(await loadImage(link.url))) {
            throw new Error("Couldn't load this gallery image. Try copying its direct image address or importing a PNG.");
        }
        return { staticUrl: link.url };
    }

    const candidates = selection.references.map(getDiscordImageSources);
    // Try both CDN formats when taking an existing Discord decoration.
    const probes = candidates.map(async ({ staticUrl, animatedUrl }) => {
        const [staticOk, animatedOk] = await Promise.all([
            loadImage(staticUrl),
            animatedUrl ? loadImage(animatedUrl) : Promise.resolve(false)
        ]);
        if (staticOk) return { staticUrl, animatedUrl: animatedOk ? animatedUrl : undefined };
    });
    for (const probe of probes) {
        const found = await probe;
        if (found) return found;
    }
    throw new Error("Couldn't load that Discord decoration. Try another CDN URL, SKU, or asset hash.");
}

function makeActive(userId: string, selection: Selection, sources: ImageSources): Active {
    return {
        userId,
        label: selection.kind === "local" ? selection.filename
            : selection.kind === "discord" ? selection.label || referenceLabel(selection.references[0]) : selection.label,
        sources,
        selection,
        references: selection.kind === "discord" ? selection.references : []
    };
}

export async function loadCurrent() {
    const ticket = ++generation;
    const userId = currentUserId();
    if (!userId || active?.userId !== userId) notify();
    if (!enabled || !userId) return;

    try {
        await pendingLookWrites();
        const saved = await DataStore.get<{ selection: Selection; }>(storageKey(userId));
        if (ticket !== generation || userId !== currentUserId()) return;
        if (!saved || saved.selection.version !== 1) {
            notify();
            return;
        }
        const { selection } = saved;
        // CDN URLs are derived from the validated reference. Local images stay as binary on disk.
        const sources = await renderSources(selection, selection.kind === "discord");
        if (ticket === generation && userId === currentUserId()) notify(makeActive(userId, selection, sources));
    } catch (error) {
        if (ticket === generation) console.warn("[LocalAvatarDecorations]", error);
    }
}

export function start() {
    enabled = true;
    void loadCurrent();
}

export const getLookGeneration = () => generation;

export function clearSession() {
    ++generation;
    notify();
}

export function stop() {
    enabled = false;
    clearSession();
}

function publishSelection(next?: Active) {
    notify(next);
    if (next) {
        const thumbnail = next.sources.staticUrl.length < 128_000 ? next.sources.staticUrl : undefined;
        void recordRecent(next.userId, avatarEntry(next.selection, next.label, thumbnail));
    }
}

export async function prepareSelectionWrite(userId: string, selection?: Selection): Promise<PreparedLookWrite> {
    const next = selection && makeActive(userId, selection, await renderSources(selection, true));
    return {
        entry: [storageKey(userId), selection ? { selection } : null],
        publish: () => { ++generation; publishSelection(next); }
    };
}

export async function setSelection(userId: string, selection?: Selection) {
    if (!enabled || userId !== currentUserId()) return false;
    const request = ++latestRequest;
    const scope = generation;
    const sources = selection ? await renderSources(selection, true) : undefined;
    const isCurrent = () => request === latestRequest && scope === generation && enabled && userId === currentUserId();
    if (!isCurrent()) return false;
    return queueLookWrite(async () => {
        if (!isCurrent()) return false;
        if (selection) await DataStore.set(storageKey(userId), { selection });
        else await DataStore.del(storageKey(userId));
        if (!isCurrent()) return false;
        ++generation;
        publishSelection(selection && sources ? makeActive(userId, selection, sources) : undefined);
        return true;
    });
}
