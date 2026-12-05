import http from "node:http";
import { Duplex, Readable } from "node:stream";

// Use Node's real HTTP parser on paired streams so these tests also run without permission to bind a port.
class Wire extends Duplex {
    _read() {}
    _write(chunk, _encoding, done) {
        if (!this.other.destroyed) this.other.push(Buffer.from(chunk));
        done();
    }
    _final(done) {
        if (!this.other.destroyed) this.other.push(null);
        done();
    }
    setTimeout() { return this; }
    setNoDelay() { return this; }
    setKeepAlive() { return this; }
    destroySoon() { this.end(); }
    remoteAddress = "127.0.0.1";
}

export function wirePair() {
    const client = new Wire();
    const socket = new Wire();
    client.other = socket;
    socket.other = client;
    return { client, socket };
}

export function relayWire(server) {
    return function open(url, options, onResponse) {
        const { client, socket } = wirePair();
        server.emit("connection", socket);
        const req = http.request(url, { ...options, createConnection: () => client }, res => {
            res.on("end", () => { socket.destroy(); client.destroy(); });
            onResponse(res);
        });
        return req;
    };
}

export function relayFetch(server) {
    const open = relayWire(server);
    return async (url, options = {}) => {
        if (options.signal?.aborted) throw options.signal.reason;
        const body = options.body instanceof Blob ? Buffer.from(await options.body.arrayBuffer())
            : options.body instanceof ArrayBuffer ? Buffer.from(options.body) : options.body;
        const headers = new Headers(options.headers);
        if (body != null) headers.set("Content-Length", Buffer.byteLength(body));
        return new Promise((resolve, reject) => {
            const req = open(url, { method: options.method, headers: Object.fromEntries(headers) }, res => {
                const noBody = res.statusCode === 204 || res.statusCode === 304;
                if (noBody) res.resume();
                resolve(new Response(noBody ? null : Readable.toWeb(res), { status: res.statusCode, headers: res.headers }));
            });
            req.once("error", reject);
            req.end(body);
        });
    };
}
