/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { React } from "@webpack/common";

import { getPeerLooks, setAppearance, useAppearance, usePeerLook } from "./appearance";
import type { Appearance } from "./appearance";
import { isNativeWearable, NAMEPLATE, nativeEntry, PROFILE_EFFECT, PROFILE_FRAME } from "./assets";
import type { NativeType, NativeWearable, Selection } from "./assets";
import { recordRecent } from "./history";
import { setLocalNameStyle } from "./nameStyles";
import type { LocalNameStyle } from "./nameStyles";
import { currentUserId, isEnabled, setSelection, urlFor } from "./state";

export type Equipped = Partial<Record<NativeType, NativeWearable>>;
export interface LocalLook {
    avatar?: Selection;
    equipped: Equipped;
    nameStyle?: LocalNameStyle;
    appearance?: Appearance;
}
const keyFor = (id: string) => "localAvatarDecorations:wearables:v1:" + id;
const subscribers = new Set<() => void>();
let snapshot: { userId: string; items: Equipped; } | undefined;
let generation = 0;
let writes: Promise<unknown> = Promise.resolve();

function publish(next?: typeof snapshot) {
    snapshot = next;
    for (const listener of subscribers) listener();
}

export function subscribeWearables(listener: () => void) {
    subscribers.add(listener);
    return () => { subscribers.delete(listener); };
}

const empty = () => undefined;
const noopSubscribe = () => () => {};
export const getOwnItems = () => isEnabled() && snapshot?.userId === currentUserId() ? snapshot?.items : undefined;

export function useEquipped(userId: string | undefined) {
    const own = !!userId && userId === currentUserId();
    return React.useSyncExternalStore(own ? subscribeWearables : noopSubscribe, own ? getOwnItems : empty);
}

export function useLocalNameplate(user?: { id?: string; } | null) {
    const own = useEquipped(user?.id);
    return (usePeerLook(user?.id)?.equipped ?? own)?.[NAMEPLATE];
}

interface DisplayProfile {
    userId?: string;
    profileFrame?: unknown;
    profileEffect?: unknown;
}

const themedProfiles = new WeakSet<object>();

export function hasLocalProfileTheme(profile?: object | null) {
    return !!profile && themedProfiles.has(profile);
}

export function useLocalDisplayProfile<T extends DisplayProfile>(profile: T | null | undefined, userId?: string) {
    const id = profile?.userId ?? userId;
    const own = useEquipped(id);
    const local = useAppearance();
    const peer = usePeerLook(id);
    const items = peer?.equipped ?? own;
    const colors = peer?.colors ?? (local?.userId === id ? local?.saved.colors : undefined);
    const banner = peer?.banner ?? (local?.userId === id ? local?.banner : undefined);
    return React.useMemo(() => {
        const frame = items?.[PROFILE_FRAME];
        const effect = items?.[PROFILE_EFFECT];
        if (!profile || (!frame && !effect && !colors && !banner)) return profile;
        // Shadow fields and methods on a copy. Do not edit the profile store or Nitro entitlement.
        const descriptors = Object.getOwnPropertyDescriptors(profile) as PropertyDescriptorMap;
        const patch = (key: string, value: unknown) => { descriptors[key] = { value, enumerable: true, configurable: true }; };
        // Peer art is only resolved in its own profile, never through an unrelated user's Shop SKU.
        const scope = (item: NativeWearable) => peer && id ? { ...item, skuId: "vc-lad/" + id + "/" + item.type + "/" + peer.revision } : item;
        if (frame) patch("profileFrame", scope(frame));
        if (effect) patch("profileEffect", scope(effect));
        if (colors) {
            patch("themeColors", colors);
            patch("primaryColor", colors[0]);
            patch("accentColor", colors[1]);
        }
        if (banner) {
            patch("getBannerURL", ({ canAnimate }: { canAnimate: boolean; }) => urlFor(banner, canAnimate));
            patch("hasPremiumCustomization", () => true);
        }
        const result = Object.create(Object.getPrototypeOf(profile), descriptors) as T;
        if (colors) themedProfiles.add(result);
        return result;
    }, [profile, items, colors, banner, peer, id]);
}

export function getLocalProfileItem(skuId?: string) {
    if (!skuId || !isEnabled()) return;
    const find = (items?: Equipped) => {
        const frame = items?.[PROFILE_FRAME];
        if (frame?.skuId === skuId) return frame;
        const effect = items?.[PROFILE_EFFECT];
        if (effect?.skuId === skuId) return effect;
    };
    const scoped = /^vc-lad\/([0-9]{16,22})\/([13])\/([a-f0-9]{32})$/.exec(skuId);
    if (scoped) {
        const peer = getPeerLooks().get(scoped[1]);
        if (peer?.revision === scoped[3]) return peer.equipped?.[scoped[2] === "1" ? PROFILE_EFFECT : PROFILE_FRAME];
        return;
    }
    return find(getOwnItems());
}

export function clearLocalWearables() {
    generation++;
    publish();
}

export async function loadLocalWearables() {
    const ticket = ++generation;
    const userId = currentUserId();
    if (snapshot?.userId !== userId) publish();
    if (!userId || !isEnabled()) return;
    try {
        await writes;
        const saved = await DataStore.get<Equipped>(keyFor(userId));
        if (ticket !== generation || userId !== currentUserId() || !isEnabled()) return;
        const items: Equipped = {};
        for (const type of [PROFILE_EFFECT, NAMEPLATE, PROFILE_FRAME] as const) {
            const item = saved?.[type];
            if (isNativeWearable(item) && item.type === type) items[type] = item;
        }
        publish({ userId, items });
    } catch (error) {
        console.warn("[LocalAvatarDecorations]", error);
    }
}

export function setLocalWearable(userId: string, type: NativeType, item?: NativeWearable) {
    if (item && (!isNativeWearable(item) || item.type !== type)) return Promise.resolve(false);
    return updateLocalWearables(userId, old => {
        const saved = { ...old };
        if (item) saved[type] = structuredClone({ ...item });
        else delete saved[type];
        return saved;
    }).then(applied => {
        if (applied && item) void recordRecent(userId, nativeEntry(item));
        return applied;
    });
}

export function replaceLocalWearables(userId: string, items: Equipped) {
    return updateLocalWearables(userId, () => items);
}

export async function applyLocalLook(userId: string, look?: LocalLook) {
    if (!(await setSelection(userId, look?.avatar))) return false;
    const [cosmetics, nameStyle, appearance] = await Promise.all([
        replaceLocalWearables(userId, look?.equipped ?? {}),
        setLocalNameStyle(userId, look?.nameStyle),
        setAppearance(userId, {
            avatar: undefined, banner: undefined, background: undefined, colors: undefined, gradient: undefined, backgroundShade: undefined,
            ...look?.appearance
        })
    ]);
    return cosmetics && nameStyle && appearance;
}

function updateLocalWearables(userId: string, update: (old: Equipped) => Equipped) {
    const ticket = generation;
    const isCurrent = () => ticket === generation && isEnabled() && userId === currentUserId();
    const job = writes.then(async () => {
        if (!isCurrent()) return false;
        let saved: Equipped = {};
        await DataStore.update<Equipped>(keyFor(userId), old => {
            saved = update(old ?? {});
            return saved;
        });
        if (!isCurrent()) return false;
        publish({ userId, items: saved });
        return true;
    });
    writes = job.catch(() => {});
    return job;
}
