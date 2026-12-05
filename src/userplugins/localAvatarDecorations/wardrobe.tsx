/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button, LinkButton } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { NoEntrySignIcon, PlusIcon } from "@components/Icons";
import { requireAvatarDecorationModal } from "@plugins/decor/ui";
import { DecorationGridItem } from "@plugins/decor/ui/components";
import { findComponentByCodeLazy } from "@webpack";
import { AccessibilityStore, IconUtils, React, Select, UserStore } from "@webpack/common";
import type { ComponentProps, ComponentType, ReactNode } from "react";

import { clearedAppearance, getAppearance, getNativeAvatar, loadProfileImageSources, readProfileImage, useAppearance } from "./appearance";
import type { Appearance, ProfileImageSlot } from "./appearance";
import { ProfileAppearanceEditor } from "./profileEditor";
import { avatarEntry, avatarEntryKey, AVATAR_DECORATION, GALLERY_PAGE, getDiscordImageSources, nativeEntry, parseDiscordReference, parseGalleryDecoration, profileFrameArtwork, PROFILE_FRAME, referenceKey, referenceLabel } from "./assets";
import type { CosmeticType, ImageSources, Selection, WardrobeEntry } from "./assets";
import { getDecorImageSources, loadDecorCatalog, parseDecorArtwork } from "./decor";
import type { DecorCollection } from "./decor";
import { setFavorite, useFavorites } from "./favorites";
import { recordRecent, useHistory } from "./history";
import { EmptyStarGlyph, FilledStarGlyph, TrashGlyph } from "./icons";
import { deleteLookPreset, listLookPresets, prepareLookPreset, saveLookPreset } from "./lookPresets";
import type { LookPreset } from "./lookPresets";
import { SavedLooks } from "./savedLooks";
import { defaultNameStyle, effects, fonts, getOwnStyle, hexColor, nameStylePalette, useLocalNameStyle, withNameStyleChoice } from "./nameStyles";
import type { LocalNameStyle, NameStyleField } from "./nameStyles";
import { buildPickerGroups, pickerLabels, pickerTypes } from "./picker";
import { publishAfterApply, useSyncStatus } from "./relayClient";
import { getActive, renderSources, setSelection, useActive } from "./state";
import { getOwnItems, saveLocalLook, setLocalWearable, useEquipped } from "./wearables";
import { hasWardrobeDraft, mergeWardrobeDraft } from "./wardrobeDraft";
import type { PendingChoice, WardrobeDraft } from "./wardrobeDraft";
import type { Equipped, LocalLook } from "./wearables";

const icons = { 0: "✧", 1: "✦", 2: "═", 3: "▣" };

export function errorMessage(error: unknown) {
    return error instanceof Error ? error.message : "Couldn't update your Local Wardrobe.";
}

export function wearEntry(userId: string, entry: WardrobeEntry) {
    return entry.type === AVATAR_DECORATION
        ? setSelection(userId, entry.selection)
        : setLocalWearable(userId, entry.type, entry.item);
}

export function isEntryWorn(entry: WardrobeEntry, active: ReturnType<typeof useActive>, equipped?: Equipped) {
    if (entry.type !== AVATAR_DECORATION) return equipped?.[entry.type]?.skuId === entry.item.skuId;
    if (!active) return false;
    if (entry.selection.kind !== "discord") return entry.key === avatarEntryKey(active.selection);
    const keys = new Set(entry.selection.references.map(referenceKey));
    return active.references.some(ref => keys.has(referenceKey(ref)));
}

const NativeStyledName = findComponentByCodeLazy<{
    userName: string;
    displayNameStyles: LocalNameStyle;
    effectDisplayType: number;
    inProfile: boolean;
    shouldWrap: boolean;
    loop: boolean;
}>("boldFontOpacity:", '"data-username-with-effects":');

const NamePreview = ErrorBoundary.wrap(({ name, style }: { name: string; style: LocalNameStyle; }) =>
    <NativeStyledName userName={name} displayNameStyles={style} effectDisplayType={2} inProfile shouldWrap loop />,
{ fallback: ({ wrappedProps }) => <span>{wrappedProps.name}</span> });

