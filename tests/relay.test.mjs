import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";

import { createRelay, digestKey } from "../relay/server.mjs";
import { relayOrigin } from "../src/userplugins/localAvatarDecorations/relayProtocol.ts";
import { relayFetch, relayWire } from "./relay-wire.mjs";

const a = "1220513974750806128";
const b = "1220513974750806129";
const keyA = a + "." + "a".repeat(64);
const keyB = b + "." + "b".repeat(64);
const keys = { [a]: digestKey(keyA), [b]: digestKey(keyB) };
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRuoAAAAASUVORK5CYII=", "base64");
const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
const discord = { kind: "discord", reference: { type: "hash", hash: "a_".concat("a".repeat(32)) }, animated: true };

async function setup(t, options) {
    const server = createRelay(keys, options);
    t.after(() => server.emit("close"));
    const origin = "http://127.0.0.1:8787";
    const fetch = relayFetch(server);
    const open = relayWire(server);
    async function request(path, { method = "GET", headers = {}, body, key = keyA, type } = {}) {
        if (key) headers.Authorization = "Bearer " + key;
        if (type) headers["Content-Type"] = type;
        return fetch(origin + path, { method, headers, body });
    }
    const put = (art, key, type = "application/json") => request("/v1/me", {
        method: "POST", body: type === "application/json" ? JSON.stringify(art) : art, type, key
    });
    const looks = key => request("/v1/looks", { key }).then(r => r.json());
    const clear = key => request("/v1/me/clear", { key, method: "POST" });
    return { origin, request, put, looks, clear, open, server };
}

test("relay addresses default to HTTPS and allow explicit HTTP hostnames or IPs", () => {
    assert.equal(relayOrigin("decors.example.com:8443"), "https://decors.example.com:8443");
    assert.equal(relayOrigin("127.0.0.1:8787"), "https://127.0.0.1:8787");
    assert.equal(relayOrigin("http://127.0.0.1:8787"), "http://127.0.0.1:8787");
    assert.equal(relayOrigin("http://[::1]:8787"), "http://[::1]:8787");
    assert.equal(relayOrigin("http://192.168.0.11:8787"), "http://192.168.0.11:8787");
    assert.equal(relayOrigin("http://203.0.113.10:8765"), "http://203.0.113.10:8765");
    assert.equal(relayOrigin("http://relay.example:51820"), "http://relay.example:51820");
    for (const address of ["", "http://relay..example", "http://name_with_underscore.example", "https://user@relay.example",
        "https://relay.example/path", "https://relay.example/?x=1", "https://relay.example/#relay", "https://relay.example\\example", "file:///tmp/test"]) {
        assert.equal(relayOrigin(address), undefined, address);
    }
});

test("per-user keys isolate writes and both members can read the same decoration", async t => {
    const { request, put, looks, clear } = await setup(t);
    assert.equal((await request("/v1/looks", { key: "" })).status, 401);
    assert.equal((await request("/v1/looks", { key: b + keyA.slice(a.length) })).status, 401);
    assert.equal((await put({ ...discord, userId: b }, keyA)).status, 400);
    assert.equal((await put(discord, keyA)).status, 200);
    const snapshot = await looks(keyB);
    assert.equal(snapshot.userId, b);
    assert.equal(snapshot.looks.length, 1);
    assert.equal(snapshot.looks[0].userId, a);
    assert.deepEqual(snapshot.looks[0].look, discord);
    assert.equal((await clear(keyB)).status, 204);
    assert.equal((await looks(keyA)).looks.length, 1);
    assert.equal((await clear(keyA)).status, 204);
    assert.deepEqual((await looks(keyB)).looks, []);
});

test("only Discord origins can read authenticated requests from the renderer", async t => {
    const { request } = await setup(t);
    const preflight = await request("/v1/me", { method: "OPTIONS", key: "", headers: { Origin: "https://discord.com" } });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "https://discord.com");
    assert.match(preflight.headers.get("access-control-allow-headers"), /Authorization/);
    assert.equal(preflight.headers.get("access-control-allow-methods"), "GET, POST");
    assert.equal((await request("/v1/me", { method: "PUT" })).status, 405);
    assert.equal((await request("/v1/me", { method: "DELETE" })).status, 405);
    assert.equal((await request("/v1/me/clear", { method: "POST", body: "unexpected" })).status, 400);
    assert.equal(preflight.headers.get("access-control-allow-credentials"), null);
    assert.equal((await request("/v1/looks", { headers: { Origin: "https://evil.example" } })).status, 403);
    assert.equal((await request("/v1/looks", { headers: { Origin: "https://discord.com" }, key: "" })).status, 401);
});

test("uploads allow bounded image files, return no filenames, and never fetch remote URLs", async t => {
    const { request, put, looks } = await setup(t);
    assert.equal((await put({ kind: "gallery", url: "http://127.0.0.1/" })).status, 400);
    assert.equal((await put({ kind: "discord", animated: false, reference: { type: "sku", skuId: a, assetId: "../../b" } })).status, 400);
    assert.equal((await put("/etc/passwd", keyA, "text/plain")).status, 415);
    assert.equal((await put(Buffer.from("<html>invalid</html>"), keyA, "application/octet-stream")).status, 422);
    assert.equal((await request("/v1/me", { method: "POST", type: "application/octet-stream", body: png,
        headers: { "Content-Encoding": "gzip" } })).status, 415);
    assert.equal((await put(Buffer.alloc(2 * 1024 * 1024 + 1), keyA, "application/octet-stream")).status, 413);
    const hugePng = Buffer.from(png);
    hugePng.writeUInt32BE(2000, 16);
    assert.equal((await put(hugePng, keyA, "application/octet-stream")).status, 422);
    const incompleteGif = gif.subarray(0, -1);
    assert.equal((await put(incompleteGif, keyA, "application/octet-stream")).status, 422);

    for (const [mime, bytes] of [["image/png", png], ["image/gif", gif]]) {
        const response = await put(bytes, keyA, "application/octet-stream");
        assert.equal(response.status, 200);
        const { revision } = await response.json();
        const path = "/v1/art/" + a + "/" + revision;
        assert.deepEqual((await looks(keyB)).looks, [{ userId: a, revision, look: { kind: "file" } }]);
        assert.equal((await request(path, { key: "" })).status, 401);
        assert.equal((await request(path + "?token=123", { key: keyB })).status, 404);
        const art = await request(path, { key: keyB });
        assert.equal(art.headers.get("content-type"), mime);
        assert.equal(art.headers.get("cache-control"), "no-store");
        assert.equal(art.headers.get("x-content-type-options"), "nosniff");
        assert.deepEqual(Buffer.from(await art.arrayBuffer()), bytes);
    }
});

