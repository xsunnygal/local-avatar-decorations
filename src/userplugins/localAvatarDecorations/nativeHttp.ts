/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Buffer } from "node:buffer";
import { request } from "node:http";
import type { IncomingMessage, RequestOptions } from "node:http";
import { Readable } from "node:stream";

export async function fetchPinnedHttp(url: string, method: "GET" | "POST", headers: Record<string, string>,
    signal: AbortSignal, body?: ArrayBuffer, open = request) {
    // Node fetch strips Host. Use the checked IP for the socket and retain the approved name in HTTP.
    const options: RequestOptions = { method, signal, headers: body ? { ...headers, "Content-Length": body.byteLength } : headers };
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
        const req = open(url, options, resolve);
        req.once("error", reject);
        req.end(body ? Buffer.from(body) : undefined);
    });
    const status = response.statusCode ?? 500;
    if (status >= 300 && status < 400) {
        response.destroy();
        throw new Error("Relay redirects are not allowed.");
    }
    const headerEntries = Object.entries(response.headers).flatMap<[string, string]>(([name, value]) => value === undefined ? []
        : Array.isArray(value) ? value.map<[string, string]>(item => [name, item]) : [[name, value]]);
    if (status === 204 || status === 205) {
        response.resume();
        return new Response(null, { status, headers: headerEntries });
    }
    return new Response(Readable.toWeb(response) as ReadableStream<Uint8Array<ArrayBuffer>>, { status, headers: headerEntries });
}
