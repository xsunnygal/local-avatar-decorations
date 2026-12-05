import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { connect } from "node:tls";

import { readRelayListener } from "../relay/listener.mjs";
import { createRelay } from "../relay/server.mjs";
import { wirePair } from "./relay-wire.mjs";

test("the relay binds a configurable port and refuses plaintext on a public interface", async () => {
    assert.deepEqual(await readRelayListener({}), { host: "127.0.0.1", port: 8787, loadTLS: undefined, allowHttp: false, httpsProxy: false });
    assert.equal((await readRelayListener({ RELAY_PORT: "42123" })).port, 42123);
    for (const host of ["0.0.0.0", "203.0.113.10", "::"]) {
        await assert.rejects(readRelayListener({ RELAY_HOST: host }), /must be loopback/);
    }
    const plain = await readRelayListener({ RELAY_HOST: "0.0.0.0", RELAY_PORT: "8123", RELAY_ALLOW_HTTP: "1" });
    assert.equal(plain.allowHttp, true);
    assert.equal(plain.loadTLS, undefined);
    assert.equal(plain.port, 8123);
    const proxy = await readRelayListener({ RELAY_HOST: "0.0.0.0", RELAY_PORT: "51820", RELAY_HTTPS_PROXY: "1" });
    assert.equal(proxy.httpsProxy, true);
    assert.equal(proxy.allowHttp, false);
    assert.equal(proxy.loadTLS, undefined);
    await assert.rejects(readRelayListener({
        RELAY_HTTPS_PROXY: "1", RELAY_TLS_CERT: "cert.pem", RELAY_TLS_KEY: "key.pem"
    }), /HTTP upstream/);
    await assert.rejects(readRelayListener({ RELAY_PORT: "0" }), /RELAY_PORT/);
    await assert.rejects(readRelayListener({ RELAY_PORT: "65536" }), /RELAY_PORT/);
    await assert.rejects(readRelayListener({ RELAY_TLS_CERT: "cert.pem" }), /RELAY_TLS_CERT and RELAY_TLS_KEY must both be set/);
});

test("direct HTTPS completes a real TLS handshake and serves relay GET requests", { timeout: 5000 }, async t => {
    try { execFileSync("openssl", ["version"], { stdio: "ignore" }); }
    catch (error) {
        if (error.code !== "ENOENT") throw error;
        return t.skip("openssl is required to generate temporary TLS test certificates");
    }
    const dir = await mkdtemp(join(tmpdir(), "relay-https-test-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const certPath = join(dir, "fullchain.pem");
    const keyPath = join(dir, "privkey.pem");
    execFileSync("openssl", ["req", "-x509", "-nodes", "-newkey", "rsa:2048", "-keyout", keyPath,
        "-out", certPath, "-subj", "/CN=relay.example.test", "-addext", "subjectAltName=DNS:relay.example.test,IP:203.0.113.10",
        "-days", "1"], { stdio: "ignore" });
    const settings = await readRelayListener({
        RELAY_HOST: "0.0.0.0", RELAY_PORT: "4443", RELAY_TLS_CERT: certPath, RELAY_TLS_KEY: keyPath
    });
    assert.equal(settings.host, "0.0.0.0");
    assert.equal(settings.port, 4443);
    const tls = await settings.loadTLS();
    const server = createRelay({}, { tls });
    const { client, socket } = wirePair();
    server.emit("connection", socket);
    const secure = connect({ socket: client, servername: "relay.example.test", ca: tls.cert });
    t.after(() => { secure.destroy(); client.destroy(); socket.destroy(); server.emit("close"); });
    let text = "";
    secure.setEncoding("utf8");
    secure.on("data", chunk => { text += chunk; });
    await once(secure, "secureConnect");
    assert.ok(secure.authorized);
    assert.match(secure.getProtocol(), /^TLSv1\.[23]$/);
    secure.write("GET /v1/info HTTP/1.1\r\nHost: relay.example.test:4443\r\nConnection: close\r\n\r\n");
    await once(secure, "end");
    assert.match(text, /^HTTP\/1\.1 200 OK/);
    assert.match(text, /"writes":"post"/);
});

test("pinned plain HTTP uses the original Host and does not follow redirects", async t => {
    const { createServer } = await import("node:http");
    const { fetchPinnedHttp } = await import("../src/userplugins/localAvatarDecorations/nativeHttp.ts");
    const seen = [];
    const server = createServer((req, res) => {
        seen.push(req.headers.host);
        if (req.url === "/redirect") return res.writeHead(302, { Location: "http://10.0.0.1/" }).end();
        res.end("relay");
    });
    const wire = (await import("./relay-wire.mjs")).relayWire(server);
    t.after(() => server.emit("close"));
    const open = (url, options, onResponse) => wire(url, options, onResponse);
    const headers = { Host: "relay.example.test:51820" };
    const result = await fetchPinnedHttp("http://93.184.216.34:51820/v1/info", "GET", headers, AbortSignal.timeout(1000), undefined, open);
    assert.equal(await result.text(), "relay");
    await assert.rejects(fetchPinnedHttp("http://93.184.216.34:51820/redirect", "GET", headers, AbortSignal.timeout(1000), undefined, open), /redirects/);
    assert.deepEqual(seen, [headers.Host, headers.Host]);
});
