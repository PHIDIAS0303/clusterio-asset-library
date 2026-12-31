import assert from "node:assert/strict";
import {hash} from "node:crypto";
import {readFile} from "node:fs/promises";
import test from "node:test";
import Ajv from "ajv";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {naturalPicture, treePicture} from "@solarcloud7/clusterio-asset-library/natural";
import {listen, openService} from "../../packages/service/src/index.js";
import {archive, base, emitDump, image, installation, sha} from "../fixtures/installation.mjs";
import {listen as listenOld} from "../contracts/released/service-0.9.0.js";

const filename = "__paint__/ore.png", pixels = image([1, 2, 3, 4, 5, 6], 3);
const sheet = {filename, size: 1, frame_count: 3, variation_count: 2};
const ore = {type: "resource", stages: {sheet}, stage_counts: [50, 10]};
const body = {filename, size: 1, frame_count: 3, line_length: 3};
const well = {type: "resource", category: "basic-fluid", infinite: true, stage_counts: [0],
  stages: {sheet: {...body, variation_count: 1}}, stateless_visualisation: [{animation: {frame_count: 32}}]};
const vent = {...well, stages: {layers: [body]}, stateless_visualisation: [{animation: {frame_count: 47}}, {animation: {frame_count: 64}}]};
const resource = {ore, well, vent, glowing: {...ore, stages_effect: {sheet}}, oil: {...ore, category: "basic-fluid"},
  clipped: {...vent, stages: {layers: [{...body, x: 1}]}},
  lost: {...ore, stages: {sheet: {...sheet, filename: "__paint__/missing.png"}}},
  damaged: {...ore, stages: {sheet: {...sheet, filename: "__paint__/bad.png"}}},
  beyond: {...ore, stages: {sheet: {...sheet, y: 2}}}};
const canopy = {filename, width: 1, height: 1, y: 1, frame_count: 3, shift: [0.5, -1], scale: 0.5};
const trunk = {filename, size: 1, x: 1};
const sapling = {type: "tree", colors: [[0, 180, 0], [240, 0, 0]],
  variations: [{trunk, leaves: canopy, shadow: {frame_count: 4}, normal: {filename, size: 1}}]};
const tree = {sapling, bare: {type: "tree", pictures: [trunk]},
  missing: {...sapling, variations: [{...sapling.variations[0], trunk: {...trunk, filename: "__paint__/absent.png"}}]},
  clipped: {...sapling, variations: [{...sapling.variations[0], leaves: {...canopy, x: 1}}]}};
const treeQuery = (stage, color = 1, gray = 0, name = "sapling") => ({type: "tree", name, state: {
  graphicsVariation: 1, treeStageIndex: stage, treeColorIndex: color, treeGrayStageIndex: gray,
}});
const query = (amount, graphicsVariation, name = "ore") => ({type: "resource", name, state: {amount, graphicsVariation}});
const region = ({layers: [{source, region}]}) => ({kind: "region", path: source.path, sha256: source.sha256, region});

