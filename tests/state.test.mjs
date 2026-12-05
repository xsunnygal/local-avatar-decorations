import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

registerHooks({
    resolve(specifier, context, next) {
        if (specifier === "node:dns/promises" && context.parentURL?.endsWith("/native.ts")) {
            return next("data:text/javascript," + encodeURIComponent(`
                export class Resolver {
                    resolve4(host) { return globalThis.testDns(host, 4); }
                    resolve6(host) { return globalThis.testDns(host, 6); }
                }
            `), context);
        }
        const replacements = {
            "@main/settings": "data:text/javascript,export const NativeSettings = { get store() { return globalThis.testNativeSettings.store; } }",
            "@api/DataStore": "data:text/javascript,export const { get, set, setMany, del, update } = globalThis.testDataStore",
            "@webpack/common": "data:text/javascript,export const { AccessibilityStore, React, UserStore } = globalThis.testWebpack",
            "./assets": new URL("../src/userplugins/localAvatarDecorations/assets.ts", import.meta.url).href,
            "./decor": new URL("../src/userplugins/localAvatarDecorations/decor.ts", import.meta.url).href,
            "./state": new URL("../src/userplugins/localAvatarDecorations/state.ts", import.meta.url).href,
            "./nativeHttp": "data:text/javascript,export const fetchPinnedHttp = (...args) => globalThis.testPinnedRelayFetch(...args)",
            "./relayProof": new URL("../src/userplugins/localAvatarDecorations/relayProof.ts", import.meta.url).href,
            "./relayProtocol": new URL("../src/userplugins/localAvatarDecorations/relayProtocol.ts", import.meta.url).href,
            "./relayImages": new URL("../src/userplugins/localAvatarDecorations/relayImages.ts", import.meta.url).href,
            "./history": new URL("../src/userplugins/localAvatarDecorations/history.ts", import.meta.url).href,
            "./profileSurface": new URL("../src/userplugins/localAvatarDecorations/profileSurface.ts", import.meta.url).href,
            "./lookWrites": new URL("../src/userplugins/localAvatarDecorations/lookWrites.ts", import.meta.url).href,
            "./appearance": new URL("../src/userplugins/localAvatarDecorations/appearance.ts", import.meta.url).href,
            "./wearables": new URL("../src/userplugins/localAvatarDecorations/wearables.ts", import.meta.url).href,
            "./nameStyles": new URL("../src/userplugins/localAvatarDecorations/nameStyles.ts", import.meta.url).href
        };
        return next(replacements[specifier] ?? specifier, context);
    }
});

const db = new Map();
let batchWriteError;
let userId;
let blocked = false;
let heldImage;
globalThis.testDataStore = {
    get: async key => db.get(key),
    set: async (key, value) => { db.set(key, structuredClone(value)); },
    setMany: async entries => {
        if (batchWriteError) throw batchWriteError;
        const prepared = structuredClone(entries);
        for (const [key, value] of prepared) db.set(key, value);
    },
    del: async key => { db.delete(key); },
    update: async (key, fn) => { db.set(key, structuredClone(fn(db.get(key)))); }
};
globalThis.testWebpack = {
    AccessibilityStore: { useReducedMotion: false },
    React: { useSyncExternalStore: (_subscribe, get) => get(), useMemo: fn => fn() },
    UserStore: { getCurrentUser: () => userId && { id: userId } }
};
globalThis.Image = class {
    naturalWidth = 160;
    set src(url) {
        const run = () => url.startsWith("data:") || !blocked ? this.onload?.() : this.onerror?.();
        if (heldImage) heldImage.push(run);
        else queueMicrotask(run);
    }
    removeAttribute() {}
};
globalThis.FileReader = class {
    readAsDataURL(blob) {
        void blob.arrayBuffer().then(buffer => {
            this.result = "data:" + blob.type + ";base64," + Buffer.from(buffer).toString("base64");
            this.onload();
        });
    }
};

const state = await import("../src/userplugins/localAvatarDecorations/state.ts");
const selection = { version: 1, kind: "discord", references: [{ type: "sku", skuId: "1220513974750806128" }] };
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRuoAAAAASUVORK5CYII=", "base64");

test("selection applies only to self, survives restart, and resets to native", async () => {
    userId = "self";
    state.start();
    await state.loadCurrent();
    assert.equal(await state.setSelection("self", selection), true);
    assert.equal(await state.setSelection("other", selection), false);
    assert.match(state.useAccountUrl({ id: "self" }), /\/static$/);
    assert.match(state.urlFor(state.useAvatarSources({ id: "self" }), true), /\/animated$/);
    assert.equal(state.useAvatarSources({ id: "other" }), undefined);

    state.stop();
    assert.equal(state.useAccountUrl({ id: "self" }), undefined);
    state.start();
    await state.loadCurrent();
    assert.match(state.useAccountUrl({ id: "self" }), /\/static$/);

    userId = "other";
    await state.loadCurrent();
    assert.equal(state.useAccountUrl({ id: "other" }), undefined);
    userId = "self";
    await state.loadCurrent();
    assert.equal(await state.setSelection("self"), true);
    assert.equal(state.useAccountUrl({ id: "self" }), undefined);
    assert.equal(db.has("localAvatarDecorations:v1:self"), false);
});

