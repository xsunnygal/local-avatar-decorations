/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { React } from "@webpack/common";

import type { WardrobeEntry } from "./assets";
import { currentUserId, isEnabled } from "./state";

const keyFor = (id: string) => "localAvatarDecorations:favorites:v1:" + id;
const subscribers = new Set<() => void>();
const empty: readonly WardrobeEntry[] = [];
let snapshot: { userId: string; entries: readonly WardrobeEntry[]; } | undefined;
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

function getFavorites() {
    return isEnabled() && snapshot?.userId === currentUserId() ? snapshot?.entries ?? empty : empty;
}

export function useFavorites() {
    return React.useSyncExternalStore(subscribe, getFavorites);
}

export function clearFavoritesSession() {
    generation++;
    publish();
}

export async function loadFavorites() {
    const ticket = ++generation;
    const userId = currentUserId();
    if (snapshot?.userId !== userId) publish();
    if (!userId || !isEnabled()) return;
    try {
        await writes;
        const entries = await DataStore.get<WardrobeEntry[]>(keyFor(userId));
        if (ticket === generation && userId === currentUserId() && isEnabled()) {
            publish({ userId, entries: entries ?? empty });
        }
    } catch (error) {
        console.warn("[LocalAvatarDecorations]", error);
    }
}

export function setFavorite(userId: string, entry: WardrobeEntry, desired?: boolean) {
    const ticket = generation;
    const isCurrent = () => ticket === generation && isEnabled() && userId === currentUserId();
    const job = writes.then(async () => {
        if (!isCurrent()) return false;
        let entries: WardrobeEntry[] = [];
        await DataStore.update<WardrobeEntry[]>(keyFor(userId), previous => {
            const items = previous ?? [];
            const alreadySaved = items.some(item => item.key === entry.key);
            const add = desired ?? !alreadySaved;
            if (add && !alreadySaved) entries = [structuredClone(entry), ...items];
            else if (!add && alreadySaved) entries = items.filter(item => item.key !== entry.key);
            else entries = items;
            return entries;
        });
        if (!isCurrent()) return false;
        publish({ userId, entries });
        return true;
    });
    writes = job.catch(() => {});
    return job;
}