async function setup(t, start = listen) {
  const f = await installation(t);
  let runs = 0;
  const service = await openService({directory: f.dir + "/store", run: (_, args, {cwd}) => {
    runs++;
    return emitDump(cwd, {resource, tree, item: {}, recipe: {}});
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
  return {service, url: http.url, select, snapshot: await select("1.0.0", pixels), work: () => {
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

test("well bodies match offline selection and share cached cells with ore even with unresolved effects", async t => {
  const {snapshot, work} = await setup(t);
  const queries = [query(1, 2, "well"), query(50, 2), query(200, 3, "vent"), query(500, 2, "vent")];
  for (let pass = 0; pass < 2; pass++) {
    const pictures = await snapshot.getNaturalPictures(queries);
    for (const [i, {name, state, layers: [{image, source, ...layer}], complete, gaps}] of pictures.entries()) {
      assert.deepEqual({type: "resource", name, state}, queries[i]);
      assert.deepEqual({layers: [layer], complete, gaps}, naturalPicture(resource[name], state));
      assert.equal(complete, name === "ore");
      assert.equal(source.sha256, sha(pixels));
      assert.deepEqual(await image.toPNG(), pixels);
    }
    const crops = await snapshot.batch(pictures.map(region));
    assert.deepEqual(await Promise.all(crops.map(async row => (await row.layers[0].image.toRGBA())[0])), [2, 2, 3, 2]);
    assert.deepEqual(work(), {runs: 1, decodes: 1, crops: 2});
  }
  const rows = await snapshot.getNaturalPictures([query(5, null, "well"), query(5, 3, "clipped")]);
  assert.ok(rows.every(r => !r.complete && !r.layers.length));
  assert.deepEqual(rows.map(r => r.gaps.find(g => g.part === "body").reason), ["missing-graphics-variation", "invalid-geometry"]);
  assert.deepEqual(rows.map(r => r.gaps.filter(g => g.reason === "unverified-effect-phase").length), [1, 2]);
});

test("the original natural route keeps mixed batches readable for clients that only accept stages.sheet", async t => {
  const {snapshot, url} = await setup(t);
  const queries = [query(1, 3, "vent"), query(50, 1), query(3, 1, "well")];
  const reply = await fetch(url + "/v1/revisions/" + snapshot.revision + "/natural", {
    method: "POST", headers: {authorization: "Bearer read", "content-type": "application/json"}, body: JSON.stringify(queries),
  });
  assert.equal(reply.status, 200);
  const {revision, rows} = await reply.json();
  assert.equal(revision, snapshot.revision);
  assert.deepEqual(rows.map(r => r.name), ["vent", "ore", "well"]);
  assert.equal(rows[1].complete, true);
  assert.equal(rows[1].layers[0].path, "stages.sheet");
  for (const row of [rows[0], rows[2]]) {
    assert.ok(!row.complete && !row.layers.length);
    assert.deepEqual(row.gaps, [{part: "body", field: "category", reason: "unsupported-fluid-stage"},
      {part: "effect", field: "stateless_visualisation", reason: "unsupported-effect"}]);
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
  const answer = await service.natural(snapshot.revision, [query(50, 1), query(1, 2, "vent"), ...queries]);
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
    answer => { answer.rows[0].layers[0].path = "stages.layers[1]"; },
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

test("tree states bind to pinned originals in order and share crops across different colors", async t => {
  const {snapshot, work, service} = await setup(t);
  const queries = [treeQuery(1), treeQuery(1, 2, 15), treeQuery(2), treeQuery(3), treeQuery(4),
    treeQuery(1, null), treeQuery(2, 1, null), {type: "tree", name: "bare", state: {graphicsVariation: 1}}];
  for (let pass = 0; pass < 2; pass++) {
    const pictures = await snapshot.getTreePictures(queries);
    const crops = [];
    for (const [i, {layers, name, type, state, ...selection}] of pictures.entries()) {
      assert.deepEqual({name, type, state}, queries[i]);
      const offline = treePicture(tree[name], state);
      assert.deepEqual({...selection, layers: layers.map(({source, image, ...layer}) => {
        assert.deepEqual(source, {path: filename, sha256: sha(pixels), width: 3, height: 2, size: pixels.length});
        assert.equal(image.width, 3);
        crops.push({kind: "region", path: source.path, sha256: source.sha256, region: layer.region});
        return layer;
      })}, offline);
    }
    assert.deepEqual(pictures.map(p => p.complete), [true, true, true, true, true, false, false, true]);
    assert.deepEqual(pictures[4].layers.map(l => l.part), ["trunk"]);
    assert.equal(pictures[5].layers[1].tint, null);
    assert.equal(pictures[6].layers[1].tint, null);
    assert.notDeepEqual(pictures[0].layers[1].tint, pictures[1].layers[1].tint);
    if (pass === 0) assert.deepEqual(work(), {runs: 1, decodes: 0, crops: 0});
    const cells = await snapshot.batch(crops);
    assert.deepEqual(await Promise.all(cells.map(async cell => (await cell.layers[0].image.toRGBA())[0])),
      [2, 4, 2, 4, 2, 5, 2, 6, 2, 2, 4, 2, 5, 2]);
    assert.deepEqual(work(), {runs: 1, decodes: 1, crops: 4});
  }
  const schema = JSON.parse(await readFile(new URL("../../contracts/asset-service.v1.json", import.meta.url)));
  const valid = new Ajv({strictRequired: false}).addSchema(schema, "api").getSchema("api#/definitions/trees");
  const answer = await service.trees(snapshot.revision, queries);
  assert.ok(valid(answer), JSON.stringify(valid.errors));
  for (const change of [
    rows => { rows[0].layers[1].tint = null; },
    rows => { rows[0].layers.pop(); },
    rows => { rows[0].layers.reverse(); },
    rows => { rows[0].state.treeColorIndex = null; },
    rows => { rows[0].state.treeGrayStageIndex = 16; },
    rows => { rows[4].excluded = []; },
    rows => { rows[7].state.treeStageIndex = 2; },
  ]) {
    const broken = structuredClone(answer);
    change(broken.rows);
    assert.equal(valid(broken), false);
  }
});

test("a missing tree, invalid cell or absent original cannot make the other part disappear or report readiness", async t => {
  const {snapshot, service} = await setup(t);
  const queries = ["missing", "clipped", "none", "toString"].map(name => treeQuery(3, 1, 0, name));
  const rows = await snapshot.getTreePictures([...queries, {type: "tree", name: "sapling"}]);
  assert.deepEqual(rows.map(r => r.layers.map(l => l.part)), [["leaves"], ["trunk"], [], [], []]);
  assert.ok(rows.every(r => !r.complete));
  assert.deepEqual(rows.map(r => r.gaps[0].reason), ["missing-file", "invalid-geometry", "missing-prototype",
    "missing-prototype", "missing-graphics-variation"]);
  for (const q of [{...treeQuery(1), x: 1}, {...treeQuery(1), state: {position: 1}}, query(5, 1)]) {
    await assert.rejects(service.trees(snapshot.revision, [q]), {status: 400});
  }
  await assert.rejects(service.natural(snapshot.revision, [treeQuery(1)]), {status: 400});
  await assert.rejects(snapshot.getTreePictures([treeQuery(1, 1, Infinity)]), {code: "INVALID_ARGUMENT"});
  assert.deepEqual(await snapshot.getTreePictures([]), []);
});

test("tree batches do not confuse observations or accept a false complete answer", async t => {
  const {snapshot} = await setup(t), real = fetch;
  const queries = [treeQuery(1), treeQuery(1, 1, 14), treeQuery(1, null), treeQuery(1, 1, null),
    treeQuery(4), treeQuery(3, 1, 0, "bare")];
  const many = Array.from({length: 257}, (_, i) => treeQuery(1 + i % 4, 1, i % 16));
  assert.deepEqual((await snapshot.getTreePictures(many)).map(r => r.state), many.map(q => q.state));
  for (const change of [
    answer => { answer.rows.reverse(); },
    answer => { answer.rows[0].layers.pop(); },
    answer => { answer.rows[0].layers.reverse(); },
    answer => { answer.rows[0].layers[1].path = "variations[0].normal"; },
    answer => { answer.rows[0].layers[1].tint = null; },
    answer => { answer.rows[0].layers[0].region.top = 2; },
    answer => { answer.rows[0].layers[0].source.path = "other"; },
    answer => { answer.rows[0].excluded = null; },
    answer => { answer.rows[0].excluded.push({path: "variations[0].leaves", reason: "leafless"}); },
    answer => { answer.rows[0].excluded.push({path: "unknown", reason: "paint"}); },
    answer => { answer.rows[0].layers = [{...answer.rows[0].layers[0], part: "trunk,leaves", path: "variations[0].trunk,leaves"}]; },
    answer => { answer.rows[2].gaps[0].field = {}; },
    answer => { answer.rows[2].layers[1].tint = [1, 1, 1, 1]; },
    answer => { Object.assign(answer.rows[3], {complete: true, gaps: [], layers: answer.rows[0].layers}); },
    answer => { answer.rows[4].excluded = []; },
    answer => { Object.assign(answer.rows[5], {complete: true, gaps: []}); },
  ]) {
    const {mock} = t.mock.method(globalThis, "fetch", async (...args) => {
      const answer = await (await real(...args)).json();
      change(answer);
      return Response.json(answer);
    });
    await assert.rejects(snapshot.getTreePictures(queries), {code: "INVALID_RESPONSE"});
    mock.restore();
  }
});

test("tree support is optional on older services and never substitutes the current original for a pinned tree", async t => {
  const old = await setup(t, listenOld);
  await assert.rejects(old.snapshot.getTreePictures([treeQuery(1)]), {code: "INCOMPATIBLE_SERVICE"});
  assert.deepEqual(await (await old.snapshot.getOriginal(filename)).toPNG(), pixels);
  const {snapshot, select} = await setup(t);
  const [before] = await snapshot.getTreePictures([treeQuery(2)]);
  const next = await select("1.0.1", image([10, 20, 30, 40, 50, 60], 3));
  const [after] = await next.getTreePictures([treeQuery(2)]);
  assert.notEqual(before.layers[0].source.sha256, after.layers[0].source.sha256);
  assert.match((await next.batch([region(before)]))[0].gaps[0].reason, /identity mismatch/);
  assert.deepEqual(await before.layers[0].image.toPNG(), pixels);
});
