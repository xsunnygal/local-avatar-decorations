/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { readFile } from "node:fs/promises";
import { isIP } from "node:net";

export async function readRelayListener(env = process.env) {
    const portText = env.RELAY_PORT ?? "8787";
    const port = Number(portText);
    const host = env.RELAY_HOST ?? "127.0.0.1";
    if (!/^\d{1,5}$/.test(portText) || port < 1 || port > 65535) throw new Error("RELAY_PORT must be between 1 and 65535.");
    if (!isIP(host)) throw new Error("RELAY_HOST must be an IPv4 or IPv6 bind address.");
    const certPath = env.RELAY_TLS_CERT;
    const keyPath = env.RELAY_TLS_KEY;
    if (!!certPath !== !!keyPath) throw new Error("RELAY_TLS_CERT and RELAY_TLS_KEY must both be set to enable direct HTTPS.");
    const allowHttp = env.RELAY_ALLOW_HTTP === "1";
    const httpsProxy = env.RELAY_HTTPS_PROXY === "1";
    if (httpsProxy && certPath) throw new Error("RELAY_HTTPS_PROXY is for an HTTP upstream. Remove the local TLS files from your configuration.");
    if (!certPath && !allowHttp && !httpsProxy && !["127.0.0.1", "::1"].includes(host)) {
        throw new Error("RELAY_HOST without TLS must be loopback unless RELAY_ALLOW_HTTP=1 or RELAY_HTTPS_PROXY=1 is enabled.");
    }
    const loadTLS = certPath && keyPath ? async () => {
        const [cert, key] = await Promise.all([readFile(certPath), readFile(keyPath)]);
        return { cert, key };
    } : undefined;
    return { host, port, loadTLS, allowHttp, httpsProxy };
}