// Discord takes a string label despite the boolean in Vencord’s declaration.
const LabeledSelect = Select as unknown as ComponentType<Omit<ComponentProps<typeof Select>, "aria-label"> & { "aria-label": string; }>;
const nameStyleChoices = [
    { field: "fontId", label: "Font", options: fonts.map(([value, label]) => ({ value, label })) },
    { field: "effectId", label: "Effect", options: effects.map(([value, label]) => ({ value, label })) }
] as const;

function NameStyleEditor({ userId, name, value, disabled, update }: {
    userId?: string;
    name: string;
    value?: LocalNameStyle;
    disabled: boolean;
    update(style?: LocalNameStyle): void;
}) {
    const draft = value ?? defaultNameStyle;
    const [hovered, setHovered] = React.useState<{ field: NameStyleField; id: number; }>();
    React.useEffect(() => setHovered(undefined), [userId]);
    const customColors = draft.colors.length > 0;
    const canEdit = !!userId && !disabled;
    const preview = hovered && canEdit ? withNameStyleChoice(draft, hovered.field, hovered.id) : draft;

    function clearHover(field: NameStyleField, id?: number) {
        setHovered(current => current?.field === field && (id === undefined || current.id === id) ? undefined : current);
    }

    return <div className="vc-lad-section vc-lad-name-style">
        <h3>Display Name Style</h3>
        <div className="vc-lad-name-preview"><NamePreview name={name} style={preview} /></div>
        <div className="vc-lad-name-fields">
            {nameStyleChoices.map(({ field, label, options }) => <div key={field} className="vc-lad-name-field">
                <span aria-hidden="true">{label}</span>
                <LabeledSelect aria-label={label} options={options} isDisabled={!canEdit} closeOnSelect maxVisibleItems={6}
                    isSelected={id => id === draft[field]} serialize={String} optionClassName="vc-lad-name-option-row"
                    select={(id: number) => {
                        clearHover(field);
                        update(withNameStyleChoice(draft, field, id));
                    }}
                    onClose={() => clearHover(field)}
                    renderOptionValue={() => options.find(option => option.value === draft[field])?.label}
                    renderOptionLabel={option => <span className="vc-lad-name-option"
                        onPointerEnter={event => {
                            if (event.pointerType !== "touch") setHovered({ field, id: option.value });
                        }}
                        onPointerLeave={() => clearHover(field, option.value)}>{option.label}</span>} />
            </div>)}
        </div>
        {draft.effectId === 1 && <label className="vc-lad-row">
            <input type="checkbox" disabled={!canEdit} checked={customColors} onChange={event => {
                const checked = event.currentTarget.checked;
                update({ ...draft, colors: checked ? nameStylePalette(draft.effectId, []) : [] });
            }} /> Use custom color
        </label>}
        {customColors && <div className="vc-lad-actions">
            {draft.colors.map((color, index) => <label className="vc-lad-swatch" key={index}>
                <span>{draft.colors.length === 1 ? "Color" : "Color " + (index + 1)}</span>
                <input type="color" disabled={!canEdit} value={hexColor(color)} onChange={event => {
                    const value = Number.parseInt(event.currentTarget.value.slice(1), 16);
                    update({ ...draft, colors: draft.colors.map((old, i) => i === index ? value : old) });
                }} />
            </label>)}
        </div>}
        {AccessibilityStore?.displayNameStylesEnabled === false && <p className="vc-lad-muted">
            Discord’s Display Name Styles accessibility setting is off. Turn it on to see the style.
        </p>}
        <div className="vc-lad-actions">
            <Button type="button" variant="secondary" disabled={!canEdit} onClick={() => update(value ? undefined : defaultNameStyle)}>
                {value ? "Reset style" : "Use default style"}
            </Button>
        </div>
    </div>;
}

interface TileProps {
    label: string;
    selected?: boolean;
    disabled: boolean;
    onSelect(): void;
    children: ReactNode;
}

function FallbackTile({ label, selected, disabled, onSelect, children }: TileProps) {
    return <button type="button" className="vc-lad-fallback-tile" aria-label={label} title={label}
        aria-pressed={!!selected} disabled={disabled} onClick={onSelect}>{children}</button>;
}