test("keeps local files binary and failed imports or CDN assets leave the current choice alone", async () => {
    await state.setSelection("self", { version: 1, kind: "local", filename: "frame.png", image: new Blob([png]) });
    assert.match(state.useAccountUrl({ id: "self" }), /^data:image\/png;base64,/);
    assert.ok(db.get("localAvatarDecorations:v1:self").selection.image instanceof Blob);
    blocked = true;
    await assert.rejects(state.setSelection("self", selection), /Couldn't load/);
    assert.match(state.useAccountUrl({ id: "self" }), /^data:image\/png;base64,/);
    blocked = false;
});

test("ignores an image load that finishes after the account changes", async () => {
    heldImage = [];
    const pending = state.setSelection("self", selection);
    const callbacks = heldImage;
    heldImage = undefined;
    userId = "another";
    state.clearSession();
    callbacks.forEach(run => run());
    assert.equal(await pending, false);
    assert.equal(state.useAccountUrl({ id: "another" }), undefined);
    assert.equal(db.get("localAvatarDecorations:v1:self").selection.kind, "local");
    state.stop();
});

test("nameplates, effects, and frames persist independently beside the avatar decoration", async () => {
    const wearables = await import("../src/userplugins/localAvatarDecorations/wearables.ts");
    const nameStyles = await import("../src/userplugins/localAvatarDecorations/nameStyles.ts");
    userId = "self";
    state.start();
    await state.loadCurrent();
    const effect = { type: 1, skuId: "1220513974750806128", effects: [{ src: "effect" }] };
    const nameplate = { type: 2, skuId: "1220513974750806129", asset: "nameplates/example" };
    const frame = { type: 3, skuId: "1220513974750806130", layers: [{ id: "100" }], innerWidth: 340 };
    await Promise.all([effect, nameplate, frame].map(item => wearables.setLocalWearable("self", item.type, item)));
    assert.deepEqual(wearables.useLocalNameplate({ id: "self" }), nameplate);
    assert.equal(wearables.useLocalNameplate({ id: "someone-else" }), undefined);
    assert.deepEqual(wearables.getLocalProfileItem(frame.skuId), frame);
    assert.match(state.useAccountUrl({ id: "self" }), /^data:image\/png/);

    class Profile { greet() { return "hello"; } }
    const original = Object.assign(new Profile(), { userId: "self", profileFrame: { skuId: "real" } });
    const display = wearables.useLocalDisplayProfile(original, "self");
    assert.equal(display.greet(), "hello");
    assert.equal(display.profileFrame.skuId, frame.skuId);
    assert.equal(display.profileEffect.skuId, effect.skuId);
    assert.equal(original.profileFrame.skuId, "real");

    const style = { fontId: 8, effectId: 2, colors: nameStyles.nameStylePalette(2, [0xffffff]) };
    assert.equal(await nameStyles.setLocalNameStyle("self", style), true);
    assert.equal(nameStyles.useLocalNameStyle("other"), undefined);
    nameStyles.clearLocalNameStyle();
    await nameStyles.loadLocalNameStyle();
    assert.deepEqual(nameStyles.useLocalNameStyle("self"), style);
    await assert.rejects(nameStyles.setLocalNameStyle("self", { ...style, colors: [0x1000000] }), /supported font/);
    const savedLook = { avatar: state.useActive()?.selection, equipped: { ...wearables.useEquipped("self") }, nameStyle: style };
    assert.equal(await wearables.applyLocalLook("self"), true);
    assert.equal(state.useActive(), undefined);
    assert.equal(nameStyles.useLocalNameStyle("self"), undefined);
    assert.deepEqual(wearables.useEquipped("self"), {});
    assert.equal(await wearables.applyLocalLook("self", savedLook), true);
    assert.match(state.useAccountUrl({ id: "self" }), /^data:image\/png/);
    assert.deepEqual(wearables.useEquipped("self"), { 1: effect, 2: nameplate, 3: frame });
    assert.deepEqual(nameStyles.useLocalNameStyle("self"), style);

    wearables.clearLocalWearables();
    await wearables.loadLocalWearables();
    assert.deepEqual(wearables.useEquipped("self"), { 1: effect, 2: nameplate, 3: frame });
    await wearables.setLocalWearable("self", 3);
    assert.deepEqual(wearables.useEquipped("self"), { 1: effect, 2: nameplate });
    wearables.clearLocalWearables();
    state.stop();
});

test("favorites survive reload per account and changing stars doesn't affect the worn look", async () => {
    const favorites = await import("../src/userplugins/localAvatarDecorations/favorites.ts");
    userId = "self";
    state.start();
    await state.loadCurrent();
    await favorites.loadFavorites();
    const entry = { type: 0, key: "0:sku:1220513974750806128", label: "Demo", selection };
    assert.equal(await favorites.setFavorite("self", entry, true), true);
    assert.equal(await favorites.setFavorite("self", entry, true), true);
    assert.deepEqual(favorites.useFavorites(), [entry]);
    const avatarBefore = state.useActive()?.selection;
    favorites.clearFavoritesSession();
    await favorites.loadFavorites();
    assert.deepEqual(favorites.useFavorites(), [entry]);
    userId = "someone-else";
    await favorites.loadFavorites();
    assert.deepEqual(favorites.useFavorites(), []);
    assert.equal(await favorites.setFavorite("self", entry, false), false);
    userId = "self";
    await favorites.loadFavorites();
    assert.equal(await favorites.setFavorite("self", entry, false), true);
    assert.deepEqual(favorites.useFavorites(), []);
    await state.loadCurrent();
    assert.deepEqual(state.useActive()?.selection, avatarBefore);
    favorites.clearFavoritesSession();
    state.stop();
});

test("Decor and gallery art apply and restore without replacing other cosmetic slots", async () => {
    userId = "self";
    state.start();
    await state.loadCurrent();
    const hash = "0123456789abcdef0123456789abcdef";
    assert.equal(await state.setSelection("self", { version: 1, kind: "decor", hash, animated: true, label: "Blue Portal" }), true);
    assert.match(state.useAccountUrl({ id: "self" }), new RegExp(hash + "\\.png$"));
    assert.match(state.urlFor(state.useAvatarSources({ id: "self" }), true), /\/a_/);
    const url = "https://discord-decoration.art/decorations/trick_pumpkin.png";
    assert.equal(await state.setSelection("self", { version: 1, kind: "gallery", url, label: "Trick Pumpkin" }), true);
    await state.loadCurrent();
    assert.equal(state.useAccountUrl({ id: "self" }), url);
    assert.equal(state.useAccountUrl({ id: "other" }), undefined);
    state.stop();
});

test("animated GIF imports use the original animation and a PNG fallback, and survive reload", async t => {
    const bytes = Buffer.from("R0lGODlhAgACAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQADwAAACwAAAAAAgACAAAIBgABCAQQEAAh+QQBDwABACwAAAAAAgACAIEAgP8AAAAAAAAAAAAIBgABCAQQEAA7", "base64");
    const poster = "data:image/png;base64," + png.toString("base64");
    let closed = 0;
    let invalid = false;
    const bitmap = { width: 2, height: 2, close: () => { closed++; } };
    globalThis.createImageBitmap = async file => {
        assert.equal(file.type, "image/gif");
        assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
        if (invalid) throw new Error("unsupported image");
        return bitmap;
    };
    globalThis.document = {
        createElement(tag) {
            assert.equal(tag, "canvas");
            return {
                getContext(type) {
                    assert.equal(type, "2d");
                    return { drawImage: (...args) => assert.deepEqual(args, [bitmap, 0, 0]) };
                },
                toDataURL(type) {
                    assert.equal(type, "image/png");
                    assert.equal(this.width, 2);
                    assert.equal(this.height, 2);
                    return poster;
                }
            };
        }
    };
    t.after(() => {
        delete globalThis.createImageBitmap;
        delete globalThis.document;
        state.stop();
    });
    userId = "self";
    state.start();
    await state.loadCurrent();
    const gif = { version: 1, kind: "local", filename: "animated.gif", image: new Blob([bytes]) };
    assert.equal(await state.setSelection("self", gif), true);
    const active = state.useAvatarSources({ id: "self" });
    assert.equal(state.useAccountUrl({ id: "self" }), poster);
    assert.equal(state.urlFor(active, false), poster);
    assert.equal(state.urlFor(active, true), "data:image/gif;base64," + bytes.toString("base64"));
    assert.equal(closed, 1);
    const saved = db.get("localAvatarDecorations:v1:self").selection;
    assert.deepEqual(Buffer.from(await saved.image.arrayBuffer()), bytes);

    invalid = true;
    await assert.rejects(state.setSelection("self", gif), /couldn't decode that GIF/);
    assert.equal(state.useAccountUrl({ id: "self" }), poster);
    invalid = false;
    await state.loadCurrent();
    assert.equal(state.useActive().label, "animated.gif");
    assert.equal(closed, 2);
});

test("the wardrobe lists favorites first, history next, and Decor collections last", async () => {
    const { buildPickerGroups, pickerTypes } = await import("../src/userplugins/localAvatarDecorations/picker.ts");
    const { avatarEntry } = await import("../src/userplugins/localAvatarDecorations/assets.ts");
    const { parseDecorCatalog } = await import("../src/userplugins/localAvatarDecorations/decor.ts");
    const catalog = parseDecorCatalog([{ id: "p", name: "Portal Collection", decorations: [
        { hash: "a".repeat(32), alt: "Blue Portal" }, { hash: "b".repeat(32), alt: "Orange Portal" }
    ] }]);
    const [blue, orange] = catalog[0].items;
    const recent = avatarEntry(selection, "Newly worn");
    const groups = buildPickerGroups([orange], [recent, orange], [], catalog, "");
    assert.deepEqual(groups.slice(0, 4).map(group => group.type), pickerTypes);
    assert.deepEqual(groups[0].items, [orange, recent]);
    assert.deepEqual(groups.at(-1).items, [blue]);
    assert.deepEqual(buildPickerGroups([orange], [recent], [], catalog, " collection ")[0].items, [blue, orange]);
    assert.deepEqual(buildPickerGroups([orange], [recent], [], catalog, "nameplates").map(group => group.type), [2]);
    assert.deepEqual(buildPickerGroups([orange], [recent], [], catalog, "no matches"), []);
});

test("recent choices are capped, deduplicated and isolated by account", async () => {
    const history = await import("../src/userplugins/localAvatarDecorations/history.ts");
    const { avatarEntry } = await import("../src/userplugins/localAvatarDecorations/assets.ts");
    await history.loadHistory("recent-a");
    const entries = Array.from({ length: 14 }, (_, i) => avatarEntry({
        ...selection, references: [{ type: "hash", hash: "hash-" + i }]
    }, String(i)));
    await Promise.all(entries.map(entry => history.recordRecent("recent-a", entry)));
    assert.deepEqual(history.useHistory("recent-a").map(entry => entry.label), entries.slice(-12).reverse().map(entry => entry.label));
    assert.deepEqual(history.useHistory("recent-b"), []);
    await history.recordRecent("recent-a", entries[5]);
    assert.equal(history.useHistory("recent-a")[0].key, entries[5].key);
    assert.equal(history.useHistory("recent-a").length, 12);
    history.clearHistorySession();
    assert.deepEqual(history.useHistory("recent-a"), []);
    await history.loadHistory("recent-b");
    assert.deepEqual(history.useHistory("recent-b"), []);
    await history.loadHistory("recent-a");
    assert.equal(history.useHistory("recent-a")[0].key, entries[5].key);
    history.clearHistorySession();
});

test("display name previews derive a temporary font or effect without changing the selected style", async () => {
    const { defaultNameStyle, isLocalNameStyle, withNameStyleChoice } =
        await import("../src/userplugins/localAvatarDecorations/nameStyles.ts");
    const chosen = withNameStyleChoice(defaultNameStyle, "fontId", 8);
    const fontPreview = withNameStyleChoice(chosen, "fontId", 15);
    const effectPreview = withNameStyleChoice(chosen, "effectId", 7);
    assert.deepEqual(fontPreview, { fontId: 15, effectId: 1, colors: [] });
    assert.equal(effectPreview.fontId, chosen.fontId);
    assert.equal(effectPreview.effectId, 7);
    assert.equal(effectPreview.colors.length, 5);
    assert.ok(isLocalNameStyle(effectPreview));
    assert.deepEqual(chosen, { fontId: 8, effectId: 1, colors: [] });
    assert.equal(withNameStyleChoice(chosen, "effectId", chosen.effectId), chosen);
    assert.deepEqual(withNameStyleChoice(effectPreview, "effectId", 1).colors, [effectPreview.colors[0]]);
});

test("sync is opt-in and connects local avatars to an authenticated relay", async t => {
    const { createRelay, digestKey } = await import("../relay/server.mjs");
    const { relayFetch } = await import("./relay-wire.mjs");
    const relay = await import("../src/userplugins/localAvatarDecorations/relayClient.ts");
    const origin = "http://127.0.0.1:8787";
    const ownId = "1220513974750806128";
    const peerId = "1220513974750806129";
    const ownKey = ownId + "." + "a".repeat(64);
    const peerKey = peerId + "." + "b".repeat(64);
    const server = createRelay({ [ownId]: digestKey(ownKey), [peerId]: digestKey(peerKey) });
    const send = relayFetch(server);
    let requests = 0;
    const originalFetch = globalThis.fetch;
    const originalWeb = globalThis.IS_WEB;
    globalThis.IS_WEB = true;
    globalThis.fetch = (...args) => { requests++; return send(...args); };
    t.after(() => {
        relay.clearRelaySession();
        state.stop();
        server.emit("close");
        globalThis.fetch = originalFetch;
        globalThis.IS_WEB = originalWeb;
    });
    const peerHeaders = { Authorization: "Bearer " + peerKey };
    const seenByPeer = () => send(origin + "/v1/looks", { headers: peerHeaders }).then(response => response.json());
    const until = async predicate => {
        for (let i = 0; i < 80; i++) {
            if (await predicate()) return;
            await new Promise(resolve => setTimeout(resolve, 20));
        }
        assert.fail("Timed out waiting for relay updates");
    };

    userId = ownId;
    state.start();
    await state.loadCurrent();
    await relay.loadRelay();
    assert.equal(requests, 0);
    assert.equal(await state.setSelection(ownId, { version: 1, kind: "local", filename: "shared.png", image: new Blob([png]) }), true);
    assert.equal(requests, 0);

    const otherLook = { kind: "decor", hash: "a".repeat(32), animated: true };
    const put = await send(origin + "/v1/me", { method: "POST", headers: { ...peerHeaders, "Content-Type": "application/json" },
        body: JSON.stringify(otherLook) });
    assert.equal(put.status, 200);
    await assert.rejects(relay.connectRelay(origin, peerKey), /your Discord user ID/);
    await relay.connectRelay(origin, ownKey);
    await until(() => !!state.useAvatarSources({ id: peerId }));
    assert.match(state.useAvatarSources({ id: peerId }).staticUrl, /ugc\.decor\.fieryflames\.dev/);
    assert.match(state.useAccountUrl({ id: ownId }), /^data:image\/png/);
    assert.equal((await seenByPeer()).looks.some(item => item.userId === ownId), false);

    await relay.changeRelaySharing(true);
    await until(async () => (await seenByPeer()).looks.some(item => item.userId === ownId && item.look.kind === "file"));
    const shared = (await seenByPeer()).looks.find(item => item.userId === ownId);
    const file = await send(origin + "/v1/art/" + ownId + "/" + shared.revision, { headers: peerHeaders });
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), png);
    await relay.changeRelaySharing(false);
    assert.equal((await seenByPeer()).looks.some(item => item.userId === ownId), false);
    await until(() => !!state.useAvatarSources({ id: peerId }));
    await relay.disconnectRelay();
    assert.equal(state.useAvatarSources({ id: peerId }), undefined);
    assert.match(state.useAccountUrl({ id: ownId }), /^data:image\/png/);
});

