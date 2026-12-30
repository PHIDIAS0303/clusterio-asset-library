import assert from "node:assert/strict";
import {cp, rename, symlink, writeFile} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {base, game, image} from "../../../test/fixtures/installation.mjs";
import {fixture, saved, within} from "../../../test/fixtures/client-checks.mjs";
import {listen, openService} from "../src/index.js";
import {sources} from "../src/acquisition/sources.js";
import {openStore} from "../src/storage/store.js";

const spec = {game, mods: [base]}, selection = "clusterio.default";
const icon = {kind: "icon", type: "item", name: "iron"};

test("a restart serves exported artwork over HTTP before the full check finishes", async t => {
  const f = await saved(t), gate = f.stall();
  const {api, server, client, status} = await within((async () => {
    const api = await openService(f.options);
    const server = await listen(api, {adminToken: "admin", readToken: "read"});
    const client = AssetLibrary.connectService({url: server.url, token: "admin"});
    t.after(async () => { await client.close(); await server.close(); await api.close(); });
    return {api, server, client, status: await client.dashboard()};
  })());
  await gate.at(0);
  assert.equal(status.clients[0].startup, "active");
  assert.equal(status.clients[0].verification, "checking");
  assert.deepEqual(status.missingClients, []);
  assert.equal(status.prepared[0].revision, f.revision);
  assert.equal(server.stats.downloads, 0);
  const current = await within(api.select(selection, spec, {packId: 1}));
  assert.equal(current.revision, f.revision);
  assert.equal(current.phase, "ready");
  assert.equal(current.missing, undefined);
  const snapshot = await within(client.forPack(selection).snapshot());
  const picture = await within(snapshot.getIcon(icon));
  assert.deepEqual(await within(picture.toPNG()), image([33]));
  assert.equal(api.stats().definitions.runs, 0);
  assert.equal(api.dashboard().clients[0].verification, "checking");
  await gate.release(0);
  await t.waitFor(() => assert.equal(api.dashboard().clients[0].verification, "verified"));
});

test("same-size damage blocks a pending mount immediately, including previously cached reads", async t => {
  const f = await saved(t), gate = f.stall(), api = await within(openService(f.options));
  t.after(() => api.close());
  await gate.at(0);
  const [row] = api.dashboard().clients, [file] = (await api.listArtwork(row.manifest)).files;
  assert.deepEqual((await within(api.batch(f.revision, [icon])))[0].gaps, []);
  const read = () => api.sourceOriginal(row.manifest, file.path, file.sha256, file.size);
  const bytes = await within(read());
  bytes[bytes.length - 1] ^= 1;
  await writeFile(join(f.dirs[0], file.path), bytes);
  await assert.rejects(within(read()), /unavailable/);
  assert.equal(api.dashboard().clients[0].verification, "changed");
  assert.equal((await within(api.batch(f.revision, [icon])))[0].gaps.length, 1);
  await assert.rejects(within(read()), /unavailable/);
  await gate.release(0);
  await t.waitFor(() => assert.equal(api.dashboard().clients[0].startup, undefined));
  assert.equal(api.dashboard().clients[0].verification, "changed");
  await api.close();
});

for (const damage of ["redirected", "truncated"]) test("a queued version blocks a " + damage + " original", async t => {
  const f = await saved(t, ["2.1.24", game]), gate = f.stall(), api = await within(openService(f.options));
  t.after(() => api.close());
  await gate.at(0);
  const row = api.dashboard().clients.find(c => c.version === game);
  assert.equal(row.startup, "queued");
  const [file] = (await api.listArtwork(row.manifest)).files;
  const read = () => api.sourceOriginal(row.manifest, file.path, file.sha256, file.size);
  assert.deepEqual(await within(read()), image([33]));
  if (damage === "redirected") {
    const dir = join(f.dirs[1], "data", "base");
    await rename(dir, dir + "-copy");
    await symlink(dir + "-copy", dir, "junction");
  } else await writeFile(join(f.dirs[1], file.path), "short");
  await assert.rejects(within(read()), /unavailable/);
  assert.equal(api.dashboard().clients.find(c => c.version === game).verification, "changed");
  assert.deepEqual(gate.order, [0]);
});

test("an already verified alternative cannot replace a saved build while it is being checked", async t => {
  const f = await saved(t);
  const other = join(f.options.clientRoot, "another");
  await cp(f.dirs[0], other, {recursive: true});
  await writeFile(join(other, "data/base/unused.png"), image([77]));
  const gate = f.stall(), api = await within(openService(f.options));
  t.after(() => api.close());
  await gate.at(0);
  assert.ok(api.dashboard().clients.some(row => row.verification === "verified"));
  assert.equal(api.pointer(selection).outdated, undefined);
  assert.equal((await within(api.select(selection, spec, {packId: 1}))).revision, f.revision);
});

test("lookup, recovery and installation join the same folder's full check", async t => {
  const f = await saved(t), gate = f.stall();
  const {registry, stats} = sources(await openStore(f.options.directory), f.options);
  await registry.discover();
  registry.start();
  t.after(() => registry.close());
  await gate.at(0);
  const [{manifest}] = registry.list();
  const results = Promise.all([registry.look(game), registry.recover(manifest), registry.install("folder-0")]);
  await gate.release(0);
  const [, recovered, installed] = await within(results);
  assert.equal(recovered.manifest, manifest);
  assert.equal(installed.verification, "verified");
  assert.deepEqual(gate.order, [0]);
  assert.equal(stats.installations, 1);
});

test("an export jumps the queue, joins one check, and runs before unrelated versions finish", async t => {
  const f = await fixture(t, ["2.1.23", "2.1.24", game]), gate = f.stall();
  const api = await within(openService(f.options));
  t.after(() => api.close());
  await gate.at(0);
  assert.deepEqual(api.dashboard().clients.map(c => [c.version, c.startup]),
    [["2.1.23", "active"], ["2.1.24", "queued"], [game, "queued"]]);
  const jobs = ["one", "two"].map(name => api.select(name, spec));
  await t.waitFor(() => assert.ok(api.pointer("two").generation));
  assert.deepEqual(gate.order, [0]);
  await gate.release(0);
  await gate.at(2);
  assert.equal(api.stats().definitions.runs, 0);
  await gate.release(2);
  await gate.at(1);
  const results = await within(Promise.all(jobs));
  assert.ok(results[0].revision);
  assert.equal(results[0].revision, results[1].revision);
  assert.deepEqual(gate.order, [0, 2, 1]);
  assert.equal(api.stats().definitions.runs, 1);
  await gate.release(1);
});

test("close cancels the active stream and settles queued waiters without starting their scans", async t => {
  const f = await fixture(t, ["2.1.24", game]), gate = f.stall();
  const api = await within(openService(f.options)), stream = await gate.at(0);
  const pending = api.select(selection, spec);
  await t.waitFor(() => assert.ok(api.pointer(selection).generation));
  await within(api.close());
  assert.ok(stream.destroyed);
  assert.deepEqual(gate.order, [0]);
  assert.equal((await pending).revision, undefined);
});
