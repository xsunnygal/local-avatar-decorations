/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { React } from "@webpack/common";

import type { WardrobeEntry } from "./assets";

const MAX_RECENT_PER_TYPE = 12;
const keyFor = (id: string) => "localAvatarDecorations:history:v1:" + id;
const subscribers = new Set<() => void>();
const empty: readonly WardrobeEntry[] = [];
let snapshot: { userId: string; entries: readonly WardrobeEntry[]; } | undefined;
let current: string | undefined;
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

export function useHistory(userId?: string) {
    return React.useSyncExternalStore(subscribe, () =>
        userId && snapshot?.userId === userId ? snapshot.entries : empty);
}

export function clearHistorySession() {
    generation++;
    current = undefined;
    publish();
}

export async function loadHistory(userId?: string) {
    const ticket = ++generation;
    current = userId;
    if (snapshot?.userId !== userId) publish();
    if (!userId) return;

    try {
        await writes;
        const entries = await DataStore.get<WardrobeEntry[]>(keyFor(userId));
        if (ticket === generation && current === userId) publish({ userId, entries: entries ?? empty });
    } catch (error) {
        console.warn("[LocalAvatarDecorations] Couldn't load history", error);
    }
}

export function recordRecent(userId: string, entry: WardrobeEntry) {
    const ticket = generation;
    const job = writes.then(async () => {
        let entries: WardrobeEntry[] = [];
        await DataStore.update<WardrobeEntry[]>(keyFor(userId), previous => {
            let count = 0;
            entries = [structuredClone(entry), ...(previous ?? []).filter(old => {
                if (old.key === entry.key) return false;
                return old.type !== entry.type || ++count < MAX_RECENT_PER_TYPE;
            })];
            return entries;
        });
        if (current === userId && ticket === generation) publish({ userId, entries });
    });
    writes = job.catch(error => console.warn("[LocalAvatarDecorations] Couldn't save history", error));
    return writes;
}
