/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";

let writes: Promise<unknown> = Promise.resolve();
let notifications: Set<() => void> | undefined;

export interface PreparedLookWrite {
    entry: [IDBValidKey, unknown];
    publish(): void;
}

export function queueLookWrite<T>(work: () => Promise<T>) {
    const job = writes.then(work);
    writes = job.catch(() => {});
    return job;
}

export const pendingLookWrites = () => writes;

export function notifyLookListeners(listeners: Iterable<() => void>) {
    for (const listener of listeners) {
        if (notifications) notifications.add(listener);
        else listener();
    }
}

export async function commitLookWrites(entries: PreparedLookWrite[], isCurrent: () => boolean) {
    if (!isCurrent()) return false;
    if (!entries.length) return true;
    await DataStore.setMany(entries.map(({ entry }) => entry));
    if (!isCurrent()) return false;
    const queued = notifications = new Set();
    try {
        for (const entry of entries) entry.publish();
    } finally {
        notifications = undefined;
    }
    for (const listener of queued) listener();
    return true;
}
