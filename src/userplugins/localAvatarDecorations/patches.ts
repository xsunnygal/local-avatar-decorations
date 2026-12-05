/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export const patches = [
    {
        find: "isAvatarDecorationAnimating:",
        group: true,
        replacement: [
            {
                // Add a render-only subscription where the shared avatar hook unpacks its props.
                match: /({user:(\i),[^{}]{0,192}avatarDecorationOverride:\i[^{}]{0,192}\}=\i,)(?=\[)/,
                replace: "$1vcLocalAvatar=$self.useAvatarSources($2),"
            },
            {
                // Use the local URL on the regular avatar, leaving explicit Shop previews alone.
                match: /(?<=avatarDecorationOverride:(\i)[^;]{1,950})(?<=\.useMemo\(\(\)=>)(?=[^;]{1,250}?\{avatarDecoration:[^,]{1,160},canAnimate:(\i),size:\i\})/,
                replace: "void 0===$1&&vcLocalAvatar?$self.urlFor(vcLocalAvatar,$2):"
            },
            {
                match: /(?<=\{avatarDecoration:[^,]{1,160},canAnimate:\i,size:\i\}\),\[)/,
                replace: "vcLocalAvatar,"
            }
        ]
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
        replacement: {
            // Convert the selected nameplate with the same palette and asset code as an equipped nameplate.
            match: /return (\i\.useMemo\(\(\)=>\{if\(null!=(\i)\)return(\(0,\i\.\i\))\(\i\?\.collectibles\?\.nameplate\)\?\?\2\.nameplate\},\[\i,\2\]\))/,
            replace: "let vcRealNameplate=$1,vcLocalNameplate=$self.useLocalNameplate($2);return vcLocalNameplate?$3(vcLocalNameplate):vcRealNameplate"
        }
    },
    {
        find: "getPreviewPronouns(",
        replacement: {
            // Override a copy of the reactive display model, not the account or profile stores.
            match: /\breturn\s*(\(0,\i\.\i\)\(\[\i\.default,\i\.\i\],\(\)=>null==(\i)\?null:\i\(\2,\i,\[\i\.default,\i\.\i\]\)\))(?=\})/,
            replace: "return $self.useLocalDisplayProfile($1,$2)"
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
            replace: "let vcLocalNameStyle=$self.useLocalNameStyle($5?.id);$1$2?void 0===$4&&vcLocalNameStyle?vcLocalNameStyle:$3:null"
        }
    }
];
