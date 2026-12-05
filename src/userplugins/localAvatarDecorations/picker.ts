/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { AVATAR_DECORATION, NAMEPLATE, PROFILE_EFFECT, PROFILE_FRAME } from "./assets";
import type { CosmeticType, WardrobeEntry } from "./assets";
import type { DecorCollection } from "./decor";

export const pickerTypes = [AVATAR_DECORATION, PROFILE_FRAME, NAMEPLATE, PROFILE_EFFECT] as const;
export const pickerLabels = {
    [AVATAR_DECORATION]: "Avatar Decorations",
    [PROFILE_FRAME]: "Profile Frames",
    [NAMEPLATE]: "Nameplates",
    [PROFILE_EFFECT]: "Profile Effects"
};

export interface PickerGroup {
    key: string;
    title: string;
    caption?: string;
    type?: CosmeticType;
    items: WardrobeEntry[];
}

export function buildPickerGroups(favorites: readonly WardrobeEntry[], history: readonly WardrobeEntry[],
    wearing: readonly WardrobeEntry[], collections: readonly DecorCollection[], search: string): PickerGroup[] {
    const query = search.trim().toLowerCase();
    const seen = new Set<string>();
    const groups: PickerGroup[] = [];

    function unique(items: readonly WardrobeEntry[]) {
        return items.filter(item => {
            if (seen.has(item.key)) return false;
            seen.add(item.key);
            return true;
        });
    }

    for (const type of pickerTypes) {
        const heading = pickerLabels[type];
        const items = unique([
            ...favorites.filter(item => item.type === type),
            ...wearing.filter(item => item.type === type),
            ...history.filter(item => item.type === type)
        ].filter(item => (heading + " " + item.label).toLowerCase().includes(query)));
        if (items.length || heading.toLowerCase().includes(query)) groups.push({ key: "type:" + type, title: heading, type, items });
    }

    for (const collection of collections) {
        const items = unique(collection.items.filter(item =>
            ("decor " + collection.name + " " + item.label).toLowerCase().includes(query)));
        if (items.length) groups.push({ key: "decor:" + collection.id, title: collection.name, caption: collection.description, items });
    }
    return groups;
}
