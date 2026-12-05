/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { React } from "@webpack/common";

import { clearedAppearance, getPeerLooks, prepareAppearanceWrite, useAppearance, usePeerLook } from "./appearance";
import type { Appearance } from "./appearance";
import { isNativeWearable, NAMEPLATE, nativeEntry, PROFILE_EFFECT, PROFILE_FRAME } from "./assets";
import type { NativeType, NativeWearable, Selection } from "./assets";
import { recordRecent } from "./history";
import { prepareNameStyleWrite } from "./nameStyles";
import { commitLookWrites, notifyLookListeners, pendingLookWrites, queueLookWrite } from "./lookWrites";
import type { PreparedLookWrite } from "./lookWrites";
import type { LocalNameStyle } from "./nameStyles";
import { currentUserId, getLookGeneration, isEnabled, prepareSelectionWrite, urlFor } from "./state";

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

function publish(next?: typeof snapshot) {
    snapshot = next;
    notifyLookListeners(subscribers);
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
    const hideBanner = peer?.bannerHidden ?? (local?.userId === id ? local?.saved.bannerHidden : undefined);
    const banner = peer?.banner ?? (local?.userId === id ? local?.banner : undefined);
    return React.useMemo(() => {
        const frame = items?.[PROFILE_FRAME];
        const effect = items?.[PROFILE_EFFECT];
        if (!profile || (!frame && !effect && !colors && !banner && !hideBanner)) return profile;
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
        if (hideBanner) {
            // Preserve the saved image, but prevent both banner and modal backdrop lookups from using it.
            patch("getBannerURL", () => null);
            patch("banner", undefined);
        } else if (banner) {
            patch("getBannerURL", ({ canAnimate }: { canAnimate: boolean; }) => urlFor(banner, canAnimate));
            patch("hasPremiumCustomization", () => true);
        }
        const result = Object.create(Object.getPrototypeOf(profile), descriptors) as T;
        if (colors) themedProfiles.add(result);
        return result;
    }, [profile, items, colors, banner, hideBanner, peer, id]);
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
        await pendingLookWrites();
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

function prepareWearablesWrite(userId: string, items: Equipped): PreparedLookWrite {
    for (const type of [PROFILE_EFFECT, NAMEPLATE, PROFILE_FRAME] as const) {
        const item = items[type];
        if (item && (!isNativeWearable(item) || item.type !== type)) throw new Error("Invalid wardrobe cosmetic.");
    }
    const saved = structuredClone(items);
    return { entry: [keyFor(userId), saved], publish: () => publish({ userId, items: saved }) };
}

export function saveLocalLook(userId: string, getChanges: () => Partial<LocalLook>, skipUnavailable = false) {
    return queueLookWrite(async () => {
        const scope = getLookGeneration();
        const isCurrent = () => isEnabled() && currentUserId() === userId && scope === getLookGeneration();
        const skipped: string[] = [];
        if (!isCurrent()) return { saved: false, skipped };
        const changes = getChanges();
        const entries: PreparedLookWrite[] = [];
        if (Object.hasOwn(changes, "avatar")) {
            try {
                entries.push(await prepareSelectionWrite(userId, changes.avatar));
            } catch (error) {
                if (!skipUnavailable) throw error;
                skipped.push("avatar decoration");
            }
        }
        if (changes.equipped) entries.push(prepareWearablesWrite(userId, changes.equipped));
        if (Object.hasOwn(changes, "nameStyle")) entries.push(prepareNameStyleWrite(userId, changes.nameStyle));
        if (changes.appearance) entries.push(await prepareAppearanceWrite(userId, changes.appearance, skipUnavailable ? skipped : undefined));
        const saved = await commitLookWrites(entries, isCurrent);
        return { saved, skipped };
    });
}

export async function applyLocalLook(userId: string, look?: LocalLook) {
    const { saved } = await saveLocalLook(userId, () => ({
        avatar: look?.avatar,
        equipped: look?.equipped ?? {},
        nameStyle: look?.nameStyle,
        appearance: { ...clearedAppearance, ...look?.appearance }
    }));
    return saved;
}

function updateLocalWearables(userId: string, update: (old: Equipped) => Equipped) {
    const ticket = generation;
    const isCurrent = () => ticket === generation && isEnabled() && userId === currentUserId();
    return queueLookWrite(async () => {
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
}
