import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { createDiscordAuth, DISCORD_CALLBACK } from "../relay/oauth.mjs";
import { createRelay, digestKey } from "../relay/server.mjs";
import { relayProofMessage } from "../src/userplugins/localAvatarDecorations/relayProof.ts";
import { bodyDigest } from "../relay/proof.mjs";
import { relayFetch } from "./relay-wire.mjs";

const origin = "https://decors.example.com";
const id = "1220513974750806128";
const different = "1220513974750806129";
const appId = "1220513974750806130";

async function setup(t, allowHttp = false, httpsProxy = false) {
    const base = allowHttp ? "http://203.0.113.10:8443" : origin;
    const dir = await mkdtemp(join(tmpdir(), "relay-auth-test-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const file = join(dir, "sessions.json");
    const codes = new Map();
    const calls = [];
    let now = Date.now();
    const fetcher = async (url, opts) => {
        calls.push(url);
        assert.equal(opts.redirect, "error");
        if (url === "https://discord.com/api/v10/oauth2/token") {
            assert.equal(opts.body.get("grant_type"), "authorization_code");
            assert.equal(opts.body.get("redirect_uri"), base + DISCORD_CALLBACK);
            const code = opts.body.get("code");
            const info = codes.get(code);
            assert.ok(info);
            assert.equal(createHash("sha256").update(opts.body.get("code_verifier")).digest("base64url"), info.challenge);
            return Response.json({ access_token: "mock-access-" + code, refresh_token: "mock-refresh-" + code,
                token_type: "Bearer", scope: "identify" });
        }
        if (url === "https://discord.com/api/v10/users/@me") {
            const code = opts.headers.Authorization.slice("Bearer mock-access-".length);
            return Response.json({ id: codes.get(code).user, username: "Not retained", email: "Not retained" });
        }
        assert.equal(url, "https://discord.com/api/v10/oauth2/token/revoke");
        assert.ok(opts.body.get("token").startsWith("mock-refresh-"));
        return new Response(null, { status: 204 });
    };
    const options = { origin: base, allowHttp, httpsProxy, clientId: appId, clientSecret: "mock-app-secret", file, fetcher, now: () => now };

    async function launch() {
        const oauth = await createDiscordAuth(options);
        const server = createRelay({}, { oauth, now: () => now });
        t.after(() => server.emit("close"));
        const wire = relayFetch(server);
        return (path, method = "GET", credential, payload, proof) => wire("http://127.0.0.1" + path, {
            method, headers: {
                ...(credential ? { Authorization: "Bearer " + credential } : {}),
                ...(payload ? { "Content-Type": "application/json" } : {}),
                ...(proof ? { "X-Relay-Proof": proof } : {})
            },
            body: payload ? JSON.stringify(payload) : undefined
        });
    }

    async function begin(request, expected, actual, code, proofKey) {
        const response = await request("/v1/auth/start", "POST", null, { userId: expected, proofKey });
        assert.equal(response.status, 200);
        const { authorizeUrl, ticket } = await response.json();
        const auth = new URL(authorizeUrl);
        const query = auth.searchParams;
        assert.equal(auth.origin, "https://discord.com");
        assert.equal(auth.pathname, "/oauth2/authorize");
        assert.equal(query.get("client_id"), appId);
        assert.equal(query.get("redirect_uri"), base + DISCORD_CALLBACK);
        assert.equal(query.get("scope"), "identify");
        assert.equal(query.get("code_challenge_method"), "S256");
        assert.ok(!authorizeUrl.includes(ticket) && !authorizeUrl.includes("mock-app-secret"));
        codes.set(code, { user: actual, challenge: query.get("code_challenge") });
        const callback = DISCORD_CALLBACK + "?" + new URLSearchParams({ state: query.get("state"), code, iss: "https://discord.com" });
        return { authorizeUrl, ticket, callback };
    }
    return { file, launch, begin, calls, base, now: () => now, advance: ms => { now += ms; } };
}

test("a public relay verifies Discord identity and automatically hands the matching plugin a revocable session", async t => {
    const { launch, begin, file, calls } = await setup(t);
    const connect = await launch();
    assert.deepEqual(await (await connect("/v1/info")).json(), { mode: "discord", writes: "post", fullLook: 4 });
    assert.equal((await connect("/v1/looks")).status, 401);
    const pairing = await begin(connect, id, id, "consent-1");
    assert.equal((await connect("/v1/auth/claim", "POST", pairing.ticket)).status, 202);
    const callback = await connect(pairing.callback);
    assert.equal(callback.status, 200);
    assert.match(callback.headers.get("content-security-policy"), /frame-ancestors 'none'/);
    assert.doesNotMatch(await callback.text(), new RegExp(pairing.ticket + "|mock-access"));
    assert.equal((await connect(pairing.callback)).status, 400);
    const claim = await connect("/v1/auth/claim", "POST", pairing.ticket);
    assert.equal(claim.status, 200);
    const { key, expires } = await claim.json();
    assert.ok(key.startsWith(id + "."));
    assert.equal((await connect("/v1/auth/claim", "POST", pairing.ticket)).status, 404);
    assert.equal((await connect("/v1/looks", "GET", key.replace(id, different))).status, 401);
    assert.match(calls.at(-1), /token\/revoke$/);
    const store = await readFile(file, "utf8");
    assert.deepEqual(JSON.parse(store), { [id]: { digest: digestKey(key), expires } });
    assert.equal((await stat(file)).mode & 0o777, 0o600);

    const restarted = await launch();
    assert.deepEqual(await (await restarted("/v1/looks", "GET", key)).json(), { userId: id, looks: [] });
    assert.equal((await restarted("/v1/auth/logout", "POST", key)).status, 204);
    assert.equal((await restarted("/v1/looks", "GET", key)).status, 401);
    assert.deepEqual(JSON.parse(await readFile(file, "utf8")), {});
});

test("wrong Discord accounts, fake issuers, pairing tokens, and expired authorizations cannot publish", async t => {
    const { launch, begin, calls, advance } = await setup(t);
    const request = await launch();
    const wrong = await begin(request, id, different, "wrong-user");
    assert.equal((await request("/v1/me", "POST", wrong.ticket, { kind: "decor", hash: "b".repeat(32), animated: false })).status, 401);
    assert.equal((await request(wrong.callback)).status, 400);
    assert.equal((await request("/v1/auth/claim", "POST", wrong.ticket)).status, 403);

    const badIssuer = await begin(request, id, id, "bad-issuer");
    const previousCalls = calls.length;
    assert.equal((await request(badIssuer.callback.replace("discord.com", "evil.example"))).status, 400);
    assert.equal(calls.length, previousCalls);
    assert.equal((await request("/v1/auth/claim", "POST", badIssuer.ticket)).status, 403);

    const expired = await begin(request, id, id, "expired");
    advance(300_001);
    assert.equal((await request(expired.callback)).status, 400);
    assert.equal((await request("/v1/auth/claim", "POST", expired.ticket)).status, 404);
});

for (const httpsProxy of [false, true]) {
    test(httpsProxy ? "an HTTPS proxy with an HTTP backend also requires signed relay requests"
        : "plain HTTP requires the locally held signing key and binds proof to a route and body", async t => {
        const { launch, begin, file, base, now } = await setup(t, !httpsProxy, httpsProxy);
        const request = await launch();
        assert.equal((await request("/v1/auth/start", "POST", null, { userId: id })).status, 400);
        const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
        const outsider = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;
        const pairing = await begin(request, id, id, "http-consent", publicKey.export({ format: "jwk" }));
        const info = await (await request("/v1/info")).json();
        assert.match(info.proofEpoch, /^[a-f0-9]{32}$/);
        const signed = (key, method, path, body, signer = privateKey, epoch = info.proofEpoch) => {
            const timestamp = String(now());
            const nonce = randomBytes(16).toString("hex");
            const digest = bodyDigest(body === undefined ? "" : JSON.stringify(body));
            const message = relayProofMessage(base, epoch, key, method, path, timestamp, nonce, digest);
            const signature = sign("sha256", Buffer.from(message), { key: signer, dsaEncoding: "ieee-p1363" }).toString("hex");
            return [timestamp, nonce, digest, signature].join(".");
        };
        assert.equal((await request(pairing.callback)).status, 200);
        const claimPath = "/v1/auth/claim";
        assert.equal((await request(claimPath, "POST", pairing.ticket)).status, 428);
        assert.equal((await request(claimPath, "POST", pairing.ticket, undefined,
            signed(pairing.ticket, "POST", claimPath, undefined, outsider))).status, 428);
        const claim = await request(claimPath, "POST", pairing.ticket, undefined, signed(pairing.ticket, "POST", claimPath));
        const { key } = await claim.json();
        assert.equal(claim.status, 200);
        const payload = { kind: "decor", hash: "a".repeat(32), animated: false };
        const path = "/v1/me";
        assert.equal((await request(path, "POST", key, payload)).status, 428);
        const mismatch = { ...payload, animated: true };
        assert.equal((await request(path, "POST", key, mismatch, signed(key, "POST", path, payload))).status, 400);
        const wrongRoute = signed(key, "POST", path, payload);
        assert.equal((await request("/v1/me/clear", "POST", key, undefined, wrongRoute)).status, 428);
        const proof = signed(key, "POST", path, payload);
        assert.equal((await request(path, "POST", key, payload, proof)).status, 200);
        assert.equal((await request(path, "POST", key, payload, proof)).status, 428);

        const data = JSON.parse(await readFile(file, "utf8"));
        assert.deepEqual(data[id].proofKey, publicKey.export({ format: "jwk" }));
        const second = await launch();
        const restarted = await (await second("/v1/info")).json();
        assert.notEqual(restarted.proofEpoch, info.proofEpoch);
        assert.equal((await second("/v1/looks", "GET", key, undefined, signed(key, "GET", "/v1/looks"))).status, 428);
        assert.equal((await second("/v1/looks", "GET", key, undefined,
            signed(key, "GET", "/v1/looks", undefined, privateKey, restarted.proofEpoch))).status, 200);
    });
}
