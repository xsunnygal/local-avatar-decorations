/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { React } from "@webpack/common";

import { MAX_IMAGE_BYTES, MAX_IMAGE_DIMENSION, readCustomDecoration } from "./assets";
import type { ImageSources } from "./assets";
import { isProfileColors } from "./relayProtocol";
import type { ProfileColors } from "./relayProtocol";
import { currentUserId, isEnabled, renderSources, urlFor } from "./state";
import type { Equipped } from "./wearables";
import type { LocalNameStyle } from "./nameStyles";

export type ProfileImageSlot = "avatar" | "banner";
export interface Appearance {
    avatar?: Blob;
    banner?: Blob;
    colors?: ProfileColors;
}
export interface PeerLook {
    revision: string;
    decoration?: ImageSources;
    avatar?: ImageSources;
    banner?: ImageSources;
    colors?: ProfileColors;
    equipped?: Equipped;
    nameStyle?: LocalNameStyle;
}
interface OwnAppearance {
    userId: string;
    saved: Appearance;
    avatar?: ImageSources;
    banner?: ImageSources;
}
let own: OwnAppearance | undefined;
let peers = new Map<string, PeerLook>();
let generation = 0;
let writes: Promise<unknown> = Promise.resolve();
const keyFor = (id: string) => "localAvatarDecorations:appearance:v1:" + id;
const ownListeners = new Set<() => void>();
const listeners = new Set<() => void>();

export function subscribeAppearance(listener: () => void) {
    ownListeners.add(listener);
    return () => { ownListeners.delete(listener); };
}
function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}
function publish(next?: OwnAppearance) {
    own = next;
    for (const listener of ownListeners) listener();
    for (const listener of listeners) listener();
}
export function setPeerLooks(next: Map<string, PeerLook>) {
    peers = next;
    for (const listener of listeners) listener();
}
export const getPeerLooks = () => peers;
export const getAppearance = () => isEnabled() && own?.userId === currentUserId() ? own : undefined;
export const useAppearance = () => React.useSyncExternalStore(subscribeAppearance, getAppearance);
export function usePeerLook(userId?: string) {
    return React.useSyncExternalStore(subscribe, () =>
        isEnabled() && userId && userId !== currentUserId() ? peers.get(userId) : undefined);
}
function getLook(userId?: string) {
    return userId && isEnabled() ? userId === currentUserId() ? getAppearance() : peers.get(userId) : undefined;
}
export function useProfileImage(userId: string | undefined, slot: ProfileImageSlot, canAnimate: boolean) {
    const sources = React.useSyncExternalStore(subscribe, () => getLook(userId)?.[slot]);
    return sources ? urlFor(sources, canAnimate) : undefined;
}

export function useProfileAvatar(user: { id?: string; } | undefined, preview: unknown, canAnimate: boolean, native?: string) {
    return useProfileImage(preview === undefined ? user?.id : undefined, "avatar", canAnimate) ?? native;
}
export function getProfileAvatar(user: { id?: string; } | undefined, canAnimate: boolean, native?: string) {
    const sources = getLook(user?.id)?.avatar;
    return sources ? urlFor(sources, canAnimate) : native;
}
export function useProfileBanner(profile: { userId?: string; } | undefined, preview: unknown, canAnimate: boolean, native?: string | null) {
    return useProfileImage(preview === undefined ? profile?.userId : undefined, "banner", canAnimate) ?? native;
}

async function sources(image?: Blob) {
    return image ? renderSources({ version: 1, kind: "local", filename: "profile-image", image }, true) : undefined;
}

export async function readProfileImage(file: Blob) {
    if (file.type !== "image/jpeg" && file.type !== "image/webp") return (await readCustomDecoration(file)).image;
    // Convert JPGs to the same validated format used by the relay. GIF/APNG never go through canvas.
    if (file.size > MAX_IMAGE_BYTES) throw new Error("Choose an image under 2 MiB.");
    const bitmap = await createImageBitmap(file);
    try {
        const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
        if (!png) throw new Error("Couldn't convert that image.");
        return (await readCustomDecoration(png)).image;
    } finally { bitmap.close(); }
}

export function clearAppearance() {
    generation++;
    publish();
}
export async function loadAppearance() {
    const ticket = ++generation;
    const id = currentUserId();
    if (id !== own?.userId) publish();
    if (!id || !isEnabled()) return;
    try {
        await writes;
        const saved = await DataStore.get<Appearance>(keyFor(id)) ?? {};
        if (!isProfileColors(saved.colors)) delete saved.colors;
        const [avatar, banner] = await Promise.all([
            sources(saved.avatar).catch(() => { delete saved.avatar; return undefined; }),
            sources(saved.banner).catch(() => { delete saved.banner; return undefined; })
        ]);
        if (ticket === generation && id === currentUserId() && isEnabled()) publish({ userId: id, saved, avatar, banner });
    } catch (error) {
        console.warn("[LocalAvatarDecorations]", error);
    }
}
export function setAppearance(id: string, changes: Appearance) {
    const ticket = generation;
    const isCurrent = () => ticket === generation && id === currentUserId() && isEnabled();
    const job = writes.then(async () => {
        if (!isCurrent()) return false;
        const old = own?.userId === id ? own : undefined;
        const saved = { ...old?.saved, ...changes };
        if (saved.colors && !isProfileColors(saved.colors)) throw new Error("Invalid profile colors.");
        const [avatar, banner] = await Promise.all([
            saved.avatar === old?.saved.avatar ? old?.avatar : sources(saved.avatar),
            saved.banner === old?.saved.banner ? old?.banner : sources(saved.banner)
        ]);
        if (!isCurrent()) return false;
        await DataStore.set(keyFor(id), saved);
        if (!isCurrent()) return false;
        publish({ userId: id, saved, avatar, banner });
        return true;
    });
    writes = job.catch(() => {});
    return job;
}
