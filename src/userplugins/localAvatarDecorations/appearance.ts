/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { AccessibilityStore, React } from "@webpack/common";

import { MAX_IMAGE_BYTES, MAX_IMAGE_DIMENSION, readCustomDecoration } from "./assets";
import type { ImageSources } from "./assets";
import { notifyLookListeners, queueLookWrite } from "./lookWrites";
import type { PreparedLookWrite } from "./lookWrites";
import { gradientForSurface, profileSurfaceStyle } from "./profileSurface";
import { gradientColors, isBackgroundShade, isProfileColors, parseProfileGradient } from "./relayProtocol";
import type { ProfileColors, ProfileGradient, ProfileVariants } from "./relayProtocol";
import { currentUserId, isEnabled, renderSources, urlFor } from "./state";
import type { Equipped } from "./wearables";
import type { LocalNameStyle } from "./nameStyles";

const profileImageSlots = ["avatar", "banner", "background"] as const;
export type ProfileImageSlot = typeof profileImageSlots[number];
export interface Appearance extends ProfileVariants {
    avatar?: Blob;
    banner?: Blob;
    background?: Blob;
    backgroundShade?: number;
    gradient?: ProfileGradient;
    colors?: ProfileColors;
}
export const clearedAppearance: Appearance = {
    avatar: undefined, banner: undefined, background: undefined, colors: undefined, gradient: undefined, backgroundShade: undefined,
    bannerHidden: undefined, splitProfileGradients: undefined, fullProfileGradient: undefined
};
export interface PeerLook extends ProfileVariants {
    revision: string;
    gradient?: ProfileGradient;
    backgroundShade?: number;
    decoration?: ImageSources;
    avatar?: ImageSources;
    banner?: ImageSources;
    background?: ImageSources;
    colors?: ProfileColors;
    equipped?: Equipped;
    nameStyle?: LocalNameStyle;
}
interface OwnAppearance {
    userId: string;
    saved: Appearance;
    avatar?: ImageSources;
    banner?: ImageSources;
    background?: ImageSources;
}
let own: OwnAppearance | undefined;
let peers = new Map<string, PeerLook>();
let generation = 0;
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
    notifyLookListeners(ownListeners);
    notifyLookListeners(listeners);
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
let nativeAvatarDepth = 0;
export function getNativeAvatar<T>(getUrl: () => T): T {
    nativeAvatarDepth++;
    try { return getUrl(); }
    finally { nativeAvatarDepth--; }
}

export function getProfileAvatar(user: { id?: string; } | undefined, canAnimate: boolean, native?: string) {
    if (nativeAvatarDepth) return native;
    const sources = getLook(user?.id)?.avatar;
    return sources ? urlFor(sources, canAnimate) : native;
}
export function useProfileBanner(profile: { userId?: string; } | undefined, preview: unknown, canAnimate: boolean, native?: string | null) {
    const userId = preview === undefined ? profile?.userId : undefined;
    const hidden = useBannerHidden(userId);
    const image = useProfileImage(userId, "banner", canAnimate);
    return hidden ? null : image ?? native;
}

export async function loadProfileImageSources(image?: Blob) {
    return image ? renderSources({ version: 1, kind: "local", filename: "profile-image", image }, true) : undefined;
}

function getAppearanceOptions(userId?: string) {
    const look = getLook(userId);
    return look && ("saved" in look ? look.saved : look);
}

export function useBannerHidden(userId?: string) {
    return React.useSyncExternalStore(subscribe, () => getAppearanceOptions(userId)?.bannerHidden === true);
}

