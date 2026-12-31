import assert from "node:assert/strict";
import {hash} from "node:crypto";
import {readFile} from "node:fs/promises";
import test from "node:test";
import Ajv from "ajv";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {naturalPicture} from "@solarcloud7/clusterio-asset-library/natural";
import {listen, openService} from "../../packages/service/src/index.js";
import {archive, base, emitDump, image, installation, sha} from "../fixtures/installation.mjs";
import {listen as listenOld} from "../contracts/released/service-0.9.0.js";

const filename = "__paint__/ore.png", pixels = image([1, 2, 3, 4, 5, 6], 3);
const sheet = {filename, size: 1, frame_count: 3, variation_count: 2};
const ore = {type: "resource", stages: {sheet}, stage_counts: [50, 10]};
const resource = {ore, glowing: {...ore, stages_effect: {sheet}}, oil: {...ore, category: "basic-fluid"},
  lost: {...ore, stages: {sheet: {...sheet, filename: "__paint__/missing.png"}}},
  damaged: {...ore, stages: {sheet: {...sheet, filename: "__paint__/bad.png"}}},
  beyond: {...ore, stages: {sheet: {...sheet, y: 2}}}};
const query = (amount, graphicsVariation, name = "ore") => ({type: "resource", name, state: {amount, graphicsVariation}});
const region = ({layers: [{source, region}]}) => ({kind: "region", path: source.path, sha256: source.sha256, region});

async function setup(t, start = listen) {
  const f = await installation(t);
  let runs = 0;
  const service = await openService({directory: f.dir + "/store", run: (_, args, {cwd}) => {
    runs++;
    return emitDump(cwd, {resource, item: {}, recipe: {}});
  }});
  const http = await start(service, {readToken: "read"});
  const client = AssetLibrary.connectService({url: http.url, token: "read"});
  t.after(async () => { await client.close(); await http.close(); await service.close(); });
  await service.importInstallation({directory: f.client, game: f.game, executable: f.executable});
  async function select(version, data) {
    const mod = {name: "paint", version};
    const bytes = await archive(11, {"ore.png": data, "bad.png": Buffer.from("invalid")}, mod, "paint_" + version);
    const pin = {...mod, sha1: hash("sha1", bytes)};
    await service.importMod(pin, [bytes]);
    await service.select("default", {game: f.game, mods: [base, pin]});
    return client.principal().snapshot();
  }
  return {service, select, snapshot: await select("1.0.0", pixels), work: () => {
    const {decodes, crops} = service.stats().processing;
    return {runs, decodes, crops};
  }};
}

test("the service binds the offline cells to one original and reuses it across requests", async t => {
  const {snapshot, work} = await setup(t);
  const queries = [query(50, 3), query(49, 2), query(1, 2)];
  const pictures = await snapshot.getNaturalPictures(queries);
  for (const [i, {layers: [{source, image, ...layer}], complete, gaps, state}] of pictures.entries()) {
    assert.deepEqual(state, queries[i].state);
    assert.deepEqual({complete, gaps, layers: [layer]}, naturalPicture(ore, state));
    assert.deepEqual(source, {path: filename, sha256: sha(pixels), width: 3, height: 2, size: pixels.length});
    assert.deepEqual(await image.toPNG(), pixels);
  }
  assert.deepEqual(work(), {runs: 1, decodes: 0, crops: 0});
  for (let pass = 0; pass < 2; pass++) {
    const crops = await snapshot.batch(pictures.map(region));
    const reds = await Promise.all(crops.map(async row => (await row.layers[0].image.toRGBA())[0]));
    assert.deepEqual(reds, [3, 5, 5]);
    assert.deepEqual(work(), {runs: 1, decodes: 1, crops: 2});
  }
});

