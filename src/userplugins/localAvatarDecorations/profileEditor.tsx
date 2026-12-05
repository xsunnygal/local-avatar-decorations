/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { AccessibilityStore, React } from "@webpack/common";
import type { PointerEvent } from "react";

import { useAppearance } from "./appearance";
import type { Appearance, ProfileImageSlot } from "./appearance";
import type { ImageSources } from "./assets";
import { hexColor } from "./nameStyles";
import { colorAt, gradientCss, gradientFromColors, profileSurfaceStyle } from "./profileSurface";
import { DEFAULT_BACKGROUND_SHADE, MAX_GRADIENT_STOPS } from "./relayProtocol";
import type { GradientStop, ProfileGradient } from "./relayProtocol";
import { urlFor } from "./state";
import { selectProfileImage } from "./wardrobeDraft";

interface Props {
    disabled: boolean;
    avatar?: string;
    name: string;
    changes: Appearance;
    images: Partial<Record<ProfileImageSlot, ImageSources>>;
    update(change: Appearance): void;
    importImage(slot: ProfileImageSlot, file: File): void;
}

const mediaLabels = [
    ["avatar", "Avatar", "Profile picture"],
    ["banner", "Banner", "Artwork across the top"],
    ["background", "Background", "Artwork behind the whole profile"]
] as const;
const initialGradient = gradientFromColors([0x5865f2, 0xeb459e]);
type Surface = "card" | "full";
const percent = (x: number) => Math.min(100, Math.max(0, Math.round(x)));

