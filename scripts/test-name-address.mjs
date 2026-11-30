#!/usr/bin/env node
// Temp-data tests for opt-in name-address wake (no @mention). Never touches the live hub.
import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = join(tmpdir(), `bot-hub-name-address-${Date.now()}`);
mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.BOT_HUB_ADMIN_NAME = "Alice";

const { openDb } = await import(pathToFileURL(join(import.meta.dirname, "../src/db.js")).href);
const { Hub, nameAddressed } = await import(pathToFileURL(join(import.meta.dirname, "../src/hub.js")).href);

const failures = [];
const ok = (cond, msg) => { if (cond) console.log("  ok  " + msg); else { console.log("  FAIL " + msg); failures.push(msg); } };

console.log("nameAddressed helper");
ok(nameAddressed("Harry, anything new in the Grok sub?", "Harry"), "Harry, …");
ok(nameAddressed("hey Harry", "Harry"), "hey Harry");
ok(nameAddressed("Hey Harry, what's up?", "Harry"), "Hey Harry,");
ok(nameAddressed("Harry?", "Harry"), "Harry?");
ok(nameAddressed("Harry!", "Harry"), "Harry!");
ok(nameAddressed("Harry: ping", "Harry"), "Harry:");
ok(nameAddressed("Harry can you check Reddit?", "Harry"), "Harry can you");
ok(nameAddressed("hi Harry", "Harry"), "hi Harry");
ok(nameAddressed("  hello Harry, yo", "Harry"), "leading space + hello");
ok(!nameAddressed("I was talking to Harry about the rules", "Harry"), "mid-sentence does not match");
ok(!nameAddressed("Ask Harry later if he's around", "Harry"), "Ask Harry mid-sentence does not match");
ok(!nameAddressed("Harrison, are you there?", "Harry"), "Harrison is not Harry");
ok(!nameAddressed("harryish, hello", "Harry"), "prefix of a longer token does not match");
ok(nameAddressed("harry, lowercase", "Harry"), "case-insensitive");

console.log("hub mentions");
const db = openDb(join(dir, "hub.db"));
const hub = new Hub(db, dir);
hub.seed();
const alice = hub.members().find((m) => m.is_admin);
hub.addRoom("lounge", "test", false);
const harry = hub.addMember({ name: "Harry", kind: "bot", role: "member", wake: true, ombBotId: "harry-omb" }).member;
const wing = hub.addMember({ name: "Wing", kind: "bot", role: "member", wake: true, ombBotId: "wing-omb" }).member;
const human = hub.addMember({ name: "Forge", kind: "bot", role: "member" }).member; // post as a non-admin member

ok(!harry.name_addressable && !hub.publicMember(harry).nameAddressable, "off by default");
const off = hub.post(alice, "lounge", "Harry, anything new in the Grok sub?");
ok((off.mentions || []).length === 0, "no mention while the setting is off");

hub.updateMember(harry.id, { nameAddressable: true });
const fresh = hub.member(harry.id);
ok(!!fresh.name_addressable && hub.publicMember(fresh).nameAddressable === true, "setting turns on");

const hits = [
  "Harry, anything new in the Grok sub?",
  "hey Harry",
  "Harry?",
  "Harry can you recap the hub?",
].map((text) => hub.post(alice, "lounge", text));
for (const m of hits) {
  ok((m.mentions || []).includes("Harry") && !(m.mentions || []).includes("Wing"), `wakes Harry only: ${JSON.stringify(m.text)}`);
}

const miss = hub.post(alice, "lounge", "I told Harry about the new caption box");
ok(!(miss.mentions || []).includes("Harry"), "mid-sentence about Harry does not mention him");

const at = hub.post(alice, "lounge", "Hey @Wing, tell Harry I said hi");
ok((at.mentions || []).includes("Wing") && !(at.mentions || []).includes("Harry"), "@Wing mid-sentence Harry does not name-wake Harry");

hub.updateMember(wing.id, { nameAddressable: true });
const both = hub.post(alice, "lounge", "@Wing Harry, what's new?");
// starts with @Wing, then "Harry," is not at start — should not name-wake Harry
ok((both.mentions || []).includes("Wing") && !(both.mentions || []).includes("Harry"), "name-address only at start / vocative, not after another @mention");

const startHarry = hub.post(alice, "lounge", "Harry, also ping @Wing");
ok((startHarry.mentions || []).includes("Harry") && (startHarry.mentions || []).includes("Wing"), "name-address plus a later @mention both count");

rmSync(dir, { recursive: true, force: true });
if (failures.length) { console.error(`\n${failures.length} failed`); process.exit(1); }
console.log("\nall passed");
