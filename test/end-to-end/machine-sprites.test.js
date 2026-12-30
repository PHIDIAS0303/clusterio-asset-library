import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {machinePicture} from "@solarcloud7/clusterio-asset-library/machines";
import {listen, openService} from "../../packages/service/src/index.js";
import {connectService as released} from "../contracts/released/client-0.9.0.js";
import {emitDump, image} from "../fixtures/installation.mjs";
import {prototypes, scenario, settings, shadow, strip} from "../fixtures/lifecycle.mjs";

const body = {filename: strip, width: 1, height: 1};
const lower = {...body, filename: shadow, shift: [1, -1], scale: 0.5};
const missing = "__base__/gone.png";
const reactor = {type: "reactor", picture: body, lower_layer_picture: lower};
const underside = {...body, filename: "__base__/under.png", direction_count: 4, line_length: 4};
const collector = {type: "asteroid-collector", graphics_set: {
  animation: body, below_ground_pictures: underside, below_arm_pictures: {...lower, direction_count: 1},
}};
const assembler = animation => ({type: "assembling-machine", graphics_set: {animation}});
const cycle = {...body, frame_count: 2, line_length: 2};
const sprite = (type, name, state) => ({kind: "sprite", type, name, state});
const reds = row => Promise.all(row.layers.map(async layer => (await layer.image.toRGBA())[0]));

async function setup(t, machines, connect = AssetLibrary.connectService) {
  const f = await scenario(t);
  await writeFile(join(f.roots.base, "under.png"), image([4, 5, 6, 7]));
  const service = await openService({...f.options, run: (_, args, {cwd}) => emitDump(cwd, {...prototypes(), ...machines})});
  const http = await listen(service, {readToken: "read"}), client = connect({url: http.url, token: "read"});
  t.after(async () => { await client.close(); await http.close(); await service.close(); });
  await service.importInstallation(f.registration);
  await service.importMod(f.paint, [f.bytes]);
  await service.select("default", f.spec);
  return {service, spec: f.spec, snapshot: await client.principal().snapshot()};
}

test("a released client gets the reactor and collector in machine drawing order through getLayers", async t => {
  const {snapshot} = await setup(t, {reactor: {whole: reactor}, "asteroid-collector": {whole: collector}}, released);
  for (const [prototype, pixels] of [[reactor, [10, 80]], [collector, [5, 10, 80]]]) {
    const result = await snapshot.getLayers({type: prototype.type, name: "whole", state: {direction: "east"}});
    assert.deepEqual(result.gaps, []);
    assert.deepEqual(await reds(result), pixels);
    const expected = machinePicture(prototype, {direction: 4});
    const transform = ({role, region, shift, scale, blend, tint, renderLayer}) =>
      ({role, region, shift, scale, blend, tint, renderLayer});
    assert.deepEqual(result.layers.map(layer => [layer.order, layer.source.path, transform(layer)]),
      expected.layers.map((layer, i) => [i, layer.filename, transform(layer)]));
  }
});

test("folded sprites include diagonals, and a missing diagonal alone blocks family readiness", async t => {
  const type = "ammo-turret", name = "test";
  const headings = ["north", "north_east", "east", "south_east", "south", "south_west", "west", "north_west"];
  const folded_animation = Object.fromEntries(headings.map(side => [side, side === "south_west" ? {...body, filename: missing} : lower]));
  const turret = {graphics_set: {base_visualisation: {animation: body}}, folded_animation};
  const {snapshot, service} = await setup(t, {[type]: {[name]: turret}});
  const [ne, sw] = await snapshot.batch([sprite(type, name, {direction: "northeast"}), sprite(type, name, {direction: 10})]);
  assert.deepEqual(ne.gaps, []);
  assert.deepEqual(await reds(ne), [80, 10]);
  assert.deepEqual(sw.gaps.map(g => g.path), [missing]);
  const [pose, ghost] = await snapshot.getMachines([{type, name, options: {direction: 2}}, {type, name, options: {ghost: true}}]);
  assert.deepEqual(pose.layers.map(l => l.path), ["graphics_set.base_visualisation.animation", "folded_animation.north_east"]);
  assert.deepEqual(ghost.gaps, [{path: "ghost", reason: "unsupported-ghost"}]);
  assert.deepEqual(ghost.layers, []);
  await service.declare("renderer", {required: [sprite(type, name)]});
  const status = await service.status("default");
  assert.equal(status.ready, false);
  assert.deepEqual(status.gaps.flatMap(g => g.missing.map(m => m.path)), [missing]);
});

