/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { React } from "@webpack/common";

import { MAX_PRESET_NAME } from "./lookPresets";
import type { LookPreset } from "./lookPresets";

interface Props {
    entries: LookPreset[];
    disabled: boolean;
    save(name: string): Promise<boolean>;
    load(entry: LookPreset): Promise<boolean>;
    remove(entry: LookPreset): void;
}

export const SavedLooks = ErrorBoundary.wrap(function SavedLooks({ entries, disabled, save, load, remove }: Props) {
    const [name, setName] = React.useState("");
    const [naming, setNaming] = React.useState(false);
    const nameInput = React.useRef<HTMLInputElement>(null);
    const dropdown = React.useRef<HTMLDetailsElement>(null);
    const trigger = React.useRef<HTMLElement>(null);

    React.useEffect(() => {
        const closeOutside = (event: PointerEvent) => {
            const element = dropdown.current;
            if (element?.open && !event.composedPath().includes(element)) element.open = false;
        };
        document.addEventListener("pointerdown", closeOutside);
        return () => document.removeEventListener("pointerdown", closeOutside);
    }, []);

    React.useEffect(() => { if (naming) nameInput.current?.focus(); }, [naming]);

    return <details className="vc-lad-saved-looks" ref={dropdown} onToggle={event => {
        if (!event.currentTarget.open) { setNaming(false); setName(""); }
    }} onKeyDown={event => {
        if (event.key !== "Escape" || !dropdown.current?.open) return;
        event.stopPropagation();
        dropdown.current.open = false;
        trigger.current?.focus();
    }}>
        <summary ref={trigger}>Saved looks</summary>
        <div className="vc-lad-saved-look-menu">
            {entries.length ? <ul>
                {entries.map(entry => <li key={entry.id}>
                    <button className="vc-lad-load-look" type="button" disabled={disabled} title={"Load " + entry.name}
                        onClick={() => void load(entry).then(ok => {
                            if (!ok) return;
                            if (dropdown.current) dropdown.current.open = false;
                            trigger.current?.focus();
                        })}>{entry.name}</button>
                    <button className="vc-lad-delete-look" type="button" disabled={disabled} title={"Delete " + entry.name}
                        aria-label={"Delete " + entry.name} onClick={() => remove(entry)}>×</button>
                </li>)}
            </ul> : <p className="vc-lad-muted">No saved looks yet.</p>}
            {naming ? <form className="vc-lad-save-look" onSubmit={event => {
                event.preventDefault();
                if (disabled || !name.trim()) return;
                void save(name).then(ok => { if (ok) { setName(""); setNaming(false); } });
            }}>
                <input ref={nameInput} aria-label="Look name" placeholder="Look name" value={name} maxLength={MAX_PRESET_NAME}
                    disabled={disabled} onChange={event => setName(event.currentTarget.value)} />
                <Button type="submit" size="small" disabled={disabled || !name.trim()}>Save</Button>
                <button className="vc-lad-delete-look" type="button" aria-label="Cancel saving" disabled={disabled}
                    onClick={() => { setNaming(false); setName(""); }}>×</button>
            </form> : <button className="vc-lad-load-look" type="button" disabled={disabled}
                onClick={() => setNaming(true)}>Save current look…</button>}
        </div>
    </details>;
}, { noop: true });