export const ProfileAppearanceEditor = ErrorBoundary.wrap(function ProfileAppearanceEditor({
    disabled, avatar, name, changes, images, update, importImage
}: Props) {
    const appearance = useAppearance();
    const saved = { ...appearance?.saved, ...changes };
    const card = saved.gradient ?? (saved.colors ? gradientFromColors(saved.colors) : undefined);
    const linked = !saved.splitProfileGradients;
    const full = linked ? card : saved.fullProfileGradient;
    const [surface, setSurface] = React.useState<Surface>("card");
    const editing = linked ? "card" : surface;
    const source = editing === "card" ? card : full;
    const { stops, angle } = source ?? initialGradient;
    const [selected, setSelected] = React.useState(0);
    const rail = React.useRef<HTMLDivElement>(null);
    const dragging = React.useRef<{ index: number; pointer: number; } | null>(null);
    const uploadId = React.useId();
    const canAnimate = !AccessibilityStore.useReducedMotion;
    const shade = saved.backgroundShade ?? DEFAULT_BACKGROUND_SHADE;
    const bannerHidden = saved.bannerHidden === true;
    const previewImage = (slot: ProfileImageSlot) => {
        const image = selectProfileImage(slot, changes, images, appearance?.[slot]);
        return image && urlFor(image, canAnimate);
    };
    const previewBackground = previewImage("background");
    const previewAvatar = previewImage("avatar") ?? avatar;
    const previewBanner = previewImage("banner");
    const stopIndex = Math.min(selected, stops.length - 1);

    function editGradient(value: ProfileGradient) {
        update(editing === "full" ? { fullProfileGradient: value } : { gradient: value });
    }

    function updateStop(index: number, patch: Partial<GradientStop>) {
        editGradient({ angle, stops: stops.map((stop, i) => i === index ? { ...stop, ...patch } : stop) });
    }

    function setLinked(value: boolean) {
        setSurface("card");
        setSelected(0);
        update({ splitProfileGradients: value ? undefined : true, fullProfileGradient: value ? undefined : card });
    }

    function atPointer(event: PointerEvent<HTMLElement>) {
        const rect = rail.current?.getBoundingClientRect();
        return rect?.width ? percent((event.clientX - rect.left) / rect.width * 100) : 0;
    }

    function addStop(at?: number) {
        if (stops.length >= MAX_GRADIENT_STOPS || disabled) return;
        if (at === undefined) {
            const positions = [0, ...stops.map(stop => stop.at).sort((a, b) => a - b), 100];
            const index = positions.slice(1).reduce((largest, end, i) =>
                end - positions[i] > positions[largest + 1] - positions[largest] ? i : largest, 0);
            at = percent((positions[index] + positions[index + 1]) / 2);
        }
        setSelected(stops.length);
        const point = at;
        editGradient({ angle, stops: [...stops, { at: point, color: colorAt(stops, point) }] });
    }

    function removeStop() {
        if (stops.length <= 2 || disabled) return;
        editGradient({ angle, stops: stops.filter((_, i) => i !== stopIndex) });
        setSelected(Math.min(stopIndex, stops.length - 2));
    }

    return <section className="vc-lad-appearance" aria-label="Profile appearance">
        <div className="vc-lad-studio-heading">
            <h3>Profile appearance</h3>
        </div>
        <div className="vc-lad-appearance-content">
            <div className="vc-lad-appearance-preview">
                <span className="vc-lad-appearance-kicker">{linked ? "Live preview" : editing === "full" ? "Full profile preview" : "Profile card preview"}</span>
                <div className="vc-lad-appearance-sample"
                    style={profileSurfaceStyle(source ?? (!previewBackground ? initialGradient : undefined), previewBackground, shade)}>
                    <div className="vc-lad-appearance-hero" data-vc-lad-hide-banner={bannerHidden ? "" : undefined}>
                        {!bannerHidden && previewBanner && <img className="vc-lad-appearance-banner" alt="" src={previewBanner} />}
                    </div>
                    <div className="vc-lad-appearance-identity">
                        {previewAvatar && <img className="vc-lad-appearance-avatar" alt="" src={previewAvatar} />}
                        <strong>{name}</strong>
                    </div>
                </div>
            </div>
            <div className="vc-lad-appearance-controls">
                <div className="vc-lad-appearance-images">
                    {mediaLabels.map(([slot, label, description]) => <div key={slot} className="vc-lad-appearance-row">
                        <div className="vc-lad-appearance-image-info"><strong>{label}</strong><span>{description}</span></div>
                        <input className="vc-lad-file-input" type="file" id={uploadId + slot} aria-label={"Choose " + label.toLowerCase()}
                            accept=".png,.apng,.gif,.jpg,.jpeg" disabled={disabled}
                            onChange={event => {
                                const file = event.currentTarget.files?.[0];
                                event.currentTarget.value = "";
                                if (file) importImage(slot, file);
                            }} />
                        <Button variant="secondary" size="small" disabled={disabled} aria-label={(saved?.[slot] ? "Change " : "Upload ") + label.toLowerCase()}
                            onClick={() => document.getElementById(uploadId + slot)?.click()}>{saved?.[slot] ? "Change" : "Upload"}</Button>
                        {saved?.[slot] && <Button variant="secondary" size="small" disabled={disabled} aria-label={"Reset " + label.toLowerCase()}
                            onClick={() => update({ [slot]: undefined })}>Reset</Button>}
                    </div>)}
                    <label className="vc-lad-appearance-toggle">
                        <input type="checkbox" checked={!bannerHidden} disabled={disabled}
                            onChange={event => update({ bannerHidden: event.currentTarget.checked ? undefined : true })} />
                        Show banner
                    </label>
                </div>
                {saved?.background && <label className="vc-lad-appearance-slider">
                    <span>Background dimming <output>{shade}%</output></span>
                    <input type="range" min={0} max={90} value={shade} disabled={disabled}
                        onChange={event => update({ backgroundShade: event.currentTarget.valueAsNumber })} />
                </label>}
                <div className="vc-lad-gradient-editor">
                    <div className="vc-lad-gradient-heading">
                        <h4>Profile gradient</h4>
                        <span>{stops.length}/{MAX_GRADIENT_STOPS} stops</span>
                    </div>
                    <label className="vc-lad-appearance-toggle">
                        <input type="checkbox" checked={linked} disabled={disabled} onChange={event => setLinked(event.currentTarget.checked)} />
                        Same gradient on both views
                    </label>
                    {!linked && <div className="vc-lad-gradient-surfaces" aria-label="Gradient view">
                        <Button size="small" variant={editing === "card" ? "primary" : "secondary"} aria-pressed={editing === "card"}
                            disabled={disabled} onClick={() => { setSurface("card"); setSelected(0); }}>Profile card</Button>
                        <Button size="small" variant={editing === "full" ? "primary" : "secondary"} aria-pressed={editing === "full"}
                            disabled={disabled} onClick={() => { setSurface("full"); setSelected(0); }}>Full profile</Button>
                    </div>}
                    <div className="vc-lad-gradient-rail" ref={rail} style={{ backgroundImage: gradientCss({ angle, stops }, 90) }}
                        onPointerDown={event => { if (event.button === 0 && event.target === event.currentTarget) addStop(atPointer(event)); }}>
                        {stops.map((stop, index) => <button key={index} type="button" className="vc-lad-gradient-stop"
                            style={{ left: stop.at + "%", backgroundColor: hexColor(stop.color) }}
                            aria-label={"Color stop " + (index + 1) + ", " + stop.at + "%"} aria-pressed={stopIndex === index} disabled={disabled}
                            onClick={() => setSelected(index)}
                            onFocus={() => setSelected(index)}
                            onPointerDown={event => {
                                if (event.button !== 0) return;
                                setSelected(index);
                                dragging.current = { index, pointer: event.pointerId };
                                event.currentTarget.setPointerCapture(event.pointerId);
                            }}
                            onPointerMove={event => {
                                if (dragging.current?.pointer === event.pointerId) updateStop(dragging.current.index, { at: atPointer(event) });
                            }}
                            onLostPointerCapture={() => { dragging.current = null; }}
                            onKeyDown={event => {
                                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                                event.preventDefault();
                                updateStop(index, { at: percent(stop.at + (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 5 : 1)) });
                            }} />)}
                    </div>
                    <div className="vc-lad-gradient-fields">
                        <label className="vc-lad-gradient-color">Stop color
                            <input type="color" value={hexColor(stops[stopIndex].color)} disabled={disabled}
                                onChange={event => updateStop(stopIndex, { color: Number.parseInt(event.currentTarget.value.slice(1), 16) })} />
                        </label>
                        <label className="vc-lad-appearance-slider"><span>Position <output>{stops[stopIndex].at}%</output></span>
                            <input type="range" min={0} max={100} value={stops[stopIndex].at} disabled={disabled}
                                onChange={event => updateStop(stopIndex, { at: event.currentTarget.valueAsNumber })} />
                        </label>
                        <label className="vc-lad-appearance-slider"><span>Angle <output>{angle}°</output></span>
                            <input type="range" min={0} max={359} value={angle} disabled={disabled}
                                onChange={event => editGradient({ stops, angle: event.currentTarget.valueAsNumber })} />
                        </label>
                    </div>
                    <div className="vc-lad-gradient-actions">
                        <Button size="small" variant="secondary" disabled={disabled || stops.length >= MAX_GRADIENT_STOPS}
                            onClick={() => addStop()}>Add stop</Button>
                        <Button size="small" variant="secondary" disabled={disabled || stops.length <= 2} onClick={removeStop}>Remove stop</Button>
                        {source ? <Button size="small" variant="secondary" disabled={disabled}
                            onClick={() => update(editing === "full" ? { fullProfileGradient: undefined } : { gradient: undefined, colors: undefined })}>
                            Reset gradient
                        </Button> : <Button size="small" variant="secondary" disabled={disabled} onClick={() => editGradient(initialGradient)}>
                            Use this gradient
                        </Button>}
                    </div>
                </div>
            </div>
        </div>
    </section>;
}, { noop: false });
