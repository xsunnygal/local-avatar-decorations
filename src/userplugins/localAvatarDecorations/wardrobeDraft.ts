/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Appearance, ProfileImageSlot } from "./appearance";
import type { CosmeticType, ImageSources, WardrobeEntry } from "./assets";
import type { LocalNameStyle } from "./nameStyles";
import type { LocalLook } from "./wearables";

export interface PendingChoice {
    type: CosmeticType;
    item?: WardrobeEntry;
    sources?: ImageSources;
}

export interface WardrobeDraft {
    picks?: Partial<Record<CosmeticType, PendingChoice>>;
    appearance?: Appearance;
    images?: Partial<Record<ProfileImageSlot, ImageSources>>;
    nameStyle?: LocalNameStyle;
}

export function selectProfileImage(
    slot: ProfileImageSlot, changes: Appearance, preview: WardrobeDraft["images"], current?: ImageSources
) {
    if (!Object.hasOwn(changes, slot)) return current;
    return changes[slot] ? preview?.[slot] : undefined;
}

export function hasWardrobeDraft(draft: WardrobeDraft) {
    return !!(Object.keys(draft.picks ?? {}).length || Object.keys(draft.appearance ?? {}).length || Object.hasOwn(draft, "nameStyle"));
}

export function mergeWardrobeDraft(current: LocalLook, draft: WardrobeDraft): LocalLook {
    let avatar = current.avatar;
    const equipped = { ...current.equipped };
    for (const choice of Object.values(draft.picks ?? {})) {
        const { type, item } = choice;
        if (type === 0) avatar = item?.type === 0 ? item.selection : undefined;
        else if (item?.type === type) equipped[type] = item.item;
        else delete equipped[type];
    }
    return {
        avatar,
        equipped,
        nameStyle: Object.hasOwn(draft, "nameStyle") ? draft.nameStyle : current.nameStyle,
        appearance: draft.appearance ? { ...current.appearance, ...draft.appearance } : current.appearance
    };
}