test("a partial effect, an unknown observation or an unusable sheet cannot be complete", async t => {
  const {snapshot, service} = await setup(t);
  const queries = [query(50, 1, "glowing"), query(50), query(50, null), query(0, 1), query(50, 4),
    ...["oil", "lost", "damaged", "beyond", "absent", "toString"].map(name => query(50, 1, name))];
  const rows = await snapshot.getNaturalPictures(queries);
  assert.ok(rows.every(row => !row.complete && row.gaps.length));
  assert.deepEqual(rows.map(row => row.gaps[0].reason), ["unsupported-effect", "missing-graphics-variation",
    "missing-graphics-variation", "invalid-amount", "invalid-graphics-variation", "unsupported-fluid-stage",
    "missing-file", "missing-file", "invalid-geometry", "missing-prototype", "missing-prototype"]);
  assert.equal(rows[0].layers.length, 1);
  assert.ok(rows.slice(1).every(row => row.layers.length === 0));
  const schema = JSON.parse(await readFile(new URL("../../contracts/asset-service.v1.json", import.meta.url)));
  const valid = new Ajv({strictRequired: false}).addSchema(schema, "api").getSchema("api#/definitions/natural");
  const answer = await service.natural(snapshot.revision, [query(50, 1), ...queries]);
  assert.ok(valid(answer), JSON.stringify(valid.errors));
  answer.rows[1].complete = true;
  assert.equal(valid(answer), false);
});

test("a new revision cannot substitute its original for the selected one", async t => {
  const {snapshot, select} = await setup(t);
  const [before] = await snapshot.getNaturalPictures([query(5, 2)]);
  const next = await select("1.0.1", image([10, 20, 30, 40, 50, 60], 3));
  assert.notEqual(next.revision, snapshot.revision);
  const [after] = await next.getNaturalPictures([query(5, 2)]);
  const [stale, fresh] = await next.batch([region(before), region(after)]);
  assert.match(stale.gaps[0].reason, /identity mismatch/);
  assert.equal((await fresh.layers[0].image.toRGBA())[0], 50);
  const [pinned] = await snapshot.getNaturalPictures([query(5, 2)]);
  assert.deepEqual(region(pinned), region(before));
  assert.equal((await (await snapshot.batch([region(pinned)]))[0].layers[0].image.toRGBA())[0], 5);
});

test("requests split at 256 and preserve the states of repeated names", async t => {
  const {snapshot, service} = await setup(t);
  const queries = Array.from({length: 257}, (_, i) => query(10 + i, i % 3 + 1));
  const calls = t.mock.method(globalThis, "fetch");
  const rows = await snapshot.getNaturalPictures(queries);
  assert.equal(calls.mock.callCount(), 2);
  assert.deepEqual(rows.map(row => row.state), queries.map(q => q.state));
  assert.deepEqual(await snapshot.getNaturalPictures([]), []);
  await assert.rejects(snapshot.getNaturalPictures({}), {code: "INVALID_ARGUMENT"});
  await assert.rejects(snapshot.getNaturalPictures([query(NaN, 2)]), {code: "INVALID_ARGUMENT"});
  await assert.rejects(snapshot.getNaturalPictures([query(50, Infinity)]), {code: "INVALID_ARGUMENT"});
  for (const list of [[], queries, [{...query(2, 1), x: 42}], [query(1, "2")], [{...query(2, 1), state: {x: 1}}]]) {
    await assert.rejects(service.natural(snapshot.revision, list), {status: 400});
  }
});

test("the client refuses mixed states, incorrect revisions and false completeness", async t => {
  const {snapshot} = await setup(t), real = fetch;
  for (const change of [
    answer => { answer.rows.reverse(); },
    answer => { answer.revision = "a".repeat(64); },
    answer => { answer.rows[0].layers = []; },
    answer => { answer.rows[1].complete = true; },
    answer => { answer.rows[0].layers[0].region.top = 2; },
    answer => { answer.rows[0].layers[0].source.path = "__paint__/other.png"; },
    answer => { delete answer.rows[0].layers[0].randomizeVisualPosition; },
    answer => { answer.rows[1].layers = answer.rows[0].layers; },
  ]) {
    const {mock} = t.mock.method(globalThis, "fetch", async (...args) => {
      const answer = await (await real(...args)).json();
      change(answer);
      return Response.json(answer);
    });
    await assert.rejects(snapshot.getNaturalPictures([query(50, 2), query(50)]), {code: "INVALID_RESPONSE"});
    mock.restore();
  }
});

test("an older service lacks natural pictures but still serves originals", async t => {
  const {snapshot} = await setup(t, listenOld);
  await assert.rejects(snapshot.getNaturalPictures([query(50, 2)]), {code: "INCOMPATIBLE_SERVICE"});
  assert.deepEqual(await (await snapshot.getOriginal(filename)).toPNG(), pixels);
});