test("sprite steps use each layer's own cycle, sequence and playback direction", async t => {
  const machine = assembler({layers: [
    {...cycle, run_mode: "backward"}, {...cycle, frame_sequence: [2, 2, 1], repeat_count: 2}, lower,
  ]});
  const {snapshot} = await setup(t, {"assembling-machine": {machine}});
  const queries = Array.from({length: 7}, (_, frame) => sprite(machine.type, "machine", {frame}));
  const rows = await snapshot.batch(queries);
  for (const [frame, row] of rows.entries()) {
    assert.deepEqual(row.gaps, []);
    assert.deepEqual(row.layers.map(layer => layer.region), machinePicture(machine, {frame}).layers.map(layer => layer.region));
    assert.deepEqual(await reds(row), [frame % 2 ? 80 : 120, frame % 3 === 2 ? 80 : 120, 10]);
  }
});

test("missing structural files leave the rest drawable and required sprites incomplete on every check", async t => {
  const {service, snapshot} = await setup(t, {
    // A dump can identify the type by its group alone.
    reactor: {broken: {picture: body, lower_layer_picture: {...lower, filename: missing}}},
    "asteroid-collector": {broken: {...collector, graphics_set: {...collector.graphics_set,
      below_ground_pictures: {...underside, filename: missing}}}},
  });
  const required = [sprite("reactor", "broken"), sprite("asteroid-collector", "broken", {direction: 4})];
  const [picture] = await snapshot.getMachines([{type: "reactor", name: "broken"}]);
  assert.deepEqual(picture.gaps, [{path: "lower_layer_picture", reason: "missing-file"}]);
  const [base, arm] = await snapshot.batch(required);
  assert.deepEqual(await reds(base), [80]);
  assert.deepEqual(await reds(arm), [10, 80]);
  for (const row of [base, arm]) {
    assert.equal(row.layers[0].order, 1);
    assert.deepEqual(row.gaps.map(g => [g.order, g.path]), [[0, missing]]);
  }
  await service.declare("renderer", {required});
  for (let pass = 0; pass < 2; pass++) {
    const {ready, phase, coverage, gaps} = await service.status("default");
    assert.equal(ready, false);
    assert.equal(phase, "incomplete");
    assert.equal(coverage.state, "incomplete");
    assert.deepEqual(gaps.map(g => [g.query.type, g.missing[0].path]), [["reactor", missing], ["asteroid-collector", missing]]);
  }
});

test("family coverage checks later frames and other directions without preparing pixels", async t => {
  const stripe = filename => ({filename, width_in_frames: 1, height_in_frames: 1});
  const machine = assembler({north: body, east: {width: 1, height: 1, frame_count: 2,
    stripes: [stripe(strip), stripe(missing)]}});
  const type = machine.type;
  const {service} = await setup(t, {[type]: {machine, malformed: assembler({...cycle, frame_sequence: [3]})}});
  await service.declare("renderer", {required: [sprite(type, "machine", {direction: "east", frame: 0})]});
  assert.equal((await service.status("default")).ready, true);
  await service.declare("renderer", {required: [sprite(type)]});
  const {ready, gaps} = await service.status("default");
  assert.equal(ready, false);
  assert.deepEqual(gaps.map(g => g.query.name), ["machine", "malformed"]);
  assert.deepEqual([gaps[0].query.state.direction, gaps[0].query.state.frame, gaps[0].missing[0].path], [4, 1, missing]);
  assert.equal(gaps[1].missing[0].reason, "invalid-sequence");
  assert.equal(service.stats().processing.crops, 0);
});

test("a changed animation rule reuses the same prepared crop and tint across revisions", async t => {
  const type = "assembling-machine", machines = {[type]: {press: assembler({...cycle, tint: [0.5, 1, 1]})}};
  const {service, spec, snapshot} = await setup(t, machines);
  const before = await snapshot.getLayers({type, name: "press", state: {frame: 1}});
  assert.deepEqual(await reds(before), [60]);
  const operations = () => {
    const {decodes, crops, tints, encodes} = service.stats().processing;
    return [decodes, crops, tints, encodes];
  };
  const cold = operations();
  assert.deepEqual(cold.slice(1, 3), [1, 1]);
  machines[type].press = assembler({...cycle, tint: [0.5, 1, 1], run_mode: "backward", shift: [1, 0]});
  const {revision} = await service.select("default", {...spec, settings: settings(1)});
  assert.notEqual(revision, snapshot.revision);
  const [after] = await service.batch(revision, [sprite(type, "press", {frame: 0})]);
  assert.deepEqual(after.layers[0].shift, [1, 0]);
  assert.equal(after.layers[0].image.sha256, before.layers[0].image.sha256);
  assert.deepEqual(operations(), cold);
});
