/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { React } from "@webpack/common";

import { isNativeWearable, NAMEPLATE, nativeEntry, PROFILE_EFFECT, PROFILE_FRAME } from "./assets";
import type { NativeType, NativeWearable, Selection } from "./assets";
import { recordRecent } from "./history";
import { setLocalNameStyle } from "./nameStyles";
import type { LocalNameStyle } from "./nameStyles";
import { currentUserId, isEnabled, setSelection } from "./state";

export type Equipped = Partial<Record<NativeType, NativeWearable>>;
export interface LocalLook {
    avatar?: Selection;
    equipped: Equipped;
    nameStyle?: LocalNameStyle;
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

function subscribe(listener: () => void) {
    subscribers.add(listener);
    return () => { subscribers.delete(listener); };
}

const empty = () => undefined;
const noopSubscribe = () => () => {};
const getOwnItems = () => isEnabled() && snapshot?.userId === currentUserId() ? snapshot?.items : undefined;

export function useEquipped(userId: string | undefined) {
    const own = !!userId && userId === currentUserId();
    return React.useSyncExternalStore(own ? subscribe : noopSubscribe, own ? getOwnItems : empty);
}

export function useLocalNameplate(user?: { id?: string; } | null) {
    return useEquipped(user?.id)?.[NAMEPLATE];
}

interface DisplayProfile {
    userId?: string;
    profileFrame?: unknown;
    profileEffect?: unknown;
}

export function useLocalDisplayProfile<T extends DisplayProfile>(profile: T | null | undefined, userId?: string) {
    const items = useEquipped(userId);
    return React.useMemo(() => {
        const frame = items?.[PROFILE_FRAME];
        const effect = items?.[PROFILE_EFFECT];
        if (!profile || (!frame && !effect)) return profile;
        // The native renderer still needs the display model's methods. Keep the underlying stores untouched.
        return Object.assign(Object.create(Object.getPrototypeOf(profile)), profile, {
            profileFrame: frame ?? profile.profileFrame,
            profileEffect: effect ?? profile.profileEffect
        }) as T;
    }, [profile, items]);
}

export function getLocalProfileItem(skuId?: string) {
    if (!skuId) return;
    const items = getOwnItems();
    const frame = items?.[PROFILE_FRAME];
    if (frame?.skuId === skuId) return frame;
    const effect = items?.[PROFILE_EFFECT];
    if (effect?.skuId === skuId) return effect;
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
    const [cosmetics, nameStyle] = await Promise.all([
        replaceLocalWearables(userId, look?.equipped ?? {}),
        setLocalNameStyle(userId, look?.nameStyle)
    ]);
    return cosmetics && nameStyle;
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
