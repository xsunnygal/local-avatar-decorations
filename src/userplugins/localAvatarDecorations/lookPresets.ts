/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";

import { clearedAppearance, loadProfileImageSources } from "./appearance";
import { avatarEntry, isNativeWearable, NAMEPLATE, nativeEntry, PROFILE_EFFECT, PROFILE_FRAME, referenceLabel } from "./assets";
import { isLocalNameStyle } from "./nameStyles";
import { isBackgroundShade, isProfileColors, parseProfileGradient } from "./relayProtocol";
import { currentUserId, isEnabled, renderSources } from "./state";
import type { WardrobeDraft } from "./wardrobeDraft";
import type { LocalLook } from "./wearables";

export interface LookPreset {
    id: string;
    name: string;
    look: LocalLook;
}

const keyFor = (id: string) => "localAvatarDecorations:looks:v1:" + id;
const own = (id: string) => isEnabled() && currentUserId() === id;
const LIMIT = 20;
export const MAX_PRESET_NAME = 40;

function validList(value?: LookPreset[]) {
    return Array.isArray(value) ? value.filter(entry =>
        typeof entry?.id === "string" && typeof entry.name === "string" && entry.name.length <= MAX_PRESET_NAME &&
        entry.look && typeof entry.look === "object").slice(0, LIMIT) : [];
}

export async function listLookPresets(userId: string) {
    if (!own(userId)) return [];
    const result = await DataStore.get<LookPreset[]>(keyFor(userId));
    return own(userId) ? validList(result) : [];
}

export async function saveLookPreset(userId: string, rawName: string, look: LocalLook) {
    const name = rawName.trim();
    if (!name || name.length > MAX_PRESET_NAME) throw new Error("Enter a name of 1–40 characters.");
    const id = crypto.randomUUID();
    let result: LookPreset[] = [];
    await DataStore.update<LookPreset[]>(keyFor(userId), value => {
        if (!own(userId)) return value ?? [];
        const entries = validList(value);
        if (entries.length >= LIMIT) throw new Error("Delete a saved look before adding another.");
        result = [{ id, name, look: structuredClone(look) }, ...entries];
        return result;
    });
    return result;
}

export async function deleteLookPreset(userId: string, id: string) {
    let result: LookPreset[] = [];
    await DataStore.update<LookPreset[]>(keyFor(userId), value => {
        if (!own(userId)) return value ?? [];
        result = validList(value).filter(entry => entry.id !== id);
        return result;
    });
    return result;
}

export async function prepareLookPreset(look: LocalLook) {
    const saved = look.appearance;
    const appearance = { ...clearedAppearance };
    const picks: NonNullable<WardrobeDraft["picks"]> = {};
    const images: NonNullable<WardrobeDraft["images"]> = {};
    const skipped: string[] = [];
    const nameStyle = isLocalNameStyle(look.nameStyle) ? look.nameStyle : undefined;
    const draft: WardrobeDraft = { picks, appearance, images };
    if (look.nameStyle && !nameStyle) skipped.push("display-name style");
    else draft.nameStyle = nameStyle;

    appearance.colors = isProfileColors(saved?.colors) ? saved.colors : undefined;
    appearance.gradient = parseProfileGradient(saved?.gradient);
    if (saved?.gradient && !appearance.gradient) {
        delete appearance.gradient;
        delete appearance.colors;
        skipped.push("card gradient");
    }
    appearance.splitProfileGradients = saved?.splitProfileGradients === true ? true : undefined;
    appearance.fullProfileGradient = appearance.splitProfileGradients ? parseProfileGradient(saved?.fullProfileGradient) : undefined;
    if (appearance.splitProfileGradients && saved?.fullProfileGradient && !appearance.fullProfileGradient) {
        delete appearance.fullProfileGradient;
        skipped.push("full profile gradient");
    }
    appearance.bannerHidden = saved?.bannerHidden === true ? true : undefined;
    appearance.backgroundShade = saved?.background && isBackgroundShade(saved.backgroundShade) ? saved.backgroundShade : undefined;

    for (const [type, label] of [[PROFILE_EFFECT, "profile effect"], [NAMEPLATE, "nameplate"], [PROFILE_FRAME, "profile frame"]] as const) {
        const item = look.equipped?.[type];
        if (item && (!isNativeWearable(item) || item.type !== type)) skipped.push(label);
        else picks[type] = { type, item: item ? nativeEntry(item) : undefined };
    }
    await Promise.all([
        (async () => {
            const selected = look.avatar;
            if (!selected) {
                picks[0] = { type: 0 };
                return;
            }
            try {
                const sources = await renderSources(selected, true);
                const label = selected.kind === "local" ? selected.filename
                    : selected.kind === "discord" ? selected.label ?? referenceLabel(selected.references[0]) : selected.label;
                picks[0] = { type: 0, item: avatarEntry(selected, label), sources };
            } catch {
                skipped.push("avatar decoration");
            }
        })(),
        ...([["avatar", "avatar picture"], ["banner", "banner"], ["background", "profile background"]] as const).map(async ([slot, label]) => {
            const file = saved?.[slot];
            if (file === undefined) return;
            try {
                if (!(file instanceof Blob)) throw new Error("Image missing.");
                const sources = await loadProfileImageSources(file);
                if (!sources) throw new Error("Image missing.");
                appearance[slot] = file;
                images[slot] = sources;
            } catch {
                // Leave this slot unchanged if the saved image no longer loads.
                delete appearance[slot];
                if (slot === "background") delete appearance.backgroundShade;
                if (slot === "banner") delete appearance.bannerHidden;
                skipped.push(label);
            }
        })
    ]);
    return { draft, skipped };
}