const NativeTile = ErrorBoundary.wrap(({ label, selected, disabled, onSelect, children }: TileProps) =>
    <DecorationGridItem title={label} aria-label={label} aria-pressed={!!selected} aria-disabled={disabled}
        isSelected={!!selected} onSelect={() => { if (!disabled) onSelect(); }}>{children}</DecorationGridItem>,
{ fallback: ({ wrappedProps }) => <FallbackTile {...wrappedProps} /> });

function Tile({ useNative, ...props }: TileProps & { useNative: boolean; }) {
    return <div className="vc-lad-tile">{useNative ? <NativeTile {...props} /> : <FallbackTile {...props} />}</div>;
}

function entrySources(entry?: WardrobeEntry): ImageSources | undefined {
    if (!entry || entry.type !== AVATAR_DECORATION) return;
    const { selection } = entry;
    switch (selection.kind) {
        case "decor": return getDecorImageSources(selection);
        case "discord": return getDiscordImageSources(selection.references[0]);
        case "gallery": return { staticUrl: selection.url };
    }
}

function Art({ src, fallback, icon, eager, placeholder }: { src?: string; fallback?: string; icon?: string; eager?: boolean; placeholder?: ReactNode; }) {
    const [failure, setFailure] = React.useState<{ source?: string; poster?: string; urls: string[]; }>();
    const failed = failure?.source === src && failure?.poster === fallback ? failure?.urls ?? [] : [];
    const displayed = [src, fallback].find(url => url && !failed.includes(url));
    return displayed ? <img src={displayed} alt="" draggable={false} loading={eager ? "eager" : "lazy"}
        referrerPolicy="no-referrer" onError={() => setFailure({ source: src, poster: fallback, urls: [...failed, displayed] })} />
        : placeholder ?? (icon && <span aria-hidden="true">{icon}</span>);
}

function FrameArt({ entry }: { entry: WardrobeEntry; }) {
    if (entry.type !== PROFILE_FRAME) return null;
    const layers = profileFrameArtwork(entry.item);
    if (!layers.length) return <span aria-hidden="true">{icons[PROFILE_FRAME]}</span>;
    return <div className="vc-lad-frame-art" aria-hidden="true">
        {layers.map(({ src, anchor, repeat, front }, i) => repeat
            ? <div key={i} className="vc-lad-frame-repeat" style={{ backgroundImage: `url("${src}")`, zIndex: front ? 1 : 0 }} />
            : <img key={i} className={"vc-lad-frame-" + anchor} src={src} alt="" draggable={false} loading="lazy"
                referrerPolicy="no-referrer" style={{ zIndex: front ? 1 : 0 }}
                onError={event => { event.currentTarget.hidden = true; }} />)}
    </div>;
}

function TileArt({ entry, thumbnail }: { entry: WardrobeEntry; thumbnail?: string; }) {
    const file = !thumbnail && entry.type === AVATAR_DECORATION && entry.selection.kind === "local" ? entry.selection.image : undefined;
    const [poster, setPoster] = React.useState<string>();
    React.useEffect(() => {
        if (!file) return;
        let cancelled = false;
        void createImageBitmap(file).then(bitmap => {
            try {
                if (cancelled) return;
                const canvas = document.createElement("canvas");
                const scale = 80 / Math.max(bitmap.width, bitmap.height);
                canvas.width = Math.max(1, Math.round(bitmap.width * scale));
                canvas.height = Math.max(1, Math.round(bitmap.height * scale));
                const context = canvas.getContext("2d");
                if (!context) return;
                context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
                setPoster(canvas.toDataURL("image/png"));
            } finally {
                bitmap.close();
            }
        }).catch(() => {});
        return () => { cancelled = true; };
    }, [file]);
    return <Art src={thumbnail ?? poster} icon={icons[entry.type]}
        placeholder={entry.type === PROFILE_FRAME ? <FrameArt entry={entry} /> : undefined} />;
}


function AvatarSample({ avatar, art, poster, status }: { avatar?: string; art?: string; poster?: string; status?: boolean; }) {
    return <div className="vc-lad-avatar-sample">
        {avatar && <img className="vc-lad-avatar-base" src={avatar} alt="" draggable={false} />}
        {art && <div className="vc-lad-avatar-overlay"><Art src={art} fallback={poster} eager /></div>}
        {status && <i />}
    </div>;
}

