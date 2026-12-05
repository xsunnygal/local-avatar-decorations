import assert from "node:assert/strict";
import { test } from "node:test";

import {
    entryFromShopPreview,
    getDiscordImageSources,
    isNativeWearable,
    itemFromShopPreview,
    MAX_IMAGE_BYTES,
    parseDiscordReference,
    parseGalleryDecoration,
    profileFrameArtwork,
    readCustomDecoration,
    referencesFromAvatar,
    referencesFromShopPreview,
} from "../src/userplugins/localAvatarDecorations/assets.ts";
import { getDecorImageSources, parseDecorArtwork, parseDecorCatalog } from "../src/userplugins/localAvatarDecorations/decor.ts";
import { patches } from "../src/userplugins/localAvatarDecorations/patches.ts";

const skuId = "1220513974750806128";
const hash = "a_0123456789abcdef0123456789abcdef";
const cdn = "https://cdn.discordapp.com";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRuoAAAAASUVORK5CYII=", "base64");

test("normalizes both Discord decoration URL formats and their bare identifiers", () => {
    const hashed = { type: "hash", hash };
    assert.deepEqual(parseDiscordReference(hash), hashed);
    assert.deepEqual(parseDiscordReference(`${cdn}/avatar-decoration-presets/${hash}.png?size=64`), hashed);
    assert.deepEqual(parseDiscordReference(skuId), { type: "sku", skuId });
    const withAssetId = parseDiscordReference(`${cdn}/media/v1/collectibles-shop/${skuId}/123/animated`);
    assert.deepEqual(withAssetId, { type: "sku", skuId, assetId: "123" });
    assert.deepEqual(getDiscordImageSources(withAssetId), {
        staticUrl: `${cdn}/media/v1/collectibles-shop/${skuId}/123/static`,
        animatedUrl: `${cdn}/media/v1/collectibles-shop/${skuId}/123/animated`
    });
    assert.match(getDiscordImageSources(hashed).staticUrl, /passthrough=false$/);
    assert.deepEqual(referencesFromAvatar({ skuId, asset: hash }), [{ type: "sku", skuId }, hashed]);
});

test("rejects foreign URLs and unsupported Discord asset paths", () => {
    for (const value of [
        `https://cdn.discordapp.com.example.org/avatar-decoration-presets/${hash}.png`,
        `https://name@cdn.discordapp.com/avatar-decoration-presets/${hash}.png`,
        `http://cdn.discordapp.com/avatar-decoration-presets/${hash}.png`,
        `${cdn}/attachments/x/y/${hash}.png`,
        `${cdn}/media/v1/collectibles-shop/${skuId}/%2f/animated`,
        "fake-sku"
    ]) assert.equal(parseDiscordReference(value), undefined, value);
});

test("uses the avatar decoration item SKU (not the product SKU) and its explicit image asset", () => {
    const url = `${cdn}/media/v1/collectibles-shop/${skuId}/item_alias/animated`;
    const preview = { selectedProduct: { type: 0, skuId: "1220513974750806129", items: [
        { type: 0, skuId, asset: hash, assets: { animatedImageUrl: url, static_image_url: url.replace(/animated$/, "static") } }
    ] } };
    assert.deepEqual(referencesFromShopPreview(preview), [
        { type: "sku", skuId, assetId: "item_alias" },
        { type: "sku", skuId },
        { type: "hash", hash }
    ]);
});

test("the avatar resolver only returns avatar-decorations for the current variant or bundle slide", () => {
    const altSku = "1220513974750806129";
    const selectedProduct = { type: 0, items: [{ type: 0, skuId }] };
    const selectedVariant = { type: 0, items: [{ type: 0, skuId: altSku }] };
    assert.deepEqual(referencesFromShopPreview({ selectedProduct, previewingProduct: selectedVariant }), [{ type: "sku", skuId: altSku }]);

    const bundle = { type: 1000, items: [{ type: 2, skuId }, { type: 0, skuId: altSku }] };
    assert.deepEqual(referencesFromShopPreview({ selectedProduct: bundle, selectedBundleSlide: 1 }), [{ type: "sku", skuId: altSku }]);
    assert.deepEqual(referencesFromShopPreview({ selectedProduct: bundle, selectedBundleSlide: 0 }), []);
    assert.deepEqual(referencesFromShopPreview({ selectedProduct: bundle, selectedBundleSlide: 9 }), []);
    assert.deepEqual(referencesFromShopPreview({ selectedProduct: { type: 1, items: [{ type: 1, skuId }] } }), []);
});

