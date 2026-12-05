/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Limit animation decode work as well as file size. The local wardrobe parser validates the outer file.
export function checkRelayAnimation(bytes: Uint8Array) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const invalid = () => { throw new Error("Invalid or oversized animation."); };
    let frames = 0;
    let pixels = 0;
    function frame(width: number, height: number, canvasWidth: number, canvasHeight: number) {
        if (!width || !height || width > 1024 || height > 1024 || width > canvasWidth || height > canvasHeight ||
            ++frames > 300 || (pixels += canvasWidth * canvasHeight) > 128_000_000) invalid();
    }

    if (bytes[0] === 71) {
        const width = view.getUint16(6, true);
        const height = view.getUint16(8, true);
        let offset = 13 + (bytes[10] & 128 ? 3 * (2 << (bytes[10] & 7)) : 0);
        function blocks() {
            while (offset < bytes.length) {
                const size = bytes[offset++];
                if (!size) return;
                offset += size;
            }
            invalid();
        }
        while (offset < bytes.length) {
            const tag = bytes[offset++];
            if (tag === 0x3b) {
                if (!frames || offset !== bytes.length) invalid();
                return;
            }
            if (tag === 0x21) {
                offset++;
                blocks();
            } else if (tag === 0x2c && offset + 9 <= bytes.length) {
                const x = view.getUint16(offset, true);
                const y = view.getUint16(offset + 2, true);
                const w = view.getUint16(offset + 4, true);
                const h = view.getUint16(offset + 6, true);
                frame(w, h, width, height);
                if (x + w > width || y + h > height) invalid();
                const flags = bytes[offset + 8];
                offset += 10 + (flags & 128 ? 3 * (2 << (flags & 7)) : 0);
                blocks();
            } else {
                invalid();
            }
        }
        invalid();
    } else {
        const width = view.getUint32(16);
        const height = view.getUint32(20);
        let expected = 0;
        for (let offset = 8; offset + 12 <= bytes.length;) {
            const length = view.getUint32(offset);
            const type = view.getUint32(offset + 4);
            const start = offset + 8;
            if (start + length + 4 > bytes.length) invalid();
            if (type === 0x6163544c) {
                if (length !== 8 || expected) invalid();
                expected = view.getUint32(start);
                if (!expected || expected > 300) invalid();
            } else if (type === 0x6663544c) {
                if (length !== 26 || !expected) invalid();
                const w = view.getUint32(start + 4);
                const h = view.getUint32(start + 8);
                frame(w, h, width, height);
                if (view.getUint32(start + 12) + w > width || view.getUint32(start + 16) + h > height) invalid();
            }
            offset = start + length + 4;
        }
        if (frames !== expected) invalid();
    }
}