function PickerPreview({ choice, avatar, originalDecoration, activeSources, favorite, disabled, toggleFavorite }: {
    choice: PendingChoice;
    avatar?: string;
    originalDecoration?: string;
    activeSources?: ImageSources;
    favorite: boolean;
    disabled: boolean;
    toggleFavorite(): void;
}) {
    const { item, type } = choice;
    const [resolved, setResolved] = React.useState<{ entry: WardrobeEntry; images: ImageSources; }>();
    const local = item?.type === AVATAR_DECORATION && item.selection.kind === "local" ? item : undefined;
    React.useEffect(() => {
        if (!local || choice.sources || activeSources) return;
        let cancelled = false;
        void renderSources(local.selection, false).then(images => {
            if (!cancelled) setResolved({ entry: local, images });
        }, () => {});
        return () => { cancelled = true; };
    }, [local, choice.sources, activeSources]);
    const sources = choice.sources ?? activeSources ?? (resolved?.entry === item ? resolved?.images : undefined) ?? entrySources(item);
    const poster = sources?.staticUrl ?? item?.thumbnail ?? (!item && type === AVATAR_DECORATION ? originalDecoration : undefined);
    const art = AccessibilityStore?.useReducedMotion ? poster : sources?.animatedUrl ?? poster;
    const starLabel = favorite ? "Remove from favorites" : "Add to favorites";

    return <aside className="vc-lad-picker-preview" aria-label="Preview">
        {type === AVATAR_DECORATION ? <div className="vc-lad-avatar-examples" aria-hidden="true">
            <div className="vc-lad-avatar-main"><AvatarSample avatar={avatar} art={art} poster={poster} /></div>
            <div className="vc-lad-avatar-minis">
                {[false, false, true, true].map((status, i) => <AvatarSample key={i} avatar={avatar} art={poster} status={status} />)}
            </div>
        </div> : <div className={"vc-lad-native-example vc-lad-native-example-" + type} aria-hidden="true">
            <Art src={item?.thumbnail} icon={item ? icons[type] : undefined} eager
                placeholder={item?.type === PROFILE_FRAME ? <FrameArt entry={item} /> : undefined} />
            {!item && <NoEntrySignIcon />}
        </div>}
        <div className="vc-lad-preview-meta">
            <div className="vc-lad-preview-copy">
                <span>{pickerLabels[type]}</span>
                <strong>{item?.label ?? "None"}</strong>
                {!item && <span>Use your Discord profile</span>}
            </div>
            {item && <Button variant="none" size="iconOnly" type="button" title={starLabel} aria-label={starLabel}
                aria-pressed={favorite} disabled={disabled} onClick={toggleFavorite}>
                {favorite ? <FilledStarGlyph /> : <EmptyStarGlyph />}
            </Button>}
        </div>
    </aside>;
}

function AvatarImport({ disabled, onImport }: { disabled: boolean; onImport(selection?: Selection): void; }) {
    const [input, setInput] = React.useState("");
    const inputId = React.useId();
    const fileInput = React.useRef<HTMLInputElement>(null);
    return <div className="vc-lad-import">
        <h3>Import an avatar decoration</h3>
        <form className="vc-lad-form" onSubmit={event => {
            event.preventDefault();
            const selection = parseGalleryDecoration(input) ?? parseDecorArtwork(input);
            const ref = parseDiscordReference(input);
            onImport(selection ?? (ref ? { version: 1, kind: "discord", references: [ref] } : undefined));
        }}>
            <label htmlFor={inputId}>Decoration link, SKU, or asset hash</label>
            <div className="vc-lad-row">
                <input id={inputId} value={input} onChange={event => setInput(event.currentTarget.value)}
                    placeholder="Discord, Decor, or gallery image" disabled={disabled} />
                <Button type="submit" disabled={disabled || !input.trim()}>Preview</Button>
            </div>
        </form>
        <div className="vc-lad-actions">
            <Button type="button" variant="secondary" disabled={disabled} onClick={() => fileInput.current?.click()}>
                Choose PNG, APNG, or GIF
            </Button>
            <input hidden ref={fileInput} type="file" accept=".png,.apng,.gif,image/png,image/apng,image/gif" disabled={disabled}
                onChange={event => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = "";
                    if (file) onImport({ version: 1, kind: "local", filename: file.name, image: file });
                }} />
            <LinkButton href={GALLERY_PAGE} target="_blank" rel="noreferrer" variant="link">Open decoration gallery</LinkButton>
        </div>
        <p className="vc-lad-muted">From the gallery, copy the decoration’s image address, not the page address.</p>
    </div>;
}

