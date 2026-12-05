/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export const patches = [
    {
        find: "isAvatarDecorationAnimating:",
        replacement: {
            // Keep Discord's memo and any earlier decoration hooks intact.
            match: /(?<={user:(\i),[^{}]{0,192}avatarDecorationOverride:(\i)[^{}]{0,192}\}=\i,[\s\S]{1,1800}?avatarDecorationSrc:)([^;{}]{1,300}?)(?=,isAvatarDecorationAnimating:(\i))/,
            replace: "$self.useAvatarUrl($1,$2,$4,$3)"
        }
    },
    {
        find: "#{intl::USER_PROFILE_ACCOUNT_POPOUT_BUTTON_A11Y_LABEL}",
        replacement: {
            // Evaluate the native path first because Decor may add its own React hook inside it.
            match: /(?<=currentUser:(\i),[^{}]{1,240}avatarDecoration:\i[^{}]{1,180}\}=\i,[^;]{0,240})(\(0,\i\.\i\)\(\{avatarDecoration:[^,]{1,160},size:[^{}]{1,130}\}\))/,
            replace: "$self.useAccountUrl($1,$2)"
        }
    },
    {
        find: '"data-testid":"collectibles-shop-product-details-modal"',
        replacement: {
            // Add a sibling immediately after the native purchase area in the Shop's left panel.
            match: /(\(0,\i\.jsx\)\(\i\.Info,\{\.\.\.(\i)\}\)\}\),\(0,\i\.jsx\)\(\i,\{\.\.\.\2\}\))(?=[,\]])/,
            replace: "$1,$self.renderShopWear($2)"
        }
    },
    {
        find: ".collectibles?.nameplate)??",
        group: true,
        replacement: [
            {
                // Subscribe outside the memo so native and other plugins' hooks still run every render.
                match: /(?<={user:(\i),guildId:\i\}=\i,[^;]{1,480};)return(?=\s+[^;]{0,480}?\.useMemo\([\s\S]{1,380}?\.collectibles\?\.nameplate\)\?\?)/,
                replace: "let vcLadNameplate=$self.useLocalNameplate($1);return"
            },
            {
                match: /(?<=\(0,\i\.\i\)\()(\i\?\.collectibles\?\.nameplate)(?=\)\?\?)/,
                replace: "vcLadNameplate??$1"
            },
            {
                match: /(?<=vcLadNameplate\?\?\i\?\.collectibles\?\.nameplate\)[\s\S]{1,150}?,\[)[^\]]{0,110}(?=\]\))/,
                replace: (dependencies: string) => dependencies ? "vcLadNameplate," + dependencies : "vcLadNameplate"
            }
        ]
    },
    {
        find: "getPreviewPronouns(",
        replacement: {
            // Wrap the completed selector. Its dependency list may be extended by other plugins.
            match: /(\bfunction \i\((\i),\i\)\{return\s*)(\(0,\i\.\i\)\(\[[^\]{};]{1,160}\],\(\)=>null==\2\?null:[^{};]{1,420}\))(?=;?\})/,
            replace: "$1 $self.useLocalDisplayProfile($3,$2)"
        }
    },
    {
        find: /if\(null==\i\)return;let \i=\i\.\i\.getProduct\(\i\);if\(\(0,\i\.\i\)\(\i\?\.items\[0\]\)\)return \i\.items\[0\];let \i=\i\.\i\.getPurchase\(/,
        all: true,
        replacement: {
            // Both the frame and effect renderers share this product/purchase lookup shape.
            match: /(\(\)=>\{if\(null==(\i)\)return;)(?=let \i=\i\.\i\.getProduct\(\2\);if\(\(0,\i\.\i\)\(\i\?\.items\[0\]\)\)return \i\.items\[0\];let \i=\i\.\i\.getPurchase\(\2\))/,
            replace: "$1let vcLocalItem=$self.getLocalProfileItem($2);if(vcLocalItem)return vcLocalItem;"
        }
    },
    {
        find: '"data-testid":"collectibles-shop-product-details-modal"',
        replacement: {
            // The product/variant button at this position is the native wishlist control.
            match: /(?<=previewingProduct:(\i),selectedProduct:(\i),selectedVariantIndex:\i,selectedBundleSlide:(\i)[^}]{5,300}\}=\i[\s\S]{1,6500})(\(0,\i\.jsx\)\(\i\.\i,\{product:\i,selectedVariantIndex:\i,variant:"overlay-secondary",size:"sm",onTrackClick:\i\}\))(?=,\(0,\i\.jsx\)\(\i\.\i,\{skuId:[^{}]{1,300}\}\),\(0,\i\.jsx\)\((\i\.\i),\{"aria-label":[^{}]{1,250}variant:"overlay-secondary",size:"sm"\}\))/,
            replace: "$4,$self.renderShopFavorite({previewingProduct:$1,selectedProduct:$2,selectedBundleSlide:$3},$5)"
        }
    },
    {
        find: '"profile-editing-avatar-decoration-error"',
        replacement: {
            // Keep the existing collapse control as part of the header's action group.
            match: /(\(0,\i\.jsx\)\((\i\.\i),\{text:[^,]{1,120},ariaHidden:!0,children:\(0,\i\.jsx\)\((\i\.\i),\{buttonRef:\i,"aria-label":[^,]{1,120},icon:\i\.\i,onClick:\i,"aria-controls":\i,"aria-expanded":!0,variant:"icon-only",size:"sm"\}\)\}\))(?=,\(0,\i\.jsx\)\(\i,\{selectedGuildId:\i\?\?null,originGuildId:\i,onChange:)/,
            replace: "$self.renderProfileWardrobe($1,$2,$3)"
        }
    },
    {
        find: 'location:"useDisplayNameStyles"',
        replacement: {
            // Keep Discord's explicit editor previews and accessibility setting in control.
            match: /(\breturn )(\i\|\|\i)\?(void 0!==(\i)\?null===\4&&null!=\i\?(\i)\?\.displayNameStyles:\4:\i\?\.displayNameStyles\?\?\5\?\.displayNameStyles):null/,
            replace: "let vcLocalNameStyle=$self.useRenderedNameStyle($5?.id);$1$2?void 0===$4&&vcLocalNameStyle?vcLocalNameStyle:$3:null"
        }
    },
    {
        find: /avatarOverride:\i\}=.{0,50}?shouldAnimate:/,
        replacement: {
            // Wrap the completed URL memo, not its callback. Keep pending avatar previews separate.
            match: /(?<={user:(\i),[^{}]{0,192}avatarOverride:\i[^{}]{0,90}\}=\i,[\s\S]{0,1250}?avatarSrc:)(?=[^;]{1,380}?\((\i),\i,\1,\{canAnimate:)([^;]{1,570}?)(?=,isAvatarAnimating:(\i))/,
            replace: "$self.useProfileAvatar($1,$2,$4,$3)"
        }
    },
    {
        find: "getUserAvatarURL:",
        replacement: {
            match: /\breturn ((?:\i\.\i\(\i,)?\i\((\i),(\i)(?:,\i)+\)\)?\?\?\i\(\2\.id,\2\.discriminator,[^;{}]{1,100}\))(?=\})/,
            replace: "return $self.getProfileAvatar($2,$3,$1)"
        }
    },
    {
        find: "#{intl::USER_PROFILE_ACCOUNT_POPOUT_BUTTON_A11Y_LABEL}",
        replacement: {
            match: /(\i),\{(size:\i\.\i\.SIZE_32),src:(\i)\.getAvatarURL(?=\([^()]{1,80}\),avatarDecoration:)/,
            replace: "$self.AccountProfileAvatar,{Component:$1,user:$3,$2,src:$3.getAvatarURL"
        }
    },
    {
        find: '"SHOULD_LOAD"',
        replacement: {
            match: /(?:\i\.\i\(\i,\i,\(\)=>)?(\i)\?\.getPreviewBanner\((\i),(\i),\i\)\)?(?=,\[)/,
            replace: "$self.useProfileBanner($1,$2,$3,$&)"
        }
    },
    {
        find: /\?\.canEditThemes&&!\i\)return\{theme:\i,primaryColor:null,secondaryColor:null\}/,
        replacement: {
            // Let the renderer use a local palette without unlocking native Nitro editing.
            match: /!(\i)\?\.canEditThemes&&!\i(?=\)return\{theme:\i,primaryColor:null,secondaryColor:null\})/,
            replace: "$&&&!$self.hasLocalProfileTheme($1)"
        }
    },
    {
        find: "has-animated-banner",
        replacement: {
            match: /(?<=\{user:(\i),displayProfile:\i,[^{};]{1,450}pendingThemeColors:(\i)[^{};]{1,340}\}=\i,[^;]{1,700}profileThemeClassName:(\i)[^;]{1,1100};return[\s\S]{1,380}style:\{\.\.\.\i,\.\.\.\i[^}]{0,80}\}[^{};]{0,160}children:\(0,\i\.jsx\)\("div",\{className:[^{};]{1,140}?)(?=,children:\(0,\i\.jsx\))/,
            replace: ",...$self.useProfileSurfaceProps($1?.id,$2,$3)"
        }
    },
    {
        find: ".profileHeaderBannerContainer,children:",
        replacement: {
            // The full modal has a separate, opaque identity card on its left.
            match: /(?<=\b\i=\{user:(\i),displayProfile:\i,[^{};]{1,330}avatarOverride:\i\},[^;]{1,400};return\(0,\i\.jsxs\)\("main",\{className:[^{};]{1,140}?,ref:\i,"aria-busy":\i)(?=,children:\[\(0,\i\.jsxs\)\("div",\{className:\i\.profileHeader,)/,
            replace: ',...$self.useProfileSurfaceProps($1?.id),"data-vc-lad-profile-card":""'
        }
    },
    {
        find: '"--custom-cutout-radius"',
        replacement: {
            // Keep the header geometry and avatar cutout, but mark the artwork and its solid fallback.
            match: /(?<=children:\(0,\i\.jsxs?\)\("div",\{className:[^{};]{1,150}?,style:\{\.\.\.\i,backgroundImage:null!=\i[^;]{1,175}?backgroundColor:\i\})(?=,onMouseMove:)/,
            replace: ',"data-vc-lad-banner-fill":""'
        }
    }
];
