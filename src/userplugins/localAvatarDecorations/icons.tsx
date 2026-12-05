/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { ComponentType, MouseEvent, ReactNode } from "react";

interface GlyphProps {
    width?: number;
    height?: number;
    className?: string;
    colorClass?: string;
    color?: string | { css?: string; };
}

export type NativeIconButton = ComponentType<{
    icon: ComponentType<GlyphProps>;
    variant: "icon-only" | "overlay-secondary";
    size: "sm";
    disabled?: boolean;
    title?: string;
    "aria-label": string;
    "aria-pressed"?: boolean;
    "aria-haspopup"?: "dialog";
    onClick(event: MouseEvent<HTMLButtonElement>): void;
}>;

export type NativeTooltip = ComponentType<{
    text: string;
    ariaHidden?: boolean;
    children: ReactNode;
}>;

const outerStar = "M12 2.4l2.93 5.94 6.56.95-4.75 4.63 1.12 6.54L12 17.37l-5.86 3.09 1.12-6.54-4.75-4.63 6.56-.95L12 2.4Z";
const innerStar = "M12 6.5l-1.71 3.47-3.83.56 2.77 2.7-.65 3.82L12 15.24l3.42 1.81-.65-3.82 2.77-2.7-3.83-.56L12 6.5Z";

function Glyph({ width = 17, height = width, className, colorClass, color, path }: GlyphProps & { path: string; }) {
    const fill = typeof color === "object" ? color.css : color;
    return <svg viewBox="0 0 24 24" width={width} height={height} className={className} aria-hidden="true">
        <path className={colorClass} d={path} fill={fill || "currentColor"} fillRule="evenodd" />
    </svg>;
}

export function ShirtGlyph(props: GlyphProps) {
    return <Glyph {...props} path="M8.2 3.4 2.4 6.6l1.9 5.5 3.1-1.2v9.7h9.2v-9.7l3.1 1.2 1.9-5.5-5.8-3.2a4 4 0 0 1-7.6 0Z" />;
}

export function EmptyStarGlyph(props: GlyphProps) {
    return <Glyph {...props} path={outerStar + " " + innerStar} />;
}

export function FilledStarGlyph(props: GlyphProps) {
    return <Glyph {...props} path={outerStar} />;
}

export function TrashGlyph({ width = 17, height = width }: GlyphProps) {
    return <svg viewBox="0 0 24 24" width={width} height={height} aria-hidden="true"
        fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5" />
    </svg>;
}
