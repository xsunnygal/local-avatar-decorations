/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { CSSProperties } from "react";

import { DEFAULT_BACKGROUND_SHADE } from "./relayProtocol";
import type { GradientStop, ProfileColors, ProfileGradient, ProfileVariants } from "./relayProtocol";

export function gradientForSurface(appearance: (ProfileVariants & { gradient?: ProfileGradient; }) | undefined, full: boolean) {
    return full && appearance?.splitProfileGradients ? appearance.fullProfileGradient : appearance?.gradient;
}

export function gradientFromColors(colors: ProfileColors): ProfileGradient {
    return { angle: 180, stops: [{ at: 0, color: colors[0] }, { at: 100, color: colors[1] }] };
}

export function gradientCss(gradient: ProfileGradient, angle = gradient.angle, alpha?: number) {
    return "linear-gradient(" + angle + "deg," + [...gradient.stops].sort((a, b) => a.at - b.at)
        .map(({ at, color }) => "#" + color.toString(16).padStart(6, "0") + (alpha === undefined ? "" : alpha.toString(16).padStart(2, "0")) +
            " " + at + "%").join(",") + ")";
}

export function colorAt(stops: GradientStop[], at: number) {
    const ordered = [...stops].sort((a, b) => a.at - b.at);
    const after = ordered.findIndex(stop => stop.at > at);
    if (after < 0) return ordered[ordered.length - 1].color;
    if (after === 0) return ordered[0].color;
    const [left, right] = [ordered[after - 1], ordered[after]];
    const mix = (at - left.at) / (right.at - left.at);
    return [16, 8, 0].reduce((color, shift) => {
        const a = left.color >> shift & 255;
        const b = right.color >> shift & 255;
        return color | Math.round(a + (b - a) * mix) << shift;
    }, 0);
}

export function profileSurfaceStyle(gradient?: ProfileGradient, background?: string, shade = DEFAULT_BACKGROUND_SHADE): CSSProperties | undefined {
    // Background artwork always comes from a validated image decoded to a data URL.
    const image = background && /^data:image\/(?:png|gif);base64,[A-Za-z0-9+/=]+$/.test(background);
    if (!gradient && !image) return;
    const layers: string[] = [];
    if (image) {
        const tint = "color-mix(in srgb,var(--background-surface-high) " + shade + "%,transparent)";
        layers.push("linear-gradient(" + tint + "," + tint + ")");
    }
    if (gradient) layers.push(gradientCss(gradient, gradient.angle, image ? 102 : undefined));
    if (image) layers.push('url("' + background + '")');
    return { backgroundImage: layers.join(","), backgroundSize: "cover", backgroundPosition: "center", backgroundRepeat: "no-repeat" };
}