test("the shop picker accepts each cosmetic type and rejects non-wearable products", () => {
    const items = [
        { type: 0, skuId, asset: hash },
        { type: 1, skuId, effects: [{ src: "https://cdn.discordapp.com/example.png" }] },
        { type: 2, skuId, asset: "nameplates/example", palette: "violet" },
        { type: 3, skuId, layers: [{ id: skuId }], innerWidth: 340 }
    ];
    for (const [index, item] of items.entries()) {
        assert.equal(itemFromShopPreview({ selectedProduct: { type: index, items: [item] } }), item);
        assert.equal(itemFromShopPreview({ selectedProduct: { type: 1000, items }, selectedBundleSlide: index }), item);
        assert.equal(isNativeWearable(item), index !== 0);
    }
    const external = { type: 3000, skuId };
    assert.equal(itemFromShopPreview({ selectedProduct: { type: 3000, items: [external] } }), undefined);
    assert.equal(isNativeWearable({ type: 3, skuId }), false);
});

test("favorite identity follows the visible variant or bundle slide and keeps its display name", () => {
    const altSku = "1220513974750806129";
    const bundle = { type: 1000, name: "Bundle", bundledProducts: [{ name: "Bundle avatar" }, { name: "Bundle frame" }], items: [
        { type: 0, skuId, asset: hash },
        { type: 3, skuId: altSku, innerWidth: 340, layers: [{ id: altSku }] }
    ] };
    const avatar = entryFromShopPreview({ selectedProduct: bundle });
    assert.equal(avatar.label, "Bundle avatar");
    assert.equal(avatar.selection.label, avatar.label);
    const frame = entryFromShopPreview({ selectedProduct: bundle, selectedBundleSlide: 1 });
    assert.equal(frame.key, `3:${altSku}`);
    assert.equal(frame.item.localLabel, "Bundle frame");
    const selectedProduct = { type: 0, name: "Base", items: [{ type: 0, skuId }] };
    const previewingProduct = { type: 0, name: "Variant", items: [{ type: 0, skuId: altSku }] };
    assert.equal(entryFromShopPreview({ selectedProduct, previewingProduct }).key, `0:sku:${altSku}`);
});

test("Decor catalog accepts public preset art and derives its static and animated URLs", () => {
    const [collection] = parseDecorCatalog([{ id: "portal", name: "Aperture Science", decorations: [
        { hash: hash.slice(2), alt: "Blue Portal", animated: true },
        { hash: "../../not-an-image", alt: "bad" },
        { hash: hash.slice(2), alt: "duplicate" }
    ] }]);
    assert.equal(collection.items.length, 1);
    const [item] = collection.items;
    assert.equal(item.label, "Blue Portal");
    assert.equal(item.key, "0:decor:" + hash.slice(2));
    assert.deepEqual(getDecorImageSources(item.selection), {
        staticUrl: "https://ugc.decor.fieryflames.dev/" + hash.slice(2) + ".png",
        animatedUrl: "https://ugc.decor.fieryflames.dev/" + hash + ".png"
    });
    assert.deepEqual(parseDecorArtwork("https://ugc.decor.fieryflames.dev/" + hash + ".png"),
        { version: 1, kind: "decor", hash: hash.slice(2), animated: true, label: "Decor · 01234567" });
    assert.equal(parseDecorArtwork("https://decor.fieryflames.dev/" + hash + ".png"), undefined);
    assert.throws(() => parseDecorCatalog({ data: [] }), /unexpected catalog/);
});

test("gallery import references an individual public asset and rejects page or foreign links", () => {
    const url = "https://discord-decoration.art/decorations/trick_pumpkin.png";
    assert.deepEqual(parseGalleryDecoration(url + "?ignore=1#test"), { version: 1, kind: "gallery", url, label: "trick pumpkin" });
    for (const bad of ["https://discord-decoration.art/discord_avatar_decoration/", "https://other.invalid/decorations/trick.png",
        "https://discord-decoration.art/decorations/secret.svg", "https://discord-decoration.art/decorations/a%2fb.png"]) {
        assert.equal(parseGalleryDecoration(bad), undefined);
    }
});

