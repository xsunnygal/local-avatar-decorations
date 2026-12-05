/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import { showNotification } from "@api/Notifications";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import definePlugin, { OptionType } from "@utils/types";
import { Menu, Modal, openModal, React } from "@webpack/common";
import type { ComponentType, ReactNode } from "react";

import { entryFromShopPreview, referencesFromAvatar } from "./assets";
import type { ShopPreview, WardrobeEntry } from "./assets";
import { clearFavoritesSession, loadFavorites, setFavorite, useFavorites } from "./favorites";
import { clearHistorySession, loadHistory } from "./history";
import { EmptyStarGlyph, FilledStarGlyph, ShirtGlyph } from "./icons";
import type { NativeIconButton, NativeTooltip } from "./icons";
import { clearAppearance, getProfileAvatar, loadAppearance, useProfileAvatar, useProfileBanner, useProfileImage, useProfileSurfaceStyle } from "./appearance";
import { clearLocalNameStyle, loadLocalNameStyle, useRenderedNameStyle } from "./nameStyles";
import { patches } from "./patches";
import { clearRelaySession, loadRelay } from "./relayClient";
import { RelaySettings } from "./relaySettings";
import { clearSession, currentUserId, isEnabled, loadCurrent, setSelection, start, stop, useAccountUrl, useActive, useAvatarUrl } from "./state";
import { errorMessage, isEntryWorn, WardrobePanel, wearEntry } from "./wardrobe";
import { clearLocalWearables, getLocalProfileItem, hasLocalProfileTheme, loadLocalWearables, useEquipped, useLocalDisplayProfile, useLocalNameplate } from "./wearables";

const AccountProfileAvatar = ErrorBoundary.wrap(function AccountProfileAvatar({ Component, user, src, ...props }: {
    Component: ComponentType<{ src?: string; }>;
    user: { id?: string; };
    src?: string;
}) {
    return <Component {...props} src={useProfileImage(user?.id, "avatar", false) ?? src} />;
}, { noop: true });

function ShopWearButton({ entry }: { entry: WardrobeEntry; }) {
    const active = useActive();
    const [busy, setBusy] = React.useState(false);
    const [error, setError] = React.useState("");
    const userId = currentUserId();
    const equipped = useEquipped(userId);
    const wearing = isEntryWorn(entry, active, equipped);

    async function wear() {
        if (!userId || busy || wearing) return;
        setBusy(true);
        setError("");
        try {
            await wearEntry(userId, entry);
        } catch (error) {
            setError(errorMessage(error));
        } finally {
            setBusy(false);
        }
    }

    return <div className="vc-lad-shop-wear">
        <Button type="button" variant="secondary" disabled={!userId || busy || wearing} onClick={event => {
            event.stopPropagation();
            void wear();
        }}>
            {wearing ? "Wearing" : busy ? "Applying…" : "Wear"}
        </Button>
        {error && <span className="vc-lad-error" role="alert">{error}</span>}
    </div>;
}

function ShopFavoriteButton({ entry, IconButton }: { entry: WardrobeEntry; IconButton: NativeIconButton; }) {
    const favorites = useFavorites();
    const userId = currentUserId();
    const [busy, setBusy] = React.useState(false);
    const starred = favorites.some(item => item.key === entry.key);
    const label = starred ? "Remove " + entry.label + " from Local Wardrobe" : "Favorite " + entry.label + " in Local Wardrobe";

    async function toggle() {
        if (!userId || busy) return;
        setBusy(true);
        try {
            await setFavorite(userId, entry, !starred);
        } catch (error) {
            void showNotification({ title: "Local Wardrobe", body: errorMessage(error), noPersist: true });
        } finally {
            setBusy(false);
        }
    }

    return <IconButton title={label} aria-label={label} aria-pressed={starred} size="sm" variant="overlay-secondary"
        icon={starred ? FilledStarGlyph : EmptyStarGlyph} disabled={!userId || busy} onClick={event => {
            event?.stopPropagation();
            void toggle();
        }} />;
}

const ShopWearControl = ErrorBoundary.wrap(({ preview }: { preview: ShopPreview; }) => {
    const entry = entryFromShopPreview(preview);
    return entry ? <ShopWearButton key={entry.key} entry={entry} /> : null;
}, { noop: true });

const ShopFavoriteControl = ErrorBoundary.wrap(({ preview, IconButton }: { preview: ShopPreview; IconButton: NativeIconButton; }) => {
    const entry = entryFromShopPreview(preview);
    return entry ? <ShopFavoriteButton key={entry.key} entry={entry} IconButton={IconButton} /> : null;
}, { noop: true });

