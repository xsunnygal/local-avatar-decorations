/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { notifyLookListeners, pendingLookWrites, queueLookWrite } from "./lookWrites";
import type { PreparedLookWrite } from "./lookWrites";
import { usePeerLook } from "./appearance";
import * as DataStore from "@api/DataStore";
import { React } from "@webpack/common";

import { currentUserId, isEnabled } from "./state";

// IDs used by the native display-name renderer in the current Discord client.
export const fonts = [
    [11, "Default"], [3, "Cherry Bomb"], [4, "Chicle"], [6, "Museo Moderno"],
    [7, "Neo Castel"], [8, "Pixelify"], [10, "Sinistre"], [12, "Zilla Slab"],
    [13, "Playpen Sans"], [14, "Orbitron"], [15, "New Rocker"], [16, "Kalam"], [17, "Hexagon"]
] as const;

export const effects = [
    [1, "Solid", 1], [2, "Gradient", 2], [3, "Neon", 1], [4, "Toon", 1],
    [5, "Pop", 1], [6, "Glow", 2], [7, "Prism", 5], [8, "Gummy", 4]
] as const;

const defaultColors = [0x9ca6ff, 0xf3a4da, 0xffc39d, 0x94e6bb, 0x8ddaff];

export interface LocalNameStyle {
    fontId: number;
    effectId: number;
    colors: number[];
}

export type NameStyleField = "fontId" | "effectId";

export const defaultNameStyle: LocalNameStyle = { fontId: 11, effectId: 1, colors: [] };
export const hexColor = (color: number) => "#" + color.toString(16).padStart(6, "0");

export function colorCount(effectId: number) {
    return effects.find(([id]) => id === effectId)?.[2] ?? 1;
}

export function nameStylePalette(effectId: number, previous: readonly number[]) {
    return Array.from({ length: colorCount(effectId) }, (_, index) => previous[index] ?? defaultColors[index]);
}

export function withNameStyleChoice(style: LocalNameStyle, field: NameStyleField, id: number): LocalNameStyle {
    if (style[field] === id) return style;
    if (field === "fontId") return { ...style, fontId: id };
    return {
        ...style,
        effectId: id,
        colors: id === 1 && !style.colors.length ? [] : nameStylePalette(id, style.colors)
    };
}

export function isLocalNameStyle(value?: LocalNameStyle | null): value is LocalNameStyle {
    return value != null
        && fonts.some(([id]) => id === value.fontId)
        && effects.some(([id]) => id === value.effectId)
        && Array.isArray(value.colors)
        && (value.colors.length === colorCount(value.effectId) || (value.effectId === 1 && value.colors.length === 0))
        && value.colors.every(color => Number.isInteger(color) && color >= 0 && color <= 0xffffff);
}

const keyFor = (id: string) => "localAvatarDecorations:nameStyle:v1:" + id;
const subscribers = new Set<() => void>();
let snapshot: { userId: string; style?: LocalNameStyle; } | undefined;
let generation = 0;

function publish(next?: typeof snapshot) {
    snapshot = next;
    notifyLookListeners(subscribers);
}

export function subscribeNameStyle(listener: () => void) {
    subscribers.add(listener);
    return () => { subscribers.delete(listener); };
}

const empty = () => undefined;
const noopSubscribe = () => () => {};
export const getOwnStyle = () => isEnabled() && snapshot?.userId === currentUserId() ? snapshot?.style : undefined;

export function useLocalNameStyle(userId?: string) {
    const own = !!userId && userId === currentUserId();
    return React.useSyncExternalStore(own ? subscribeNameStyle : noopSubscribe, own ? getOwnStyle : empty);
}

export function useRenderedNameStyle(userId?: string) {
    const own = useLocalNameStyle(userId);
    return usePeerLook(userId)?.nameStyle ?? own;
}

export function clearLocalNameStyle() {
    generation++;
    publish();
}

export async function loadLocalNameStyle() {
    const ticket = ++generation;
    const userId = currentUserId();
    if (snapshot?.userId !== userId) publish();
    if (!userId || !isEnabled()) return;
    try {
        await pendingLookWrites();
        const saved = await DataStore.get<LocalNameStyle>(keyFor(userId));
        if (ticket === generation && userId === currentUserId() && isEnabled()) {
            publish({ userId, style: isLocalNameStyle(saved) ? saved : undefined });
        }
    } catch (error) {
        console.warn("[LocalAvatarDecorations]", error);
    }
}

export function prepareNameStyleWrite(userId: string, style?: LocalNameStyle): PreparedLookWrite {
    if (style && !isLocalNameStyle(style)) throw new Error("Choose a supported font, effect, and color palette.");
    return { entry: [keyFor(userId), style ?? null], publish: () => publish({ userId, style }) };
}

export function setLocalNameStyle(userId: string, style?: LocalNameStyle) {
    const ticket = generation;
    const isCurrent = () => ticket === generation && userId === currentUserId() && isEnabled();
    return queueLookWrite(async () => {
        if (!isCurrent()) return false;
        const prepared = prepareNameStyleWrite(userId, style);
        if (style) await DataStore.set(keyFor(userId), style);
        else await DataStore.del(keyFor(userId));
        if (!isCurrent()) return false;
        prepared.publish();
        return true;
    });
}