test("preserves valid PNG bytes and extracts the APNG fallback PNG", async () => {
    const simple = await readCustomDecoration(new Blob([png]));
    assert.deepEqual(Buffer.from(await simple.image.arrayBuffer()), png);
    assert.equal(simple.poster, undefined);

    // One animation control chunk is enough to exercise poster extraction.
    const animationControl = Buffer.from("000000086163544c0000000100000000b42de9a0", "hex");
    const bytes = Buffer.concat([png.subarray(0, 33), animationControl, png.subarray(33)]);
    const animated = await readCustomDecoration(new Blob([bytes]));
    assert.deepEqual(Buffer.from(await animated.image.arrayBuffer()), bytes);
    assert.deepEqual(Buffer.from(await animated.poster.arrayBuffer()), png);
});

test("rejects unsupported, malformed, oversized, and extreme-dimension imports", async () => {
    await assert.rejects(readCustomDecoration(new Blob(["not an image"])), /isn't a PNG/);
    await assert.rejects(readCustomDecoration(new Blob([png.subarray(0, -1)])), /incomplete or invalid/);
    await assert.rejects(readCustomDecoration(new Blob([new Uint8Array(MAX_IMAGE_BYTES + 1)])), /2 MB/);
    const big = Buffer.from(png);
    big.writeUInt32BE(5000, 16);
    await assert.rejects(readCustomDecoration(new Blob([big])), /1024/);
});

test("GIF imports preserve the source bytes and validate the logical canvas size", async () => {
    const bytes = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
    const input = new Blob([bytes], { type: "application/octet-stream" });
    const parsed = await readCustomDecoration(input);
    assert.equal(parsed.image.type, "image/gif");
    assert.deepEqual(Buffer.from(await parsed.image.arrayBuffer()), bytes);
    assert.equal(parsed.poster, undefined);
    await assert.rejects(readCustomDecoration(new Blob([bytes.subarray(0, 9)])), /incomplete or invalid/);
    const huge = Buffer.from(bytes);
    huge.writeUInt16LE(1025, 6);
    await assert.rejects(readCustomDecoration(new Blob([huge])), /1024/);
    const old = Buffer.from(bytes);
    old.write("GIF87a", 0);
    assert.equal((await readCustomDecoration(new Blob([old]))).image.type, "image/gif");
});

function patchFixture(original, patch) {
    for (const item of [patch.replacement].flat()) {
        const match = new RegExp(item.match.source.replaceAll("\\i", "[A-Za-z_$][\\w$]*"), "g");
        assert.equal(Array.from(original.matchAll(match)).length, 1, match.source);
        original = original.replace(match, typeof item.replace === "function"
            ? item.replace : item.replace.replaceAll("$self", "plugin"));
    }
    return original;
}

test("the avatar URL patch works with either memo shape and leaves explicit previews intact", () => {
    const props = 'let{user:u,guildId:g,size:s,avatarDecorationOverride:o,onlyAnimateOnHoverOrFocus:v=!1}=e';
    const native = ',[q,w]=[0,0],{canAnimate:a}=e,n={url:"native"},p=e.placeholder';
    const oldMemo = ',r=R.useMemo(()=>null!=p&&""!==p?p:(0,Icons.f)({avatarDecoration:void 0!==o?o:n,canAnimate:a,size:s}),[p,o,n,a,s]);';
    const changedMemo = ',r=R.useMemo(()=>{let resolved=o===void 0?n:o;return Icons.f(resolved)},[n,o]);';
    for (const memo of [oldMemo, changedMemo]) {
        const fixture = `function(e){${props}${native}${memo}return{avatarDecorationSrc:Edit.useUrl(u,a)??r,isAvatarDecorationAnimating:a}}`;
        const patched = patchFixture(fixture, patches[0]);
        assert.match(patched, /plugin\.useAvatarUrl\(u,o,a,Edit\.useUrl\(u,a\)\?\?r\)/);
        let nativeHookCalls = 0;
        const hook = new Function("R", "Icons", "Edit", "plugin", `return (${patched})`)(
            { useMemo: fn => fn() },
            { f: value => (value && "avatarDecoration" in value ? value.avatarDecoration : value)?.url },
            { useUrl: () => { nativeHookCalls++; } },
            { useAvatarUrl: (user, override, animate, nativeUrl) => user?.id === "self" && override === undefined
                ? "my-local" + (animate ? "-animated" : "") : nativeUrl }
        );
        assert.equal(hook({ user: { id: "self" }, canAnimate: true }).avatarDecorationSrc, "my-local-animated");
        assert.equal(hook({ user: { id: "self" }, avatarDecorationOverride: { url: "preview" } }).avatarDecorationSrc, "preview");
        assert.equal(hook({ user: { id: "self" }, avatarDecorationOverride: null }).avatarDecorationSrc, undefined);
        assert.equal(hook({ user: { id: "other" } }).avatarDecorationSrc, "native");
        assert.equal(nativeHookCalls, 4);
    }
});

test("patched account panel uses the static local art or falls back to native art", () => {
    const fixture = `function(e){let{currentUser:u,status:s,avatarDecoration:d,"data-jump-section":m}=e,x=0,r=(0,Icons.f)({avatarDecoration:d,size:32});return r}`;
    const patched = patchFixture(fixture, patches[1]);
    const render = new Function("Icons", "plugin", `return (${patched})`)(
        { f: ({ avatarDecoration }) => avatarDecoration },
        { useAccountUrl: (user, fallback) => user?.id === "self" ? "my-local" : fallback }
    );
    assert.equal(render({ currentUser: { id: "self" }, avatarDecoration: "native" }), "my-local");
    assert.equal(render({ currentUser: { id: "other" }, avatarDecoration: "native" }), "native");
});

test("account panel always runs Decor's hook before the local hook when equipping and removing", () => {
    const calls = [];
    let local;
    const fixture = `function(e){let{currentUser:u,status:s,avatarDecoration:d,"data-jump-section":m}=e,x=0,r=(0,Icons.f)({avatarDecoration:Decor.useDecoration(u)??d,size:(0,Icons.z)(32)});return r}`;
    const patched = patchFixture(fixture, patches[1]);
    const render = new Function("Icons", "Decor", "plugin", `return (${patched})`)(
        { f: ({ avatarDecoration }) => avatarDecoration, z: size => size },
        { useDecoration: () => { calls.push("Decor"); return "decor"; } },
        { useAccountUrl: (_user, fallback) => { calls.push("Local"); return local ?? fallback; } }
    );
    for (const [value, expected] of [[undefined, "decor"], ["local", "local"], [undefined, "decor"]]) {
        local = value;
        assert.equal(render({ currentUser: { id: "self" }, avatarDecoration: "native" }), expected);
    }
    assert.deepEqual(calls, ["Decor", "Local", "Decor", "Local", "Decor", "Local"]);
});

test("Shop patch adds a separate action next to Buy and forwards the same preview props", () => {
    const checkout = () => { throw new Error("test should not call checkout"); };
    const C = { Info: () => {} };
    const shopProps = { selectedProduct: { type: 0, items: [{ type: 0, skuId }] } };
    const plugin = { renderShopWear: props => ({ action: "local", props }) };
    const jsx = (type, props) => ({ type, props });

    for (const fixture of [
        `function(e){let{leftPanelFooter:n,...t}=e;return(0,R.jsxs)("div",{children:[(0,R.jsx)("div",{className:"info",children:(0,R.jsx)(C.Info,{...t})}),(0,R.jsx)(Buy,{...t}),n]})}`,
        `function(t){return(0,R.jsxs)("div",{children:[(0,R.jsx)("div",{className:"info",children:(0,R.jsx)(C.Info,{...t})}),(0,R.jsx)(Buy,{...t})]})}`
    ]) {
        const patched = patchFixture(fixture, patches[2]);
        const render = new Function("R", "C", "Buy", "plugin", `return (${patched})`)({ jsx, jsxs: jsx }, C, checkout, plugin);
        const footer = render({ ...shopProps, leftPanelFooter: "native-footer" }).props.children;
        assert.equal(footer[1].type, checkout);
        assert.equal(footer[2].action, "local");
        assert.deepEqual(footer[2].props.selectedProduct, shopProps.selectedProduct);
        if (footer.length === 4) assert.equal(footer[3], "native-footer");
    }
});

test("favorite star goes directly after native wishlist and receives the visible Shop selection", () => {
    const favorite = patches.find(patch => patch.replacement.replace?.includes("renderShopFavorite"));
    const fixture = `function(X){let{user:u,pendingProfile:z,productRecord:p,previewingProduct:v,selectedProduct:s,selectedVariantIndex:i,selectedBundleSlide:b,category:c}=X;return (0,R.jsxs)("div",{children:[(0,R.jsx)(N.W,{product:p,selectedVariantIndex:i,variant:"overlay-secondary",size:"sm",onTrackClick:c}),(0,R.jsx)(N.Next,{skuId:s.skuId,product:s}),(0,R.jsx)(N.Icon,{"aria-label":"Close",icon:N.X,variant:"overlay-secondary",size:"sm"})]})}`;
    const jsx = (type, props) => ({ type, props });
    const controls = { W: () => { throw new Error("must not toggle native wishlist"); }, Next: () => {}, Icon: () => {} };
    const patched = patchFixture(fixture, favorite);
    const render = new Function("R", "N", "plugin", `return (${patched})`)({ jsx, jsxs: jsx }, controls, { renderShopFavorite: (props, button) => ({ favorite: props, button }) });
    const previewingProduct = { name: "Variant" };
    const selectedProduct = { name: "Base" };
    const children = render({ previewingProduct, selectedProduct, selectedBundleSlide: 2 }).props.children;
    assert.equal(children[0].type, controls.W);
    assert.deepEqual(children[1].favorite, { previewingProduct, selectedProduct, selectedBundleSlide: 2 });
    assert.equal(children[1].button, controls.Icon);
    assert.equal(children[2].type, controls.Next);
});

test("profile editor gets a wardrobe action without replacing its selector or collapse handler", () => {
    const patch = patches.find(patch => patch.replacement.replace?.includes("renderProfileWardrobe"));
    const fixture = `function(e){let{collapse:c,select:g}=e,n="style-panel",r=null;return(0,R.jsxs)("div",{children:[(0,R.jsx)(N.Tooltip,{text:"Collapse panel",ariaHidden:!0,children:(0,R.jsx)(N.B,{buttonRef:r,"aria-label":"Collapse",icon:N.Chev,onClick:c,"aria-controls":n,"aria-expanded":!0,variant:"icon-only",size:"sm"})}),(0,R.jsx)(Selector,{selectedGuildId:r??null,originGuildId:n,onChange:g,loading:false,disabled:false})]})}`;
    const jsx = (type, props) => ({ type, props });
    const patched = patchFixture(fixture, patch);
    const Selector = () => {};
    const collapse = () => "collapsed";
    const select = () => "selected";
    const render = new Function("R", "N", "Selector", "plugin", `return (${patched})`)(
        { jsx, jsxs: jsx }, { Tooltip: "tip", B: "button", Chev: "arrow" }, Selector,
        { renderProfileWardrobe: (control, tooltip, button) => ({ wardrobe: true, control, tooltip, button }) }
    );
    const [actions, selector] = render({ collapse, select }).props.children;
    assert.equal(actions.wardrobe, true);
    assert.equal(actions.tooltip, "tip");
    assert.equal(actions.button, "button");
    assert.equal(actions.control.props.children.props.onClick, collapse);
    assert.equal(selector.type, Selector);
    assert.equal(selector.props.onChange, select);
});

test("display-name style override preserves explicit previews and accessibility setting", () => {
    const patch = patches.find(patch => patch.replacement.replace?.includes("useRenderedNameStyle"));
    const fixture = `function(e){let{user:u,guildMember:g,enabled:c,pending:n,guildId:t}=e,d=!1;return c||d?void 0!==n?null===n&&null!=t?u?.displayNameStyles:n:g?.displayNameStyles??u?.displayNameStyles:null}`;
    const patched = patchFixture(fixture, patch);
    const local = { fontId: 14, effectId: 2, colors: [1, 2] };
    const live = { fontId: 3, effectId: 1, colors: [] };
    const user = { id: "self", displayNameStyles: live };
    const render = new Function("plugin", `return (${patched})`)({ useRenderedNameStyle: id => id === "self" ? local : undefined });
    assert.equal(render({ user, enabled: true }), local);
    assert.equal(render({ user, enabled: true, pending: live }), live);
    assert.equal(render({ user, enabled: true, pending: null }), null);
    assert.equal(render({ user, enabled: false }), null);
    assert.equal(render({ user: { ...user, id: "other" }, enabled: true }), live);
});

test("profile frames without thumbnails use their validated Discord CDN layers", () => {
    const item = { type: 3, skuId, layers: [
        { id: "top-art", type: "staple", anchor: "top", order: "front" },
        { id: "sides", type: "rail" },
        { id: "../../elsewhere", type: "staple" }
    ] };
    assert.deepEqual(profileFrameArtwork(item), [
        { src: cdn + "/media/v1/collectibles-shop/" + skuId + "/top-art/static", anchor: "top", repeat: false, front: true },
        { src: cdn + "/media/v1/collectibles-shop/" + skuId + "/sides/static", anchor: "center", repeat: true, front: false }
    ]);
});

test("nameplates retain the native converter and cooperate with a wrapper around the memo", () => {
    const patch = patches.find(p => p.find === ".collectibles?.nameplate)??");
    const shape = 'R.useMemo(()=>{if(null!=u)return(0,Palette.convert)(m?.collectibles?.nameplate)??u.nameplate},[m,u])';
    for (const result of [shape, `Edit.useNameplate(arguments[0]?.user?.id,${shape})`]) {
        const fixture = `function(e){let{user:u,guildId:g}=e,m=e.member;return ${result}}`;
        const dependencies = [];
        const calls = [];
        let local;
        const render = new Function("R", "Palette", "Edit", "plugin", "return (" + patchFixture(fixture, patch) + ")")(
            { useMemo: (fn, deps) => { dependencies.push(deps[0]); return fn(); } },
            { convert: plate => plate && "formatted:" + plate },
            { useNameplate: (_id, fallback) => { calls.push("EditUsers"); return fallback; } },
            { useLocalNameplate: user => user?.id === "self" ? local : undefined }
        );
        const user = { id: "self", nameplate: "native" };
        const member = { collectibles: { nameplate: "guild" } };
        assert.equal(render({ user, member }), "formatted:guild");
        local = "mine";
        assert.equal(render({ user, member }), "formatted:mine");
        assert.equal(render({ user: { id: "other", nameplate: "native" } }), "native");
        local = undefined;
        assert.equal(render({ user, member }), "formatted:guild");
        assert.deepEqual(dependencies, [undefined, "mine", undefined, undefined]);
        assert.equal(calls.length, result === shape ? 0 : 4);
    }
});

test("profile selector overrides work with and without EditUsers' extra dependency", () => {
    const patch = patches.find(p => p.find === "getPreviewPronouns(");
    for (const tail of ["", ",[Edit.useProfileOverride(arguments[0])]"]) {
        const fixture = `function h(u,g){return(0,R.select)([U.default,P.A],()=>null==u?null:make(u,g,[U.default,P.A])${tail})}`;
        const order = [];
        const build = new Function("R", "U", "P", "make", "Edit", "plugin", "return (" + patchFixture(fixture, patch) + ")")(
            { select: (_stores, fn) => { order.push("selector"); return fn(); } },
            { default: {} }, { A: {} },
            userId => ({ userId, profileFrame: "native" }),
            { useProfileOverride: () => { order.push("EditUsers"); } },
            { useLocalDisplayProfile: (profile, userId) => {
                order.push("Wardrobe");
                return userId === "self" ? { ...profile, profileFrame: "local" } : profile;
            } }
        );
        assert.equal(build("self", "guild").profileFrame, "local");
        assert.deepEqual(order, tail ? ["EditUsers", "selector", "Wardrobe"] : ["selector", "Wardrobe"]);
        assert.equal(build("other", "guild").profileFrame, "native");
        assert.equal(build(null, "guild"), null);
    }
});

test("avatar picture and banner patches preserve Discord previews and animation flags", () => {
    const avatar = patches.find(patch => patch.replacement.replace?.includes("useProfileAvatar"));
    const banner = patches.find(patch => patch.replacement.replace?.includes("useProfileBanner"));
    const avatarFixture = `function(o){let{user:u,guildId:g,avatarOverride:x}=o,{shouldAnimate:a}=o,p=x,m=null;return{avatarSrc:R.useMemo(()=>(0,I.get)(p,m,u,{canAnimate:a,size:128}),[p,m,u,a]),isAvatarAnimating:a}}`;
    const bannerFixture = `function(o){let{displayProfile:p,pendingBanner:b,canAnimate:a}=o,s=480,d=p?.getPreviewBanner(b,a,s),[n]=[1];return d}`;
    const renderAvatar = new Function("R", "I", "plugin", "return (" + patchFixture(avatarFixture, avatar) + ")")(
        { useMemo: fn => fn() }, { get: pending => pending ?? "native" },
        { useProfileAvatar: (_user, pending, animated, fallback) => pending === undefined ? animated ? "animated-avatar" : "static-avatar" : fallback }
    );
    const renderBanner = new Function("plugin", "return (" + patchFixture(bannerFixture, banner) + ")")({
        useProfileBanner: (_profile, pending, animated, fallback) => pending === undefined ? animated ? "animated-banner" : "static-banner" : fallback
    });
    assert.equal(renderAvatar({ user: {}, shouldAnimate: true }).avatarSrc, "animated-avatar");
    assert.equal(renderAvatar({ user: {}, shouldAnimate: false }).avatarSrc, "static-avatar");
    assert.equal(renderAvatar({ user: {}, avatarOverride: "preview" }).avatarSrc, "preview");
    const displayProfile = { getPreviewBanner: value => value };
    assert.equal(renderBanner({ displayProfile, canAnimate: true }), "animated-banner");
    assert.equal(renderBanner({ displayProfile, canAnimate: false }), "static-banner");
    assert.equal(renderBanner({ displayProfile, pendingBanner: null }), null);
});

test("the rendering-only profile theme guard accepts local colors without changing native entitlement", () => {
    const patch = patches.find(patch => patch.replacement.replace?.includes("hasLocalProfileTheme"));
    const fixture = `function(p,f){let t="dark";if(!p?.canEditThemes&&!f)return{theme:t,primaryColor:null,secondaryColor:null};return p.getPreviewThemeColors()}`;
    const render = new Function("plugin", "return (" + patchFixture(fixture, patch) + ")")({
        hasLocalProfileTheme: profile => profile?.local === true
    });
    const native = { canEditThemes: false, getPreviewThemeColors: () => [2, 3] };
    assert.deepEqual(render(native), { theme: "dark", primaryColor: null, secondaryColor: null });
    assert.deepEqual(render({ ...native, local: true }), [2, 3]);
    assert.deepEqual(render({ ...native, canEditThemes: true }), [2, 3]);
});

test("the shared profile surface passes the theme type without changing banner or frame styles", () => {
    const patch = patches.find(patch => patch.find === "has-animated-banner");
    const fixture = `function(o){let{user:u,displayProfile:p,themeType:t,pendingThemeColors:q,children:c}=o,s=(0,T.theme)({profile:p}),{profileThemeStyle:d,profileThemeClassName:n}=s,f={},g={},r=null;return(0,R.jsx)("div",{className:p?.banner&&"has-animated-banner",style:{...d,...f,...g},ref:r,children:(0,R.jsx)("div",{className:C(p,c),children:(0,R.jsx)(T.Body,{children:c})})})}`;
    const native = { borderColor: "blue" };
    const surface = { backgroundImage: "linear-gradient(red, blue)" };
    const render = new Function("R", "T", "C", "plugin", "return (" + patchFixture(fixture, patch) + ")")(
        { jsx: (node, props) => ({ node, props }) }, { theme: () => ({ profileThemeStyle: native, profileThemeClassName: "user-profile-modal-v2" }), Body: "native body" },
        () => "inner", { useProfileSurfaceProps: (id, pending, kind) =>
            id === "self" && pending === undefined && kind === "user-profile-modal-v2" ? { style: surface } : {} }
    );
    const profile = render({ user: { id: "self" }, displayProfile: { banner: true } });
    assert.deepEqual(profile.props.style, native);
    assert.equal(profile.props.className, "has-animated-banner");
    assert.equal(profile.props.children.props.style, surface);
    assert.equal(profile.props.children.props.children.node, "native body");
    assert.equal(render({ user: { id: "self" }, pendingThemeColors: [1, 2] }).props.children.props.style, undefined);
});

test("modal identity card and banner fill patches keep the header geometry intact", () => {
    const card = patches.find(patch => patch.find === ".profileHeaderBannerContainer,children:");
    const banner = patches.find(patch => patch.find === '"--custom-cutout-radius"');
    const cardFixture = `function(e){let u=e.user,p=e.profile,t=e.avatar,z={user:u,displayProfile:p,guildId:null,avatarOverride:t},a=e.ref;return(0,R.jsxs)("main",{className:C(u),ref:a,"aria-busy":t,children:[(0,R.jsxs)("div",{className:M.profileHeader,children:["avatar"]})]})}`;
    const bannerFixture = `function(e){let t=e.src,n=e.color,h={};return(0,R.jsx)("div",{children:(0,R.jsxs)("div",{className:C(t),style:{...h,backgroundImage:null!=t?\`url(\${t})\`:void 0,backgroundColor:n},onMouseMove:e.move,children:[]})})}`;
    const R = { jsx: (node, props) => ({ node, props }), jsxs: (node, props) => ({ node, props }) };
    const renderCard = new Function("R", "C", "M", "plugin", "return (" + patchFixture(cardFixture, card) + ")")(
        R, () => "card", { profileHeader: "header" },
        { useProfileSurfaceProps: id => ({ "data-vc-lad-painted": id }) }
    );
    const rendered = renderCard({ user: { id: "self" }, ref: "keep-ref" });
    assert.equal(rendered.props.ref, "keep-ref");
    assert.equal(rendered.props["data-vc-lad-painted"], "self");
    assert.equal(rendered.props["data-vc-lad-profile-card"], "");
    assert.deepEqual(rendered.props.children[0].props.children, ["avatar"]);
    const renderBanner = new Function("R", "C", "plugin", "return (" + patchFixture(bannerFixture, banner) + ")")(R, () => "fill", {});
    assert.equal(renderBanner({ color: "red" }).props.children.props["data-vc-lad-banner-fill"], "");
    assert.equal(renderBanner({ color: "red" }).props.children.props.style.backgroundColor, "red");
});

test("wardrobe keeps staged selections for every category until one apply", async () => {
    const { hasWardrobeDraft, mergeWardrobeDraft } = await import("../src/userplugins/localAvatarDecorations/wardrobeDraft.ts");
    const nameStyle = { fontId: 11, effectId: 1, colors: [] };
    const nameplate = { type: 2, skuId: "123456789012345678", asset: "plates/example" };
    const appearance = { colors: [1, 2], bannerHidden: true };
    const base = { equipped: { 2: nameplate }, nameStyle, appearance };
    const selection = { version: 1, kind: "decor", hash: "a".repeat(32), animated: false, label: "Draft" };
    const picks = { 0: { type: 0, item: { type: 0, selection } }, 2: { type: 2 } };
    const draft = { picks, appearance: { splitProfileGradients: true }, nameStyle: undefined };
    assert.equal(hasWardrobeDraft({}), false);
    assert.equal(hasWardrobeDraft(draft), true);
    assert.equal(hasWardrobeDraft({ nameStyle: undefined }), true);
    const prospective = mergeWardrobeDraft(base, draft);
    assert.deepEqual(prospective.avatar, selection);
    assert.deepEqual(prospective.equipped, {});
    assert.equal(prospective.nameStyle, undefined);
    assert.deepEqual(prospective.appearance, { ...appearance, splitProfileGradients: true });
    assert.deepEqual(mergeWardrobeDraft(base, {}), { ...base, avatar: undefined });
    assert.equal(base.equipped[2], nameplate);
    assert.equal(base.nameStyle, nameStyle);
});

test("resetting a staged profile image ignores any cached draft thumbnail", async () => {
    const { selectProfileImage } = await import("../src/userplugins/localAvatarDecorations/wardrobeDraft.ts");
    const worn = { staticUrl: "worn-banner" };
    const pending = { banner: { staticUrl: "imported-banner" } };
    assert.deepEqual(selectProfileImage("banner", {}, pending, worn), worn);
    assert.deepEqual(selectProfileImage("banner", { banner: new Blob() }, pending, worn), pending.banner);
    assert.equal(selectProfileImage("banner", { banner: undefined }, pending, worn), undefined);
});
