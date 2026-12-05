/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { ImageSources, Selection, WardrobeEntry } from "./assets";

const catalogUrl = "https://decor.fieryflames.dev/api/decorations/presets";
const artOrigin = "https://ugc.decor.fieryflames.dev";
const hashPattern = /^[a-f0-9]{32}$/i;
type DecorSelection = Extract<Selection, { kind: "decor"; }>;
export type DecorEntry = Extract<WardrobeEntry, { type: 0; }> & { selection: DecorSelection; };

export interface DecorCollection {
    id: string;
    name: string;
    description?: string;
    items: DecorEntry[];
}

export function getDecorImageSources({ hash, animated }: DecorSelection): ImageSources {
    if (!hashPattern.test(hash)) throw new Error("Invalid Decor asset.");
    const id = hash.toLowerCase();
    return {
        staticUrl: artOrigin + "/" + id + ".png",
        animatedUrl: animated ? artOrigin + "/a_" + id + ".png" : undefined
    };
}

export function parseDecorArtwork(input: string): DecorSelection | undefined {
    try {
        const url = new URL(input.trim());
        if (url.origin !== artOrigin || url.username || url.password) return;
        const asset = /^\/(a_)?([a-f0-9]{32})\.png$/i.exec(url.pathname);
        if (!asset) return;
        const hash = asset[2].toLowerCase();
        return { version: 1, kind: "decor", hash, animated: !!asset[1], label: "Decor · " + hash.slice(0, 8) };
    } catch { }
}

function record(value: unknown): Record<string, unknown> | undefined {
    if (value && typeof value === "object") return value as Record<string, unknown>;
}

function clean(value: unknown, limit: number) {
    return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

export function parseDecorCatalog(data: unknown): DecorCollection[] {
    if (!Array.isArray(data)) throw new Error("Decor returned an unexpected catalog.");
    return data.flatMap(value => {
        const collection = record(value);
        const id = clean(collection?.id, 80);
        const name = clean(collection?.name, 120);
        if (!id || !name || !Array.isArray(collection?.decorations)) return [];

        const seen = new Set<string>();
        const items = collection.decorations.flatMap((raw, i) => {
            const item = record(raw);
            const hash = clean(item?.hash, 64).toLowerCase();
            if (!hashPattern.test(hash) || seen.has(hash)) return [];
            seen.add(hash);
            const label = clean(item?.alt, 140) || name + " " + (i + 1);
            const selection: DecorSelection = { version: 1, kind: "decor", hash, animated: item?.animated === true, label };
            return [{ type: 0 as const, key: "0:decor:" + hash, label, selection, thumbnail: getDecorImageSources(selection).staticUrl }];
        });
        return items.length ? [{ id, name, description: clean(collection?.description, 300), items }] : [];
    });
}

let cachedRequest: Promise<DecorCollection[]> | undefined;

export function loadDecorCatalog() {
    return cachedRequest ??= fetch(catalogUrl, {
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
        signal: AbortSignal.timeout(10000)
    }).then(async response => {
        if (!response.ok) throw new Error("Decor’s catalog is unavailable right now.");
        return parseDecorCatalog(await response.json());
    }).catch(error => {
        cachedRequest = undefined;
        throw error;
    });
}