test("full looks publish and render all cosmetics, then clear without touching Discord", async t => {
    const { createRelay, digestKey } = await import("../relay/server.mjs");
    const { relayFetch } = await import("./relay-wire.mjs");
    const { packLook, parseFullLook, gradientColors } = await import("../src/userplugins/localAvatarDecorations/relayProtocol.ts");
    const sync = await import("../src/userplugins/localAvatarDecorations/relayClient.ts");
    const media = await import("../src/userplugins/localAvatarDecorations/appearance.ts");
    const wearables = await import("../src/userplugins/localAvatarDecorations/wearables.ts");
    const names = await import("../src/userplugins/localAvatarDecorations/nameStyles.ts");
    const ownId = "1220513974750806200", peerId = "1220513974750806201";
    const ownKey = ownId + "." + "a".repeat(64), peerKey = peerId + "." + "b".repeat(64);
    const origin = "http://127.0.0.1:8787";
    const server = createRelay({ [ownId]: digestKey(ownKey), [peerId]: digestKey(peerKey) });
    const send = relayFetch(server);
    const original = { fetch, IS_WEB: globalThis.IS_WEB, document: globalThis.document, createImageBitmap: globalThis.createImageBitmap };
    globalThis.IS_WEB = true;
    globalThis.fetch = send;
    globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
    globalThis.document = { createElement: () => ({ getContext: () => ({ drawImage() {} }),
        toDataURL: () => "data:image/png;base64," + png.toString("base64") }) };
    t.after(() => {
        sync.clearRelaySession();
        media.clearAppearance();
        names.clearLocalNameStyle();
        wearables.clearLocalWearables();
        state.stop();
        server.emit("close");
        Object.assign(globalThis, original);
    });
    const until = async predicate => {
        for (let i = 0; i < 80; i++) {
            if (await predicate()) return;
            await new Promise(resolve => setTimeout(resolve, 25));
        }
        assert.fail("Timed out waiting for whole-look sync.");
    };
    const effect = { type: 1, skuId: "1220513974750806111", effects: [
        { src: "https://cdn.discordapp.com/assets/profile_effects/test.png", width: 320, height: 320, duration: 2000, position: { x: 0, y: 1 } }
    ] };
    const nameplate = { type: 2, skuId: "1220513974750806112", asset: "nameplates/example", palette: "pink" };
    const frame = { type: 3, skuId: "1220513974750806113", innerWidth: 340,
        layers: [{ id: "art_01", anchor: "top", order: "front", type: "staple" }] };
    const style = { fontId: 8, effectId: 2, colors: [0xffffff, 0xab00ef] };
    const gradient = { angle: 132, stops: [{ at: 0, color: 0x5865f2 }, { at: 40, color: 0x33ff99 }, { at: 100, color: 0xeb459e }] };
    const colors = gradientColors(gradient);
    const backgroundShade = 35;
    const fullProfileGradient = { angle: 61, stops: [{ at: 0, color: 0x141414 }, { at: 100, color: 0xeeeeee }] };
    const variants = { bannerHidden: true, splitProfileGradients: true, fullProfileGradient };
    const gif = new Blob([Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64")]);
    const files = { avatar: gif, banner: gif, background: gif, decoration: new Blob([png]) };
    const look = parseFullLook({ avatar: true, banner: true, decoration: { kind: "file" }, background: true, gradient, backgroundShade, ...variants, nameStyle: style,
        equipped: { 1: effect, 2: nameplate, 3: frame } });
    const peerHeaders = { Authorization: "Bearer " + peerKey };
    assert.equal((await send(origin + "/v4/me", {
        method: "POST", headers: { ...peerHeaders, "Content-Type": "application/octet-stream" }, body: packLook(look, files)
    })).status, 200);

    userId = ownId;
    state.start();
    await Promise.all([state.loadCurrent(), media.loadAppearance(), wearables.loadLocalWearables(), names.loadLocalNameStyle()]);
    await sync.connectRelay(origin, ownKey);
    await until(() => !!media.useProfileImage(peerId, "background", true) && !!media.useProfileImage(peerId, "banner", true) && !!state.useAvatarSources({ id: peerId }));
    assert.match(media.useProfileImage(peerId, "avatar", true), /^data:image\/gif/);
    assert.match(media.useProfileImage(peerId, "avatar", false), /^data:image\/png/);
    assert.match(media.useProfileImage(peerId, "banner", true), /^data:image\/gif/);
    assert.deepEqual(names.useRenderedNameStyle(peerId), style);
    const { style: surface, "data-vc-lad-hide-banner": hidden } = media.useProfileSurfaceProps(peerId);
    assert.equal(hidden, "");
    assert.match(media.useProfileSurfaceProps(peerId, undefined, "theme-dark user-profile-modal-v2").style.backgroundImage, /61deg/);
    assert.equal(media.useProfileBanner({ userId: peerId }, undefined, true, "native"), null);
    assert.equal(media.useProfileBanner({ userId: peerId }, { imageUri: "preview" }, true, "preview"), "preview");
    assert.match(surface.backgroundImage, /linear-gradient\(132deg,#5865f266 0%,#33ff9966 40%,#eb459e66 100%\)/);
    assert.match(surface.backgroundImage, /url\("data:image\/gif/);
    assert.doesNotMatch(media.useProfileSurfaceProps(peerId, null).style.backgroundImage, /132deg/);
    globalThis.testWebpack.AccessibilityStore.useReducedMotion = true;
    assert.match(media.useProfileSurfaceProps(peerId).style.backgroundImage, /url\("data:image\/png/);
    globalThis.testWebpack.AccessibilityStore.useReducedMotion = false;
    const old = await send(origin + "/v3/looks", { headers: peerHeaders }).then(response => response.json());
    const priorLook = old.looks.find(x => x.userId === peerId).look;
    assert.deepEqual(priorLook.gradient, gradient);
    assert.equal(priorLook.bannerHidden, undefined);
    assert.equal(priorLook.fullProfileGradient, undefined);
    assert.equal(priorLook.splitProfileGradients, undefined);
    const projected = await send(origin + "/v2/looks", { headers: peerHeaders }).then(response => response.json());
    const previousShape = projected.looks.find(x => x.userId === peerId).look;
    assert.deepEqual(previousShape.colors, colors);
    assert.equal(previousShape.gradient, undefined);
    assert.equal(previousShape.background, undefined);
    assert.equal((await send(origin + "/v2/art/" + peerId + "/" + projected.looks[0].revision + "/background", { headers: peerHeaders })).status, 404);
    assert.equal(wearables.useLocalNameplate({ id: peerId }).palette, "pink");
    class NativeProfile {
        get primaryColor() { return this.themeColors?.[0]; }
        getBannerURL() { return "native-banner"; }
    }
    const originalProfile = Object.assign(new NativeProfile(), { userId: peerId });
    const rendered = wearables.useLocalDisplayProfile(originalProfile, peerId);
    assert.deepEqual(rendered.themeColors, colors);
    assert.equal(rendered.primaryColor, colors[0]);
    assert.equal(rendered.getBannerURL({ canAnimate: false }), null);
    assert.equal(originalProfile.getBannerURL(), "native-banner");
    assert.equal(wearables.getLocalProfileItem(effect.skuId), undefined);
    assert.equal(wearables.getLocalProfileItem(rendered.profileEffect.skuId).effects[0].src, effect.effects[0].src);
    assert.equal(wearables.getLocalProfileItem(rendered.profileFrame.skuId).skuId, frame.skuId);

    await sync.changeRelaySharing(true);
    await media.setAppearance(ownId, { avatar: gif, banner: gif, background: gif, gradient, backgroundShade, ...variants });
    await names.setLocalNameStyle(ownId, style);
    await Promise.all([effect, nameplate, frame].map(item => wearables.setLocalWearable(ownId, item.type, item)));
    await state.setSelection(ownId, { version: 1, kind: "local", filename: "shared.png", image: files.decoration });
    const snapshot = () => send(origin + "/v4/looks", { headers: peerHeaders }).then(r => r.json());
    const ownLook = async () => (await snapshot()).looks.find(x => x.userId === ownId)?.look;
    await until(async () => !!(await ownLook())?.decoration);
    assert.deepEqual(await ownLook(), look);
    await sync.changeRelaySharing(false);
    assert.equal(await ownLook(), undefined);
    assert.match(media.getProfileAvatar({ id: ownId }, true), /^data:image\/gif/);
    await media.setAppearance(ownId, { avatar: undefined });
    assert.equal(media.getProfileAvatar({ id: ownId }, true, "native-avatar"), "native-avatar");
    assert.match(media.useProfileImage(ownId, "banner", false), /^data:image\/png/);
    await wearables.applyLocalLook(ownId);
    assert.equal(media.useProfileImage(ownId, "banner", false), undefined);
    assert.equal(media.useProfileSurfaceProps(ownId).style, undefined);
    await sync.disconnectRelay();
    assert.equal(media.useProfileImage(peerId, "banner", false), undefined);
    assert.equal(names.useRenderedNameStyle(peerId), undefined);
});

for (const httpsProxy of [false, true]) {
    test(httpsProxy ? "Vesktop signs behind a public HTTPS proxy and syncs to its HTTP upstream"
        : "the public relay connects after Discord sign-in and only uploads after sharing is enabled", async t => {
        const { mkdtemp, rm } = await import("node:fs/promises");
        const { join } = await import("node:path");
        const { tmpdir } = await import("node:os");
        const { createRelay } = await import("../relay/server.mjs");
        const { createDiscordAuth } = await import("../relay/oauth.mjs");
        const { relayFetch } = await import("./relay-wire.mjs");
        const sync = await import("../src/userplugins/localAvatarDecorations/relayClient.ts");
        const origin = "https://decors.example.com";
        const ownId = "1220513974750806132";
        const dir = await mkdtemp(join(tmpdir(), "local-wardrobe-oauth-"));
        t.after(() => rm(dir, { recursive: true, force: true }));
        const oauth = await createDiscordAuth({
            origin, httpsProxy, clientId: "1220513974750806128", clientSecret: "mock-secret", file: join(dir, "sessions.json"),
            fetcher: async url => {
                if (url.endsWith("/token/revoke")) return new Response(null, { status: 204 });
                if (url.endsWith("/users/@me")) return Response.json({ id: ownId });
                return Response.json({ access_token: "mock-discord-token", scope: "identify", token_type: "Bearer" });
            }
        });
        const server = createRelay({}, { oauth });
        const wire = relayFetch(server);
        const send = (url, opts) => wire(url.replace("https:", "http:"), opts);
        let credential;
        let synced = false;
        let receivedSnapshot = false;
        const originalFetch = globalThis.fetch;
        const originalWeb = globalThis.IS_WEB;
        globalThis.IS_WEB = true;
        globalThis.fetch = async (url, options) => {
            const response = await send(url, options);
            if (url.endsWith("/v4/looks") && response.ok) receivedSnapshot = true;
            if (url.endsWith("/v1/auth/claim") && response.status === 200) credential = (await response.clone().json()).key;
            if (url.endsWith("/v1/me") && options.method === "POST" && response.status === 200) {
                assert.equal(!!options.headers["X-Relay-Proof"], httpsProxy);
                synced = true;
            }
            return response;
        };
        t.after(() => {
            sync.clearRelaySession();
            state.stop();
            server.emit("close");
            globalThis.fetch = originalFetch;
            globalThis.IS_WEB = originalWeb;
        });

        userId = ownId;
        state.start();
        await state.loadCurrent();
        assert.equal(await state.setSelection(ownId, { version: 1, kind: "local", filename: "shared.png", image: new Blob([png]) }), true);
        assert.equal(await sync.inspectRelay(origin), "discord");
        const pair = await sync.beginRelayVerification(origin);
        assert.equal(sync.relayAuthorizationLink(origin, pair.authorizeUrl), pair.authorizeUrl);
        assert.equal(!!pair.signingKey, httpsProxy);
        const altered = new URL(pair.authorizeUrl);
        altered.searchParams.set("scope", "identify email");
        assert.equal(sync.relayAuthorizationLink(origin, altered.href), undefined);
        assert.equal(sync.relayAuthorizationLink("https://elsewhere.example", pair.authorizeUrl), undefined);
        assert.equal(sync.relayAuthorizationLink(origin, pair.authorizeUrl.replace("discord.com", "discord.example")), undefined);
        assert.equal(await sync.claimRelayVerification(pair, new AbortController().signal), false);
        assert.equal(credential, undefined);
        const query = new URLSearchParams({ code: "authorization-code", iss: "https://discord.com",
            state: new URL(pair.authorizeUrl).searchParams.get("state") });
        assert.equal((await send(origin + "/oauth/discord/callback?" + query)).status, 200);
        assert.equal(await sync.claimRelayVerification(pair, new AbortController().signal), true);
        assert.equal(sync.useSyncStatus().share, false);
        for (let i = 0; i < 80 && !receivedSnapshot; i++) await new Promise(resolve => setTimeout(resolve, 20));
        assert.ok(receivedSnapshot);
        assert.equal(synced, false);
        await sync.changeRelaySharing(true);
        for (let i = 0; i < 80 && !synced; i++) await new Promise(resolve => setTimeout(resolve, 20));
        assert.ok(synced, "An already-equipped avatar syncs after an explicit opt-in.");
        await sync.disconnectRelay();
        assert.equal((await send(origin + "/v1/looks", { headers: { Authorization: "Bearer " + credential } })).status, 401);
        assert.match(state.useAccountUrl({ id: ownId }), /^data:image\/png/);
    });
}

test("the approved Vesktop bridge syncs a signed plain HTTP look without exposing an arbitrary fetch", async t => {
    const { mkdtemp, rm } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const { createRelay } = await import("../relay/server.mjs");
    const { createDiscordAuth } = await import("../relay/oauth.mjs");
    const { relayFetch } = await import("./relay-wire.mjs");
    const media = await import("../src/userplugins/localAvatarDecorations/appearance.ts");
    const sync = await import("../src/userplugins/localAvatarDecorations/relayClient.ts");
    const origin = "http://203.0.113.10:8443";
    const ownId = "1220513974750806133";
    const dir = await mkdtemp(join(tmpdir(), "local-wardrobe-plain-http-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const oauth = await createDiscordAuth({
        origin, allowHttp: true, clientId: "1220513974750806128", clientSecret: "mock-secret", file: join(dir, "sessions.json"),
        fetcher: async url => {
            if (url.endsWith("/token/revoke")) return new Response(null, { status: 204 });
            if (url.endsWith("/users/@me")) return Response.json({ id: ownId });
            return Response.json({ access_token: "mock-discord-token", scope: "identify", token_type: "Bearer" });
        }
    });
    let server = createRelay({}, { oauth });
    const bridgeEvent = { senderFrame: { url: "https://discord.com/channels/@me", parent: null } };
    const previousSettings = globalThis.testNativeSettings;
    const previousNative = globalThis.VencordNative;
    const previousFetch = globalThis.fetch;
    const previousWeb = globalThis.IS_WEB;
    globalThis.testNativeSettings = { store: { customCspRules: { "203.0.113.10:8443": ["connect-src"] } } };
    const { requestHttpRelay } = await import("../src/userplugins/localAvatarDecorations/native.ts");

    let credential;
    const posted = [];
    globalThis.IS_WEB = false;
    globalThis.VencordNative = {
        pluginHelpers: { LocalAvatarDecorations: { requestHttpRelay: input => requestHttpRelay(bridgeEvent, input) } },
        csp: { isDomainAllowed: async () => true }
    };
    globalThis.fetch = async (url, opts) => {
        assert.equal(new URL(url).origin, origin);
        assert.equal(opts.redirect, "error");
        const response = await relayFetch(server)(url, opts);
        if (url.endsWith("/v1/auth/claim") && response.status === 200) credential = (await response.clone().json()).key;
        if (opts.method === "POST") posted.push({ path: new URL(url).pathname, status: response.status, signed: !!opts.headers["X-Relay-Proof"] });
        return response;
    };
    t.after(() => {
        sync.clearRelaySession();
        media.clearAppearance();
        state.stop();
        server.emit("close");
        globalThis.testNativeSettings = previousSettings;
        globalThis.VencordNative = previousNative;
        globalThis.fetch = previousFetch;
        globalThis.IS_WEB = previousWeb;
    });

    await assert.rejects(requestHttpRelay(bridgeEvent, { origin, method: "GET", path: "//example.com" }), /Invalid relay route/);
    await assert.rejects(requestHttpRelay(bridgeEvent, { origin: "http://127.0.0.1:8123", method: "GET", path: "/v1/info" }), /not approved/);
    await assert.rejects(requestHttpRelay(bridgeEvent, { origin, method: "GET", path: "/v4/looks", key: ownId + "." + "a".repeat(64) }), /signed credential/);
    await assert.rejects(requestHttpRelay({ senderFrame: { url: "https://evil.example/", parent: null } },
        { origin, method: "GET", path: "/v1/info" }), /Unexpected Discord frame/);

    userId = ownId;
    state.start();
    await state.loadCurrent();
    await media.loadAppearance();
    await media.setAppearance(ownId, { background: new Blob([png]), bannerHidden: true, colors: [0x345678, 0xabcdef] });
    await state.setSelection(ownId, { version: 1, kind: "local", filename: "shared.png", image: new Blob([png]) });
    assert.equal(await sync.inspectRelay(origin), "discord");
    const pair = await sync.beginRelayVerification(origin);
    assert.equal(pair.signingKey.type, "private");
    assert.equal(pair.signingKey.extractable, false);
    assert.equal(sync.relayAuthorizationLink(origin, pair.authorizeUrl), pair.authorizeUrl);
    const query = new URLSearchParams({ code: "authorization-code", iss: "https://discord.com",
        state: new URL(pair.authorizeUrl).searchParams.get("state") });
    assert.equal((await relayFetch(server)(origin + "/oauth/discord/callback?" + query)).status, 200);
    assert.equal(await sync.claimRelayVerification(pair, new AbortController().signal), true);
    assert.equal(sync.useSyncStatus().share, false);
    await sync.changeRelaySharing(true);
    for (let i = 0; i < 80 && !posted.some(row => row.path === "/v4/me" && row.status === 200 && row.signed); i++) {
        await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.ok(posted.some(row => row.path === "/v4/me" && row.status === 200 && row.signed));
    server.emit("close");
    server = createRelay({}, { oauth });
    await sync.disconnectRelay();
    assert.ok(posted.some(row => row.path === "/v1/auth/logout" && row.status === 428));
    assert.ok(posted.some(row => row.path === "/v1/auth/logout" && row.status === 204));
    const revoked = await relayFetch(server)(origin + "/v1/looks", { headers: { Authorization: "Bearer " + credential } });
    assert.equal(revoked.status, 401);
});

test("the approved native relay hostname connects to a pinned public address and rejects private DNS answers", async t => {
    const { requestHttpRelay } = await import("../src/userplugins/localAvatarDecorations/native.ts");
    const previousSettings = globalThis.testNativeSettings;
    const previousDns = globalThis.testDns;
    const previousFetch = globalThis.testPinnedRelayFetch;
    const frame = { senderFrame: { url: "https://discord.com/channels/@me", parent: null } };
    t.after(() => {
        globalThis.testNativeSettings = previousSettings;
        globalThis.testDns = previousDns;
        globalThis.testPinnedRelayFetch = previousFetch;
    });
    globalThis.testNativeSettings = { store: { customCspRules: { "relay.example.test:51820": ["connect-src"] } } };
    const seen = [];
    globalThis.testPinnedRelayFetch = async (target, method, headers) => {
        seen.push({ target, method, host: headers.Host });
        return Response.json({ mode: "discord" });
    };
    globalThis.testDns = async (_host, family) => family === 4 ? ["10.0.0.8", "93.184.216.34"] : [];
    const input = { origin: "http://relay.example.test:51820", method: "GET", path: "/v1/info" };
    assert.equal((await requestHttpRelay(frame, input)).status, 200);
    assert.deepEqual(seen, [{ target: "http://93.184.216.34:51820/v1/info", method: "GET", host: "relay.example.test:51820" }]);
    globalThis.testDns = async (_host, family) => family === 4 ? ["127.0.0.1", "169.254.169.254"] : ["::1", "fd00::1"];
    await assert.rejects(requestHttpRelay(frame, input), /does not resolve to a public IP/);
    assert.equal(seen.length, 1);
});

test("saved looks persist per account and reload the full staged appearance without wearing it", async t => {
    const { saveLookPreset, listLookPresets, prepareLookPreset, deleteLookPreset } =
        await import("../src/userplugins/localAvatarDecorations/lookPresets.ts");
    const { mergeWardrobeDraft } = await import("../src/userplugins/localAvatarDecorations/wardrobeDraft.ts");
    const first = "preset-owner";
    const second = "preset-other";
    userId = first;
    state.start();
    t.after(() => state.stop());
    const live = { equipped: {}, appearance: { background: new Blob([png]) } };
    const gradient = { angle: 90, stops: [{ at: 0, color: 0xabcdef }, { at: 100, color: 0x121212 }] };
    const nameStyle = { fontId: 11, effectId: 2, colors: [1, 2] };
    const nameplate = { type: 2, skuId: "123456789012345678", asset: "nameplates/hello" };
    const chosen = mergeWardrobeDraft(live, {
        picks: { 0: { type: 0, item: { type: 0, selection: { version: 1, kind: "local", filename: "lace.png", image: new Blob([png]) } } },
            2: { type: 2, item: { type: 2, item: nameplate } } },
        nameStyle, appearance: { banner: new Blob([png]), gradient, splitProfileGradients: true, fullProfileGradient: { ...gradient, angle: 45 },
            bannerHidden: true, backgroundShade: 25 }
    });
    const [entry] = await saveLookPreset(first, " Evening ", chosen);
    assert.equal(entry.name, "Evening");
    userId = second;
    assert.deepEqual(await listLookPresets(second), []);
    assert.deepEqual(await listLookPresets(first), []);
    await deleteLookPreset(first, entry.id);
    userId = first;
    assert.equal((await listLookPresets(first))[0].id, entry.id);
    const prepared = await prepareLookPreset((await listLookPresets(first))[0].look);
    assert.deepEqual(prepared.skipped, []);
    assert.equal(prepared.draft.picks[0].item.selection.filename, "lace.png");
    assert.deepEqual(prepared.draft.picks[2].item.item, nameplate);
    assert.deepEqual(prepared.draft.nameStyle, nameStyle);
    assert.equal(prepared.draft.appearance.bannerHidden, true);
    assert.equal(prepared.draft.appearance.fullProfileGradient.angle, 45);
    assert.match(prepared.draft.images.banner.staticUrl, /^data:image\/png/);
    assert.match(prepared.draft.images.background.staticUrl, /^data:image\/png/);
    assert.equal(state.getActive(), undefined);
    assert.deepEqual(await deleteLookPreset(first, entry.id), []);
});

test("saved looks skip unreadable banner files and unavailable gallery art without clearing those slots", async t => {
    const { prepareLookPreset } = await import("../src/userplugins/localAvatarDecorations/lookPresets.ts");
    const { mergeWardrobeDraft } = await import("../src/userplugins/localAvatarDecorations/wardrobeDraft.ts");
    blocked = true;
    t.after(() => { blocked = false; });
    const valid = new Blob([png]);
    const selected = { version: 1, kind: "local", filename: "kept", image: valid };
    const look = await prepareLookPreset({
        avatar: { version: 1, kind: "gallery", url: "https://discord-decoration.art/decorations/missing.png", label: "missing" },
        appearance: { banner: new Blob(["broken"]), background: valid, bannerHidden: true },
        equipped: {},
        nameStyle: { fontId: 11, effectId: 1, colors: [1] }
    });
    assert.deepEqual(look.skipped.sort(), ["avatar decoration", "banner"]);
    const resolved = mergeWardrobeDraft({ avatar: selected, appearance: { banner: valid }, equipped: {} }, look.draft);
    assert.equal(resolved.avatar, selected);
    assert.equal(resolved.appearance.banner, valid);
    assert.equal(resolved.appearance.background, valid);
    assert.equal(resolved.appearance.bannerHidden, undefined);
    assert.deepEqual(resolved.nameStyle.colors, [1]);
});

test("failed batch writes leave the entire look unchanged and successful writes notify after all slots commit", async t => {
    const appearance = await import("../src/userplugins/localAvatarDecorations/appearance.ts");
    const names = await import("../src/userplugins/localAvatarDecorations/nameStyles.ts");
    const wearables = await import("../src/userplugins/localAvatarDecorations/wearables.ts");
    userId = "atomic-look";
    state.start();
    t.after(() => {
        batchWriteError = undefined;
        appearance.clearAppearance();
        names.clearLocalNameStyle();
        wearables.clearLocalWearables();
        state.stop();
    });
    await Promise.all([state.loadCurrent(), appearance.loadAppearance(), names.loadLocalNameStyle(), wearables.loadLocalWearables()]);
    const old = { colors: [1, 2] };
    await appearance.setAppearance(userId, old);
    const card = { type: 2, skuId: "123456789012345678", asset: "plates/example" };
    const nameStyle = { fontId: 11, effectId: 1, colors: [3] };
    const avatar = { version: 1, kind: "local", filename: "new.png", image: new Blob([png]) };
    const changes = () => ({ avatar, equipped: { 2: card }, nameStyle, appearance: { colors: [4, 5] } });
    batchWriteError = new Error("QuotaExceededError");
    await assert.rejects(wearables.saveLocalLook(userId, changes), /QuotaExceededError/);
    assert.deepEqual(appearance.getAppearance().saved.colors, old.colors);
    assert.equal(names.getOwnStyle(), undefined);
    assert.deepEqual(wearables.getOwnItems(), {});
    assert.equal(state.getActive(), undefined);
    assert.equal(db.has("localAvatarDecorations:v1:" + userId), false);

    batchWriteError = undefined;
    const observed = [];
    const listener = () => observed.push([
        state.getActive()?.selection.filename, wearables.getOwnItems()?.[2]?.skuId,
        names.getOwnStyle()?.colors[0], appearance.getAppearance()?.saved.colors
    ]);
    const unsubscribe = [state.subscribeActive(listener), wearables.subscribeWearables(listener),
        names.subscribeNameStyle(listener), appearance.subscribeAppearance(listener)];
    t.after(() => unsubscribe.forEach(fn => fn()));
    assert.deepEqual(await wearables.saveLocalLook(userId, changes), { saved: true, skipped: [] });
    assert.deepEqual(observed, [["new.png", card.skuId, 3, [4, 5]]]);
});

test("applying a draft skips an avatar decoration that disappeared after preset loading and keeps the remaining edits", async t => {
    const appearance = await import("../src/userplugins/localAvatarDecorations/appearance.ts");
    const names = await import("../src/userplugins/localAvatarDecorations/nameStyles.ts");
    const wearables = await import("../src/userplugins/localAvatarDecorations/wearables.ts");
    const { prepareLookPreset } = await import("../src/userplugins/localAvatarDecorations/lookPresets.ts");
    userId = "atomic-unavailable";
    state.start();
    t.after(() => {
        blocked = false;
        appearance.clearAppearance();
        names.clearLocalNameStyle();
        wearables.clearLocalWearables();
        state.stop();
    });
    await state.loadCurrent();
    const previous = { version: 1, kind: "local", filename: "previous.png", image: new Blob([png]) };
    assert.equal(await state.setSelection(userId, previous), true);
    const nameStyle = { fontId: 11, effectId: 1, colors: [5] };
    const banner = new Blob([png]);
    await appearance.setAppearance(userId, { banner });
    const preset = await prepareLookPreset({
        avatar: { version: 1, kind: "gallery", url: "https://discord-decoration.art/decorations/example.png", label: "Example" },
        appearance: { colors: [3, 4], banner }, equipped: {}, nameStyle
    });
    assert.deepEqual(preset.skipped, []);
    blocked = true;
    const applied = await wearables.saveLocalLook(userId, () => ({
        avatar: preset.draft.picks[0].item.selection,
        appearance: { banner: new Blob(["broken after import"]), colors: [3, 4] },
        nameStyle
    }), true);
    assert.equal(applied.saved, true);
    assert.deepEqual(applied.skipped.sort(), ["avatar decoration", "banner"]);
    assert.equal(state.getActive().selection.filename, "previous.png");
    assert.deepEqual(names.getOwnStyle(), nameStyle);
    assert.deepEqual(appearance.getAppearance().saved.colors, [3, 4]);
    assert.deepEqual(await appearance.getAppearance().saved.banner.arrayBuffer(), await banner.arrayBuffer());
});

test("disconnect clears a key-mode relay look even while publishing is paused for Apply", async t => {
    const sync = await import("../src/userplugins/localAvatarDecorations/relayClient.ts");
    const { createRelay, digestKey } = await import("../relay/server.mjs");
    const { relayFetch } = await import("./relay-wire.mjs");
    const id = "1220513974750806200", peer = "1220513974750806201";
    const ownKey = id + "." + "a".repeat(64), peerKey = peer + "." + "b".repeat(64);
    const origin = "http://127.0.0.1:8787";
    const server = createRelay({ [id]: digestKey(ownKey), [peer]: digestKey(peerKey) });
    const send = relayFetch(server), original = globalThis.fetch, originalWeb = globalThis.IS_WEB;
    globalThis.IS_WEB = true;
    globalThis.fetch = send;
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    t.after(() => {
        release();
        sync.clearRelaySession();
        state.stop();
        globalThis.fetch = original;
        globalThis.IS_WEB = originalWeb;
        server.emit("close");
    });
    userId = id;
    state.start();
    await state.loadCurrent();
    await state.setSelection(id, { version: 1, kind: "decor", hash: "a".repeat(32), animated: false, label: "Demo" });
    await sync.connectRelay(origin, ownKey);
    await sync.changeRelaySharing(true);
    const peek = () => send(origin + "/v4/looks", { headers: { Authorization: "Bearer " + peerKey } }).then(r => r.json());
    const hasShared = async () => (await peek()).looks.some(entry => entry.userId === id);
    for (let i = 0; i < 80 && !await hasShared(); i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok(await hasShared());
    const pending = sync.publishAfterApply(() => gate);
    assert.equal(await sync.disconnectRelay(), undefined);
    assert.equal(await hasShared(), false);
    release();
    await pending;
});

async function shareFixture(t, id) {
    const media = await import("../src/userplugins/localAvatarDecorations/appearance.ts");
    const sync = await import("../src/userplugins/localAvatarDecorations/relayClient.ts");
    const { createRelay, digestKey } = await import("../relay/server.mjs");
    const { relayFetch } = await import("./relay-wire.mjs");
    const peer = "1220513974750806208";
    const ownKey = id + "." + "a".repeat(64), peerKey = peer + "." + "b".repeat(64);
    const origin = "http://127.0.0.1:8787";
    const server = createRelay({ [id]: digestKey(ownKey), [peer]: digestKey(peerKey) });
    const send = relayFetch(server), original = globalThis.fetch, originalWeb = globalThis.IS_WEB;
    globalThis.IS_WEB = true;
    globalThis.fetch = send;
    userId = id;
    state.start();
    t.after(() => {
        sync.clearRelaySession();
        media.clearAppearance();
        state.stop();
        globalThis.fetch = original;
        globalThis.IS_WEB = originalWeb;
        server.emit("close");
    });
    await Promise.all([state.loadCurrent(), media.loadAppearance()]);
    const visible = async () => (await send(origin + "/v4/looks", {
        headers: { Authorization: "Bearer " + peerKey }
    }).then(response => response.json())).looks.find(entry => entry.userId === id);
    const until = async check => {
        for (let i = 0; i < 100; i++) {
            if (await check()) return;
            await new Promise(resolve => setTimeout(resolve, 20));
        }
        assert.fail("Timed out waiting for the shared look.");
    };
    return { send, origin, ownKey, visible, until, media, sync };
}

test("a locally valid animation beyond the relay budget only omits that slot", async t => {
    const id = "1220513974750806210";
    const { origin, ownKey, visible, until, media, sync } = await shareFixture(t, id);
    const originalBitmap = globalThis.createImageBitmap, originalDocument = globalThis.document;
    globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
    globalThis.document = { createElement: () => ({ getContext: () => ({ drawImage() {} }),
        toDataURL: () => "data:image/png;base64," + png.toString("base64") }) };
    t.after(() => {
        globalThis.createImageBitmap = originalBitmap;
        globalThis.document = originalDocument;
    });
    await media.setAppearance(id, { colors: [1, 2] });
    await sync.connectRelay(origin, ownKey);
    await sync.changeRelaySharing(true);
    await until(async () => !!(await visible())?.look.colors);
    const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
    const repeated = new Blob([gif.subarray(0, 19), ...Array(301).fill(gif.subarray(19, -1)), gif.subarray(-1)], { type: "image/gif" });
    assert.equal(await media.setAppearance(id, { banner: repeated, colors: [3, 4] }), true);
    assert.ok(media.getAppearance().banner.animatedUrl);
    await until(() => /Not shared: banner/.test(sync.useSyncStatus().detail));
    assert.deepEqual((await visible()).look.colors, [3, 4]);
    assert.equal((await visible()).look.banner, undefined);
});

test("sharing off waits for an upload already on the wire and clears after it arrives", async t => {
    const id = "1220513974750806211";
    const { send, origin, ownKey, visible, until, media, sync } = await shareFixture(t, id);
    let release, entered, posted, clears = 0;
    const gate = new Promise(resolve => { release = resolve; });
    const started = new Promise(resolve => { entered = resolve; });
    t.after(release);
    globalThis.fetch = async (url, opts) => {
        if (new URL(url).pathname === "/v2/me" && opts.method === "POST") {
            entered();
            await gate;
            // A native bridge upload can't be cancelled by the renderer once on the wire.
            const response = await send(url, { ...opts, signal: undefined });
            posted = response.status;
            return response;
        }
        if (new URL(url).pathname === "/v1/me/clear") clears++;
        return send(url, opts);
    };
    await media.setAppearance(id, { colors: [1, 2] });
    await sync.connectRelay(origin, ownKey);
    await sync.changeRelaySharing(true);
    await started;
    const stopped = sync.changeRelaySharing(false);
    await until(() => db.get("localAvatarDecorations:relay:v1:" + id)?.share === false);
    assert.equal(clears, 0);
    release();
    assert.equal(await stopped, undefined);
    assert.equal(posted, 200);
    assert.equal(clears, 1);
    assert.equal(await visible(), undefined);
});

test("gallery downloads retry with a delay while a partial look stays shared", async t => {
    const id = "1220513974750806212";
    const { send, visible, origin, ownKey, until, media, sync } = await shareFixture(t, id);
    const originalTimeout = globalThis.setTimeout, originalNow = Date.now;
    let offset = 0;
    Date.now = () => originalNow() + offset;
    globalThis.setTimeout = (work, delay, ...args) => originalTimeout(work, delay === 12_000 ? 50 : delay, ...args);
    t.after(() => { globalThis.setTimeout = originalTimeout; Date.now = originalNow; });
    let galleryReady = false, galleryFetches = 0, renewals = 0;
    globalThis.fetch = async (url, opts) => {
        if (new URL(url).hostname === "discord-decoration.art") {
            galleryFetches++;
            return galleryReady ? new Response(png, { headers: { "content-type": "image/png" } }) : new Response(null, { status: 503 });
        }
        if (/^\/v1\/me\/[a-f0-9]{32}$/.test(new URL(url).pathname)) renewals++;
        return send(url, opts);
    };
    await state.setSelection(id, { version: 1, kind: "gallery", url: "https://discord-decoration.art/decorations/example.png", label: "Example" });
    await media.setAppearance(id, { colors: [1, 2] });
    await sync.connectRelay(origin, ownKey);
    await sync.changeRelaySharing(true);
    await until(async () => !!(await visible())?.look.colors);
    await until(() => renewals >= 2);
    assert.equal(galleryFetches, 1);
    assert.equal((await visible()).look.decoration, undefined);
    galleryReady = true;
    offset = 24_000;
    await until(async () => (await visible())?.look.decoration?.kind === "file");
    assert.equal(galleryFetches, 2);
    assert.deepEqual((await visible()).look.colors, [1, 2]);
});

test("linked appearance marks only the full profile as a shared surface", async t => {
    const media = await import("../src/userplugins/localAvatarDecorations/appearance.ts");
    const id = "linked-profile-surfaces";
    userId = id;
    state.start();
    t.after(() => { media.clearAppearance(); state.stop(); });
    await media.loadAppearance();
    const modal = "theme-dark custom-user-profile-theme user-profile-modal-v2";
    const card = "theme-dark custom-user-profile-theme user-profile-popout";
    const stops = [{ at: 0, color: 0x112233 }, { at: 100, color: 0xaabbcc }];
    assert.equal(media.useProfileSurfaceProps(id, undefined, modal)["data-vc-lad-shared-surface"], undefined);
    await media.setAppearance(id, { gradient: { angle: 90, stops }, background: new Blob([png]) });
    const fullSurface = media.useProfileSurfaceProps(id, undefined, modal);
    assert.equal(fullSurface["data-vc-lad-shared-surface"], "");
    assert.match(fullSurface.style.backgroundImage, /linear-gradient\(90deg,.*url\("data:image\/png/);
    assert.equal(media.useProfileSurfaceProps(id, undefined, card)["data-vc-lad-shared-surface"], undefined);
    assert.equal(media.useProfileSurfaceProps(id, null, modal)["data-vc-lad-shared-surface"], undefined);
    await media.setAppearance(id, { splitProfileGradients: true, fullProfileGradient: { angle: 45, stops } });
    assert.equal(media.useProfileSurfaceProps(id, undefined, modal)["data-vc-lad-shared-surface"], undefined);
    assert.match(media.useProfileSurfaceProps(id, undefined, modal).style.backgroundImage, /45deg/);
    assert.match(media.useProfileSurfaceProps(id, undefined, card).style.backgroundImage, /90deg/);
});