export function useProfileSurfaceProps(userId?: string, pendingColors?: unknown, themeClass?: string) {
    const appearance = React.useSyncExternalStore(subscribe, () => getAppearanceOptions(userId));
    const background = useProfileImage(userId, "background", !AccessibilityStore?.useReducedMotion);
    const full = themeClass?.split(/\s+/).some(name => name === "user-profile-modal-v2" || name === "user-profile-modal") ?? false;
    const gradient = pendingColors === undefined ? gradientForSurface(appearance, full) : undefined;
    const shade = appearance?.backgroundShade;
    const hidden = appearance?.bannerHidden === true;
    const neutralFull = full && appearance?.splitProfileGradients && !gradient && pendingColors === undefined;
    const sharedSurface = full && !appearance?.splitProfileGradients && pendingColors === undefined && !!(gradient || background);
    return React.useMemo(() => {
        const style = profileSurfaceStyle(gradient, background, shade) ??
            (neutralFull ? { backgroundImage: "none", backgroundColor: "var(--background-surface-high)" } : undefined);
        return {
            style,
            "data-vc-lad-painted": style ? "" : undefined,
            "data-vc-lad-shared-surface": sharedSurface ? "" : undefined,
            "data-vc-lad-hide-banner": hidden ? "" : undefined
        };
    }, [gradient, background, shade, hidden, neutralFull, sharedSurface]);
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
    const isCurrent = () => ticket === generation && id === currentUserId() && isEnabled();
    await queueLookWrite(async () => {
        if (!isCurrent()) return;
        const saved = await DataStore.get<Appearance>(keyFor(id)) ?? {};
        saved.gradient = parseProfileGradient(saved.gradient);
        if (saved.gradient) saved.colors = gradientColors(saved.gradient);
        if (saved.bannerHidden !== true) delete saved.bannerHidden;
        if (saved.splitProfileGradients !== true) delete saved.splitProfileGradients;
        saved.fullProfileGradient = saved.splitProfileGradients ? parseProfileGradient(saved.fullProfileGradient) : undefined;
        if (!isProfileColors(saved.colors)) delete saved.colors;
        const loaded = await readMedia(saved, undefined, true);
        if (!saved.background || !isBackgroundShade(saved.backgroundShade)) delete saved.backgroundShade;
        if (isCurrent()) publish({ userId: id, saved, ...loaded });
    }).catch(error => { console.warn("[LocalAvatarDecorations]", error); });
}

const mediaLabels: Record<ProfileImageSlot, string> = { avatar: "avatar picture", banner: "banner", background: "profile background" };

async function readMedia(saved: Appearance, old?: OwnAppearance, restoring = false, skipped?: string[]) {
    const loaded: Partial<Record<ProfileImageSlot, ImageSources>> = {};
    await Promise.all(profileImageSlots.map(async slot => {
        try {
            loaded[slot] = saved[slot] === old?.saved[slot] ? old?.[slot] : await loadProfileImageSources(saved[slot]);
        } catch (error) {
            if (!restoring && !skipped) throw error;
            if (skipped) {
                skipped.push(mediaLabels[slot]);
                saved[slot] = old?.saved[slot];
                loaded[slot] = old?.[slot];
                if (slot === "background") saved.backgroundShade = old?.saved.backgroundShade;
                if (slot === "banner") saved.bannerHidden = old?.saved.bannerHidden;
            } else delete saved[slot];
        }
    }));
    return loaded;
}

export async function prepareAppearanceWrite(id: string, changes: Appearance, skipped?: string[]): Promise<PreparedLookWrite> {
    const old = own?.userId === id ? own : undefined;
    const saved = { ...old?.saved, ...changes };
    if (saved.colors && !isProfileColors(saved.colors)) throw new Error("Invalid profile colors.");
    if (saved.gradient) {
        const gradient = parseProfileGradient(saved.gradient);
        if (!gradient) throw new Error("Invalid profile gradient.");
        saved.gradient = gradient;
        saved.colors = gradientColors(gradient);
    }
    if (saved.fullProfileGradient && saved.splitProfileGradients) {
        saved.fullProfileGradient = parseProfileGradient(saved.fullProfileGradient);
        if (!saved.fullProfileGradient) throw new Error("Invalid full profile gradient.");
    } else delete saved.fullProfileGradient;
    if (saved.background && saved.backgroundShade !== undefined && !isBackgroundShade(saved.backgroundShade)) {
        throw new Error("Invalid background dimming.");
    }
    const loaded = await readMedia(saved, old, false, skipped);
    if (!saved.background) delete saved.backgroundShade;
    return { entry: [keyFor(id), saved], publish: () => publish({ userId: id, saved, ...loaded }) };
}

export function setAppearance(id: string, changes: Appearance) {
    const ticket = generation;
    const isCurrent = () => ticket === generation && id === currentUserId() && isEnabled();
    return queueLookWrite(async () => {
        if (!isCurrent()) return false;
        const prepared = await prepareAppearanceWrite(id, changes);
        if (!isCurrent()) return false;
        await DataStore.set(...prepared.entry);
        if (!isCurrent()) return false;
        prepared.publish();
        return true;
    });
}