test("only the owner's current revision renews, and offline decorations expire", async t => {
    let now = Date.now();
    const { request, put, looks } = await setup(t, { now: () => now, leaseMs: 2000 });
    const { revision } = await (await put(discord, keyA)).json();
    now += 1500;
    assert.equal((await request("/v1/me/" + revision, { method: "POST", key: keyB })).status, 404);
    assert.equal((await request("/v1/me/" + revision, { method: "POST", key: keyA })).status, 204);
    now += 1000;
    assert.equal((await looks(keyB)).looks.length, 1);
    now += 1001;
    assert.deepEqual((await looks(keyB)).looks, []);
    assert.equal((await request("/v1/me/" + revision, { method: "POST", key: keyA })).status, 404);
});

test("clearing a look invalidates an upload that already started", async t => {
    const { origin, clear, looks, open, server } = await setup(t);
    const bytes = Buffer.from(JSON.stringify(discord));
    let pending;
    const started = once(server, "request");
    const finished = new Promise((resolve, reject) => {
        pending = open(origin + "/v1/me", { method: "POST", headers: {
            Authorization: "Bearer " + keyA, "Content-Type": "application/json", "Content-Length": bytes.length
        } }, res => { res.resume(); resolve(res.statusCode); });
        pending.on("error", reject);
        pending.write(bytes.subarray(0, 16));
    });
    await started;
    try {
        assert.equal((await clear(keyA)).status, 204);
    } finally {
        pending.end(bytes.subarray(16));
    }
    assert.equal(await finished, 409);
    assert.deepEqual((await looks(keyB)).looks, []);
});

test("full look framing accepts only bounded slots and never accepts arbitrary artwork URLs", async () => {
    const {
        packLook, parseFullLook, unpackLook
    } = await import("../src/userplugins/localAvatarDecorations/relayProtocol.ts");
    assert.equal(parseFullLook({ avatar: "https://example.net/avatar.png" }), undefined);
    assert.equal(parseFullLook({ colors: [1, 0x1000000] }), undefined);
    assert.equal(parseFullLook({ nameStyle: { fontId: 55, effectId: 1, colors: [1] } }), undefined);
    assert.equal(parseFullLook({ equipped: { 1: { type: 1, skuId: "123456789012345678",
        effects: [{ src: "https://cdn.discordapp.com.example.net/assets/a.png" }] } } }), undefined);
    assert.equal(parseFullLook({ equipped: { 2: { type: 2, skuId: "123456789012345678", asset: "../../secret" } } }), undefined);

    const image = new Blob(["12345"]);
    const good = new Uint8Array(await packLook({ avatar: true, colors: [1, 2] }, { avatar: image }).arrayBuffer());
    assert.deepEqual(unpackLook(good, 5).look, { avatar: true, colors: [1, 2] });
    assert.equal(unpackLook(good, 4), undefined);
    assert.equal(unpackLook(good.subarray(0, -1), 5), undefined);
    assert.equal(unpackLook(Buffer.concat([good, Buffer.from([0])]), 5), undefined);
    const missing = new Uint8Array(await packLook({ banner: true }, {}).arrayBuffer());
    assert.equal(unpackLook(missing, 5), undefined);
    const extra = new Uint8Array(await packLook({ colors: [1, 2] }, { banner: image }).arrayBuffer());
    assert.equal(unpackLook(extra, 5), undefined);
});

test("extended profile metadata normalizes numeric stops and rejects URLs or unbounded styles", async () => {
    const { parseFullLook, parseProfileGradient } = await import("../src/userplugins/localAvatarDecorations/relayProtocol.ts");
    const gradient = { angle: 37, stops: [{ at: 95, color: 0xff0000 }, { at: 30, color: 0 }, { at: 5, color: 0xffffff }] };
    const parsed = parseFullLook({ background: true, backgroundShade: 25, gradient });
    assert.deepEqual(parsed.gradient.stops.map(stop => stop.at), [5, 30, 95]);
    assert.deepEqual(parsed.colors, [0xffffff, 0xff0000]);
    assert.equal(parseProfileGradient({ ...gradient, angle: "37deg" }), undefined);
    assert.equal(parseProfileGradient({ ...gradient, stops: Array(9).fill(gradient.stops[0]) }), undefined);
    assert.equal(parseProfileGradient({ ...gradient, stops: [{ at: -1, color: 0 }, gradient.stops[0]] }), undefined);
    assert.equal(parseFullLook({ background: true, backgroundShade: 100 }), undefined);
    assert.equal(parseFullLook({ gradient, backgroundShade: 50 }), undefined);
    assert.equal(parseFullLook({ background: "https://example.com/image.png" }), undefined);
});