function renderShopWear(preview: ShopPreview) {
    return <ShopWearControl preview={preview} />;
}

function renderShopFavorite(preview: ShopPreview, IconButton: NativeIconButton) {
    return <ShopFavoriteControl preview={preview} IconButton={IconButton} />;
}

const SettingsPanel = ErrorBoundary.wrap(WardrobePanel, { noop: false });

function openWardrobe() {
    openModal(props => <Modal {...props} title="Local Wardrobe" size="lg">
        <SettingsPanel showTitle={false} onClose={props.onClose} />
    </Modal>, { modalKey: "vc-local-wardrobe" });
}

const ProfileWardrobeButton = ErrorBoundary.wrap(({ Tooltip, IconButton }: { Tooltip: NativeTooltip; IconButton: NativeIconButton; }) =>
    <Tooltip text="Open Local Wardrobe" ariaHidden>
        <IconButton icon={ShirtGlyph} size="sm" variant="icon-only" aria-label="Open Local Wardrobe" aria-haspopup="dialog"
            onClick={event => {
                event?.stopPropagation();
                try {
                    openWardrobe();
                } catch (error) {
                    console.warn("[LocalAvatarDecorations]", error);
                }
            }} />
    </Tooltip>, { noop: true });

function renderProfileWardrobe(collapseControl: ReactNode, Tooltip: NativeTooltip, IconButton: NativeIconButton) {
    return <div className="vc-lad-profile-actions">
        <ProfileWardrobeButton Tooltip={Tooltip} IconButton={IconButton} />
        {collapseControl}
    </div>;
}

const settings = definePluginSettings({
    decoration: {
        type: OptionType.COMPONENT,
        component: () => isEnabled()
            ? <SettingsPanel />
            : <p>Enable LocalAvatarDecorations and restart Discord to use the picker.</p>
    },
    relay: {
        type: OptionType.COMPONENT,
        component: RelaySettings
    }
});

const plugin = definePlugin({
    name: "LocalAvatarDecorations",
    description: "Wear anything from the shop and look like a cutie patootie!",
    authors: [{ name: "LocalAvatarDecorations contributors", id: 0n }],
    settings,
    patches,
    start() {
        start();
        void loadLocalWearables();
        void loadAppearance();
        void loadFavorites();
        void loadHistory(currentUserId());
        void loadLocalNameStyle();
        void loadRelay();
    },
    stop() {
        clearRelaySession();
        stop();
        clearLocalWearables();
        clearAppearance();
        clearFavoritesSession();
        clearHistorySession();
        clearLocalNameStyle();
    },
    useAvatarUrl,
    useAccountUrl,
    renderShopWear,
    renderShopFavorite,
    renderProfileWardrobe,
    useLocalNameplate,
    useLocalDisplayProfile,
    hasLocalProfileTheme,
    useRenderedNameStyle,
    getProfileAvatar,
    AccountProfileAvatar,
    useProfileAvatar,
    useProfileBanner,
    useProfileSurfaceStyle,
    getLocalProfileItem,

    toolboxActions: {
        "Open Local Wardrobe": openWardrobe
    },

    flux: {
        CONNECTION_OPEN: () => {
            void loadCurrent();
            void loadLocalWearables();
            void loadAppearance();
            void loadFavorites();
            void loadHistory(currentUserId());
            void loadLocalNameStyle();
            void loadRelay();
        },
        LOGOUT: () => {
            clearRelaySession();
            clearSession();
            clearLocalWearables();
            clearAppearance();
            clearFavoritesSession();
            clearHistorySession();
            clearLocalNameStyle();
        }
    },

    contextMenus: {
        "user-context": (children, { user }) => {
            const avatar = user?.avatarDecorationData ?? user?.avatarDecoration;
            const userId = currentUserId();
            if (!avatar || !userId) return;

            const references = referencesFromAvatar(avatar);
            if (!references.length) return;
            children.push(<Menu.MenuGroup>
                <Menu.MenuItem id="vc-lad-wear" label="Wear this decoration locally" action={() => {
                    const notify = (body: string) => showNotification({ title: "Local Avatar Decorations", body, noPersist: true });
                    void setSelection(userId, { version: 1, kind: "discord", references })
                        .then(applied => applied ? notify("Decoration equipped.") : undefined,
                            error => notify(errorMessage(error)))
                        .catch(error => console.warn("[LocalAvatarDecorations]", error));
                }} />
            </Menu.MenuGroup>);
        }
    }
});

export default plugin;