export function WardrobePanel({ showTitle = true, onClose }: { showTitle?: boolean; onClose?: () => void; }) {
    const user = UserStore.getCurrentUser();
    const userId = user?.id;
    const active = useActive();
    const equipped = useEquipped(userId);
    const appearance = useAppearance();
    const nameStyle = useLocalNameStyle(userId);
    const favorites = useFavorites();
    const history = useHistory(userId);
    const syncing = useSyncStatus().share;
    const [undo, setUndo] = React.useState<WardrobeDraft>();
    const [mode, setMode] = React.useState<"avatar" | "appearance" | "name">("avatar");
    const [draft, setDraft] = React.useState<WardrobeDraft>({});
    const [previewType, setPreviewType] = React.useState<CosmeticType>(AVATAR_DECORATION);
    const [search, setSearch] = React.useState("");
    const [importOpen, setImportOpen] = React.useState(false);
    const [busy, setBusy] = React.useState(false);
    const [presets, setPresets] = React.useState<LookPreset[]>([]);
    const [status, setStatus] = React.useState("");
    const [error, setError] = React.useState("");
    const [collections, setCollections] = React.useState<DecorCollection[]>();
    const [catalogError, setCatalogError] = React.useState("");
    const [catalogRetry, setCatalogRetry] = React.useState(0);
    const [nativeTiles, setNativeTiles] = React.useState(() => !!DecorationGridItem);

    const hasOverrides = !!active || !!nameStyle || !!Object.keys(equipped ?? {}).length || !!(appearance?.saved.avatar || appearance?.saved.banner || appearance?.saved.background || appearance?.saved.colors || appearance?.saved.bannerHidden || appearance?.saved.splitProfileGradients);
    const dirty = hasWardrobeDraft(draft);
    const disabled = busy || !userId;
    const avatar = user ? IconUtils.getUserAvatarURL(user, false, 256) : undefined;
    const avatarDecoration = user?.avatarDecorationData;
    const originalDecoration = avatarDecoration ? IconUtils.getAvatarDecorationURL({ avatarDecoration, size: 256 }) : undefined;
    const wearing = React.useMemo(() => pickerTypes.flatMap<WardrobeEntry>(type => {
        if (type === AVATAR_DECORATION) return active
            ? [avatarEntry(active.selection, active.label, active.sources.staticUrl.length < 128_000 ? active.sources.staticUrl : undefined)] : [];
        const item = equipped?.[type];
        return item ? [nativeEntry(item)] : [];
    }), [active, equipped]);
    const groups = React.useMemo(() => buildPickerGroups(favorites, history,
        [...Object.values(draft.picks ?? {}).flatMap(({ item }) => item ? [item] : []), ...wearing], collections ?? [], search),
    [favorites, history, wearing, draft.picks, collections, search]);
    const choice: PendingChoice = draft.picks?.[previewType] ?? { type: previewType, item: wearing.find(item => item.type === previewType) };
    const displayedNameStyle = Object.hasOwn(draft, "nameStyle") ? draft.nameStyle : nameStyle;
    const favoriteKeys = new Set(favorites.map(entry => entry.key));

    React.useEffect(() => {
        setDraft({});
        setUndo(undefined);
        setError("");
        setStatus("");
        setPreviewType(AVATAR_DECORATION);
    }, [userId]);

    React.useEffect(() => {
        let cancelled = false;
        setPresets([]);
        if (userId) void listLookPresets(userId).then(entries => {
            if (!cancelled) setPresets(entries);
        }, () => {
            if (!cancelled) setError("Couldn't open your saved looks.");
        });
        return () => { cancelled = true; };
    }, [userId]);

    React.useEffect(() => {
        if (nativeTiles || mode !== "avatar") return;
        let cancelled = false;
        void Promise.resolve().then(() => requireAvatarDecorationModal()).then(() => {
            if (!cancelled && !document.activeElement?.closest(".vc-lad-picker-grid")) setNativeTiles(!!DecorationGridItem);
        }, () => {});
        return () => { cancelled = true; };
    }, [nativeTiles, mode]);

    React.useEffect(() => {
        if (mode !== "avatar" || collections) return;
        let cancelled = false;
        void loadDecorCatalog().then(catalog => {
            if (!cancelled) setCollections(catalog);
        }, error => {
            if (!cancelled) setCatalogError(error instanceof Error ? error.message : "Couldn't load Decor presets.");
        });
        return () => { cancelled = true; };
    }, [mode, collections, catalogRetry]);

    async function run(work: () => Promise<boolean>, message: string, onSuccess?: () => void) {
        if (!userId || busy) return false;
        setBusy(true);
        setError("");
        setStatus("");
        try {
            if (await work()) {
                setStatus(message);
                onSuccess?.();
                return true;
            }
        } catch (error) {
            setError(errorMessage(error));
        } finally {
            setBusy(false);
        }
        return false;
    }

    const currentLook = (): LocalLook => ({
        avatar: getActive()?.selection, equipped: getOwnItems() ?? {}, nameStyle: getOwnStyle(), appearance: getAppearance()?.saved
    });

    function savePreset(name: string) {
        return run(async () => {
            if (!userId) return false;
            const result = await saveLookPreset(userId, name, mergeWardrobeDraft(currentLook(), draft));
            if (UserStore.getCurrentUser()?.id !== userId) return false;
            setPresets(result);
            return true;
        }, "Look saved.");
    }

    function loadPreset(entry: LookPreset) {
        let skipped: string[] = [];
        return run(async () => {
            const result = await prepareLookPreset(entry.look);
            if (UserStore.getCurrentUser()?.id !== userId) return false;
            skipped = result.skipped;
            setUndo(draft);
            setDraft(result.draft);
            setPreviewType(AVATAR_DECORATION);
            return true;
        }, "Look loaded into the draft.", () => {
            if (skipped.length) setError("Some saved items couldn’t load (" + skipped.join(", ") + "). Those items will stay unchanged.");
        });
    }

    function removePreset(entry: LookPreset) {
        void run(async () => {
            if (!userId) return false;
            const result = await deleteLookPreset(userId, entry.id);
            if (UserStore.getCurrentUser()?.id !== userId) return false;
            setPresets(result);
            return true;
        }, "Saved look deleted.");
    }

    function resetAll() {
        if (!userId || !hasOverrides && !dirty) return;
        setUndo(draft);
        const picks: WardrobeDraft["picks"] = {};
        for (const type of pickerTypes) picks[type] = { type };
        setDraft({ picks, nameStyle: undefined, appearance: clearedAppearance });
    }

    function undoReset() {
        if (!undo) return;
        setDraft(undo);
        setUndo(undefined);
    }

    function apply() {
        if (!userId || !dirty) return;
        let skipped: string[] = [];
        void run(() => publishAfterApply(async () => {
            const cosmetics = Object.values(draft.picks ?? {}).filter(choice => choice.type !== AVATAR_DECORATION);
            const result = await saveLocalLook(userId, () => {
                const merged = mergeWardrobeDraft(currentLook(), draft);
                const changes: Partial<LocalLook> = {};
                if (draft.picks?.[AVATAR_DECORATION]) changes.avatar = merged.avatar;
                if (cosmetics.length) changes.equipped = merged.equipped;
                if (Object.hasOwn(draft, "nameStyle")) changes.nameStyle = merged.nameStyle;
                if (draft.appearance) changes.appearance = draft.appearance;
                return changes;
            }, true);
            skipped = result.skipped;
            if (!result.saved) return false;
            for (const { item } of cosmetics) if (item) void recordRecent(userId, item);
            return true;
        }), "Look updated.", () => {
            setDraft({});
            setUndo(undefined);
            if (skipped.length) setError("Couldn’t apply " + skipped.join(", ") + ". Those items stayed unchanged.");
            else onClose?.();
        });
    }

    function stageAppearance(change: Appearance) {
        setUndo(undefined);
        setDraft(current => {
            const images = { ...current.images };
            for (const slot of ["avatar", "banner", "background"] as const) {
                if (Object.hasOwn(change, slot) && !change[slot]) delete images[slot];
            }
            return { ...current, images, appearance: { ...current.appearance, ...change } };
        });
    }

    function importProfileImage(slot: ProfileImageSlot, file: File) {
        void run(async () => {
            const image = await readProfileImage(file);
            const sources = await loadProfileImageSources(image);
            if (!sources || UserStore.getCurrentUser()?.id !== userId) return false;
            setUndo(undefined);
            setDraft(current => ({
                ...current,
                appearance: { ...current.appearance, [slot]: image },
                images: { ...current.images, [slot]: sources }
            }));
            return true;
        }, "");
    }

    function previewImport(selection?: Selection) {
        if (!selection) {
            setStatus("");
            setError("Enter a Discord decoration URL, item SKU, asset hash, or direct Decor or gallery image link.");
            return;
        }
        void run(async () => {
            if (selection.kind === "gallery" && !IS_WEB) {
                const directives = ["img-src"];
                if (!await VencordNative.csp.isDomainAllowed(selection.url, directives)) {
                    const result = await VencordNative.csp.requestAddOverride(selection.url, directives, "Local Wardrobe");
                    if (result === "ok") throw new Error("Gallery images are allowed now. Fully restart Vesktop, then paste the link again.");
                    throw new Error("Gallery images aren't enabled. You can still import a PNG, APNG, or GIF from disk.");
                }
            }
            const sources = await renderSources(selection, true);
            if (UserStore.getCurrentUser()?.id !== userId) return false;
            const label = selection.kind === "local" ? selection.filename
                : selection.kind === "discord" ? selection.label ?? referenceLabel(selection.references[0]) : selection.label;
            const item = avatarEntry(selection, label, sources.staticUrl.length < 128_000 ? sources.staticUrl : undefined);
            select(AVATAR_DECORATION, item, sources);
            return true;
        }, "Preview ready. Select Apply to wear it.");
    }

    function select(type: CosmeticType, item?: WardrobeEntry, sources?: ImageSources) {
        setPreviewType(type);
        setUndo(undefined);
        setDraft(current => ({ ...current, picks: { ...current.picks, [type]: { type, item, sources } } }));
        setError("");
        setStatus("");
    }

    const noMatches = !!search.trim() && !groups.length;
    return <section className="vc-lad-panel" aria-label="Local Wardrobe">
        {showTitle && <h2 className="vc-lad-title">Local Wardrobe</h2>}
        <div className="vc-lad-wardrobe-heading">
            <nav className="vc-lad-tabs" aria-label="Wardrobe sections">
                {([["avatar", "Avatar"], ["appearance", "Profile appearance"], ["name", "Display Name"]] as const).map(([id, label]) =>
                    <button className="vc-lad-tab" key={id} type="button" disabled={busy} aria-pressed={mode === id}
                        onClick={() => { setMode(id); setStatus(""); setError(""); }}>{label}</button>)}
            </nav>
            <div className="vc-lad-wardrobe-tools">
                <p className="vc-lad-secondary-text">{syncing ? "Look sharing on" : "Look sharing off"}</p>
                <SavedLooks key={userId} entries={presets} disabled={disabled} save={savePreset} load={loadPreset} remove={removePreset} />
            </div>
        </div>
        {mode === "avatar" ? <>
            <div className="vc-lad-picker">
                <div className="vc-lad-picker-browser">
                    <input className="vc-lad-search" aria-label="Search cosmetics" type="search" placeholder="Search cosmetics"
                        value={search} onChange={event => setSearch(event.currentTarget.value)} />
                    <div className="vc-lad-picker-scroll" tabIndex={0} role="region" aria-label="Cosmetic categories">
                        {groups.map(group => {
                            const { type } = group;
                            const tile = { useNative: nativeTiles, disabled };
                            return <section key={group.key} className="vc-lad-picker-group">
                                <h3>{group.title}</h3>
                                {group.caption && <p className="vc-lad-muted">{group.caption}</p>}
                                {type === AVATAR_DECORATION && importOpen && <AvatarImport disabled={disabled} onImport={previewImport} />}
                                <div className="vc-lad-picker-grid">
                                    {type !== undefined && <Tile {...tile} label={"None · " + group.title}
                                        selected={draft.picks?.[type] ? !draft.picks[type]?.item : !wearing.some(item => item.type === type)}
                                        onSelect={() => select(type)}>
                                        <NoEntrySignIcon /><span>None</span>
                                    </Tile>}
                                    {type === AVATAR_DECORATION && <Tile {...tile} label="Import an avatar decoration"
                                        onSelect={() => setImportOpen(open => !open)}>
                                        <PlusIcon /><span>Import</span>
                                    </Tile>}
                                    {group.items.map(item => {
                                        const thumbnail = item.thumbnail ?? (item.type === AVATAR_DECORATION && isEntryWorn(item, active, equipped)
                                            ? active?.sources.staticUrl : entrySources(item)?.staticUrl);
                                        return <Tile {...tile} key={item.key} label={item.label}
                                            selected={draft.picks?.[item.type] ? draft.picks[item.type]?.item?.key === item.key : isEntryWorn(item, active, equipped)}
                                            onSelect={() => select(item.type, item)}>
                                            <div className={"vc-lad-tile-art vc-lad-tile-art-" + item.type}>
                                                <TileArt entry={item} thumbnail={thumbnail} />
                                            </div>
                                            {favoriteKeys.has(item.key) && <span className="vc-lad-tile-star" aria-hidden="true"><FilledStarGlyph /></span>}
                                        </Tile>;
                                    })}
                                </div>
                            </section>;
                        })}
                        {noMatches && <p className="vc-lad-muted">No cosmetics match your search.</p>}
                        {!collections && (catalogError ? <div className="vc-lad-section">
                            <p className="vc-lad-muted">Decor presets are unavailable.</p>
                            <Button size="small" variant="secondary" onClick={() => { setCatalogError(""); setCatalogRetry(count => count + 1); }}>
                                Try again
                            </Button>
                        </div> : <p className="vc-lad-muted" role="status">Loading Decor presets…</p>)}
                    </div>
                </div>
                <PickerPreview choice={choice} avatar={avatar} originalDecoration={originalDecoration}
                    activeSources={choice.item?.type === AVATAR_DECORATION && isEntryWorn(choice.item, active, equipped) ? active?.sources : undefined}
                    favorite={!!choice.item && favoriteKeys.has(choice.item.key)} disabled={disabled}
                    toggleFavorite={() => {
                        const item = choice.item;
                        if (!userId || !item) return;
                        const favorite = !favoriteKeys.has(item.key);
                        void run(() => setFavorite(userId, item, favorite), favorite ? "Added to favorites." : "Removed from favorites.");
                    }} />
            </div>
        </> : mode === "name" ? <NameStyleEditor userId={userId} name={user?.globalName || user?.username || "Display Name"}
            value={displayedNameStyle} disabled={busy}
            update={style => {
                setUndo(undefined);
                setDraft(current => ({ ...current, nameStyle: style }));
            }} /> : null}
        <div hidden={mode !== "appearance"}>
            <ProfileAppearanceEditor key={userId} disabled={disabled}
                avatar={user ? getNativeAvatar(() => IconUtils.getUserAvatarURL(user, false, 256)) : undefined}
                name={user?.globalName || user?.username || "Your profile"} changes={draft.appearance ?? {}} images={draft.images ?? {}}
                update={stageAppearance} importImage={importProfileImage} />
        </div>
        {error && <p className="vc-lad-error" role="alert">{error}</p>}
        {(busy || status) && <p className="vc-lad-muted" role="status">{busy ? "Updating wardrobe…" : status}</p>}
        <footer className="vc-lad-picker-footer">
            <div className="vc-lad-actions">
                <Button variant="secondary" size="iconOnly" type="button" aria-label="Reset all" title="Reset all"
                    disabled={disabled || !hasOverrides && !dirty} onClick={resetAll}><TrashGlyph /></Button>
                {undo && <Button variant="secondary" disabled={disabled} onClick={undoReset}>Undo</Button>}
            </div>
            <div className="vc-lad-actions">
                <Button variant="secondary" disabled={busy || !onClose && !dirty}
                    onClick={() => {
                        setDraft({});
                        setUndo(undefined);
                        setStatus("");
                        setError("");
                        onClose?.();
                    }}>Cancel</Button>
                <Button disabled={disabled || !dirty} onClick={apply}>Apply</Button>
            </div>
        </footer>
    </section>;
}
