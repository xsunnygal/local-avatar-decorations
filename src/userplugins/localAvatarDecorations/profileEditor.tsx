/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { AccessibilityStore, React } from "@webpack/common";
import type { PointerEvent } from "react";

import { readProfileImage, useAppearance } from "./appearance";
import type { Appearance, ProfileImageSlot } from "./appearance";
import { hexColor } from "./nameStyles";
import { colorAt, gradientCss, gradientFromColors, profileSurfaceStyle } from "./profileSurface";
import { DEFAULT_BACKGROUND_SHADE, MAX_GRADIENT_STOPS } from "./relayProtocol";
import type { GradientStop } from "./relayProtocol";
import { urlFor } from "./state";

interface Props {
    disabled: boolean;
    avatar?: string;
    name: string;
    save(change: Appearance): void;
    report(error: unknown): void;
}

const mediaLabels = [
    ["avatar", "Avatar", "Profile picture"],
    ["banner", "Banner", "Artwork across the top"],
    ["background", "Background", "Artwork behind the whole profile"]
] as const;
const initialGradient = gradientFromColors([0x5865f2, 0xeb459e]);
const percent = (x: number) => Math.min(100, Math.max(0, Math.round(x)));

export const ProfileAppearanceEditor = ErrorBoundary.wrap(function ProfileAppearanceEditor({ disabled, avatar, name, save, report }: Props) {
    const appearance = useAppearance();
    const saved = appearance?.saved;
    const gradientKey = JSON.stringify(saved?.gradient ?? (saved?.colors && gradientFromColors(saved.colors)));
    const source = saved?.gradient ?? (saved?.colors ? gradientFromColors(saved.colors) : initialGradient);
    const [stops, setStops] = React.useState(source.stops);
    const [angle, setAngle] = React.useState(source.angle);
    const [selected, setSelected] = React.useState(0);
    const [shade, setShade] = React.useState(saved?.backgroundShade ?? DEFAULT_BACKGROUND_SHADE);
    const [importing, setImporting] = React.useState<ProfileImageSlot>();
    const rail = React.useRef<HTMLDivElement>(null);
    const dragging = React.useRef<{ index: number; pointer: number; } | null>(null);
    const uploadId = React.useId();
    const canAnimate = !AccessibilityStore.useReducedMotion;
    const blocked = disabled || !!importing;
    const preview = { stops, angle };
    const customGradient = !!(saved?.gradient || saved?.colors);
    const changed = angle !== source.angle || stops.length !== source.stops.length ||
        stops.some((stop, i) => stop.at !== source.stops[i]?.at || stop.color !== source.stops[i]?.color);
    const shadeChanged = !!saved?.background && shade !== (saved.backgroundShade ?? DEFAULT_BACKGROUND_SHADE);
    const previewBackground = appearance?.background && urlFor(appearance.background, canAnimate);
    const previewAvatar = appearance?.avatar ? urlFor(appearance.avatar, canAnimate) : avatar;
    const previewBanner = appearance?.banner && urlFor(appearance.banner, canAnimate);
    React.useEffect(() => {
        setStops(source.stops);
        setAngle(source.angle);
        setSelected(0);
    }, [gradientKey]);
    React.useEffect(() => setShade(saved?.backgroundShade ?? DEFAULT_BACKGROUND_SHADE), [saved?.background, saved?.backgroundShade]);

    async function importImage(slot: ProfileImageSlot, file?: File) {
        if (!file) return;
        setImporting(slot);
        try { save({ [slot]: await readProfileImage(file) }); }
        catch (error) { report(error); }
        finally { setImporting(undefined); }
    }

    function update(index: number, patch: Partial<GradientStop>) {
        setStops(current => current.map((stop, i) => i === index ? { ...stop, ...patch } : stop));
    }

    function atPointer(event: PointerEvent<HTMLElement>) {
        const rect = rail.current?.getBoundingClientRect();
        return rect?.width ? percent((event.clientX - rect.left) / rect.width * 100) : 0;
    }

    function addStop(at?: number) {
        if (stops.length >= MAX_GRADIENT_STOPS || blocked) return;
        if (at === undefined) {
            const positions = [0, ...stops.map(stop => stop.at).sort((a, b) => a - b), 100];
            const index = positions.slice(1).reduce((largest, end, i) =>
                end - positions[i] > positions[largest + 1] - positions[largest] ? i : largest, 0);
            at = percent((positions[index] + positions[index + 1]) / 2);
        }
        setSelected(stops.length);
        setStops([...stops, { at, color: colorAt(stops, at) }]);
    }

    function removeStop() {
        if (stops.length <= 2 || blocked) return;
        setStops(stops.filter((_, i) => i !== selected));
        setSelected(Math.min(selected, stops.length - 2));
    }

    return <section className="vc-lad-appearance" aria-label="Profile appearance">
        <div className="vc-lad-studio-heading">
            <h3>Profile appearance</h3>
        </div>
        <div className="vc-lad-appearance-content">
            <div className="vc-lad-appearance-preview">
                <span className="vc-lad-appearance-kicker">Live preview</span>
                <div className="vc-lad-appearance-sample"
                    style={profileSurfaceStyle(customGradient || changed || !previewBackground ? preview : undefined, previewBackground, shade)}>
                    <div className="vc-lad-appearance-hero">
                        {previewBanner && <img className="vc-lad-appearance-banner" alt="" src={previewBanner} />}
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
                            accept=".png,.apng,.gif,.jpg,.jpeg" disabled={blocked}
                            onChange={event => {
                                const file = event.currentTarget.files?.[0];
                                event.currentTarget.value = "";
                                void importImage(slot, file);
                            }} />
                        <Button variant="secondary" size="small" disabled={blocked} aria-label={(saved?.[slot] ? "Change " : "Upload ") + label.toLowerCase()}
                            onClick={() => document.getElementById(uploadId + slot)?.click()}>{saved?.[slot] ? "Change" : "Upload"}</Button>
                        {saved?.[slot] && <Button variant="secondary" size="small" disabled={blocked} aria-label={"Reset " + label.toLowerCase()}
                            onClick={() => save({ [slot]: undefined })}>Reset</Button>}
                    </div>)}
                </div>
                {saved?.background && <label className="vc-lad-appearance-slider">
                    <span>Background dimming <output>{shade}%</output></span>
                    <input type="range" min={0} max={90} value={shade} disabled={blocked}
                        onChange={event => setShade(event.currentTarget.valueAsNumber)} />
                </label>}
                <div className="vc-lad-gradient-editor">
                    <div className="vc-lad-gradient-heading">
                        <h4>Profile gradient</h4>
                        <span>{stops.length}/{MAX_GRADIENT_STOPS} stops</span>
                    </div>
                    <div className="vc-lad-gradient-rail" ref={rail} style={{ backgroundImage: gradientCss(preview, 90) }}
                        onPointerDown={event => { if (event.button === 0 && event.target === event.currentTarget) addStop(atPointer(event)); }}>
                        {stops.map((stop, index) => <button key={index} type="button" className="vc-lad-gradient-stop"
                            style={{ left: stop.at + "%", backgroundColor: hexColor(stop.color) }}
                            aria-label={"Color stop " + (index + 1) + ", " + stop.at + "%"} aria-pressed={selected === index} disabled={blocked}
                            onClick={() => setSelected(index)}
                            onFocus={() => setSelected(index)}
                            onPointerDown={event => {
                                if (event.button !== 0) return;
                                setSelected(index);
                                dragging.current = { index, pointer: event.pointerId };
                                event.currentTarget.setPointerCapture(event.pointerId);
                            }}
                            onPointerMove={event => {
                                if (dragging.current?.pointer === event.pointerId) update(dragging.current.index, { at: atPointer(event) });
                            }}
                            onLostPointerCapture={() => { dragging.current = null; }}
                            onKeyDown={event => {
                                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                                event.preventDefault();
                                update(index, { at: percent(stop.at + (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 5 : 1)) });
                            }} />)}
                    </div>
                    <div className="vc-lad-gradient-fields">
                        <label className="vc-lad-gradient-color">Stop color
                            <input type="color" value={hexColor(stops[selected].color)} disabled={blocked}
                                onChange={event => update(selected, { color: Number.parseInt(event.currentTarget.value.slice(1), 16) })} />
                        </label>
                        <label className="vc-lad-appearance-slider"><span>Position <output>{stops[selected].at}%</output></span>
                            <input type="range" min={0} max={100} value={stops[selected].at} disabled={blocked}
                                onChange={event => update(selected, { at: event.currentTarget.valueAsNumber })} />
                        </label>
                        <label className="vc-lad-appearance-slider"><span>Angle <output>{angle}°</output></span>
                            <input type="range" min={0} max={359} value={angle} disabled={blocked}
                                onChange={event => setAngle(event.currentTarget.valueAsNumber)} />
                        </label>
                    </div>
                    <div className="vc-lad-gradient-actions">
                        <Button size="small" variant="secondary" disabled={blocked || stops.length >= MAX_GRADIENT_STOPS}
                            onClick={() => addStop()}>Add stop</Button>
                        <Button size="small" variant="secondary" disabled={blocked || stops.length <= 2} onClick={removeStop}>Remove stop</Button>
                        {customGradient && <Button size="small" variant="secondary" disabled={blocked}
                            onClick={() => save({ gradient: undefined, colors: undefined })}>Reset gradient</Button>}
                        <Button size="small" disabled={blocked || customGradient && !changed && !shadeChanged} onClick={() => {
                            const changes: Appearance = shadeChanged ? { backgroundShade: shade } : {};
                            if (changed || !customGradient && !shadeChanged) changes.gradient = preview;
                            save(changes);
                        }}>Apply</Button>
                    </div>
                </div>
            </div>
        </div>
    </section>;
}, { noop: false });
