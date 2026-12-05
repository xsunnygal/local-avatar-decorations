/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { randomBytes } from "node:crypto";
import { chmod, readFile, rename, rm, writeFile } from "node:fs/promises";

import { RELAY_MEMBER_LIMIT, relayUserId } from "../src/userplugins/localAvatarDecorations/relayProtocol.ts";
import { digestKey } from "./server.mjs";

const [verb, id] = process.argv.slice(2);
if (!["issue", "revoke"].includes(verb) || !relayUserId.test(id ?? "")) {
    console.error("Usage: node relay/member.mjs issue|revoke DISCORD_USER_ID");
    process.exit(1);
}
const file = process.env.RELAY_MEMBERS || "./members.json";
const temp = file + "." + randomBytes(8).toString("hex") + ".tmp";
try {
    const data = await readFile(file, "utf8").catch(error => {
        if (error.code === "ENOENT") return "{}";
        throw error;
    });
    const members = JSON.parse(data);
    let key;
    if (verb === "issue") {
        if (!Object.hasOwn(members, id) && Object.keys(members).length >= RELAY_MEMBER_LIMIT) throw new Error("Member limit reached.");
        key = id + "." + randomBytes(32).toString("hex");
        members[id] = digestKey(key);
    } else {
        delete members[id];
    }
    await writeFile(temp, JSON.stringify(members, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    await chmod(temp, 0o600);
    await rename(temp, file);
    if (key) console.log(key);
    console.error("Restart the relay to apply membership changes.");
} catch {
    await rm(temp, { force: true }).catch(() => {});
    console.error("Membership was not updated. Check the member file and group size.");
    process.exitCode = 1;
}
