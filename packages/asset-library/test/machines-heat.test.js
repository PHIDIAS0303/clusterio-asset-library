import assert from "node:assert/strict";
import test from "node:test";
import {blendForceMask, machinePicture} from "@solarcloud7/clusterio-asset-library/machines";

const sprite = (filename, options) => ({filename, size: 4, ...options});
const heat = {temperature: 15, connected: false};
const sides = ["north", "east", "south", "west"];
const exchanger = {
  type: "boiler",
  pictures: Object.fromEntries(sides.map(side => [side, {structure: sprite("body")}])),
  energy_source: {
    type: "heat", minimum_glow_temperature: 350, connections: [{position: [0, 0.5], direction: 8}],
    pipe_covers: Object.fromEntries(sides.map(side => [side, sprite(side, {shift: [0.25, 0]})])),
    heat_pipe_covers: sprite("hot"),
  },
};
const reactor = {
  type: "reactor", lower_layer_picture: sprite("base"), picture: sprite("body"),
  heat_buffer: {minimum_glow_temperature: 50, connections: [
    {position: [1, -1], direction: 0}, {position: [1, -1], direction: 4}, {position: {x: 1, y: 1}, direction: 8},
  ]},
  connection_patches_disconnected: {sheet: sprite("cold", {variation_count: 3, line_length: 2, y: 4, shift: [0, 0.25]})},
  connection_patches_connected: sprite("connected"), heat_connection_patches_disconnected: sprite("hot"),
};

test("cold exchanger covers follow the outward tile and keep the sprite's own shift", () => {
  const positions = [[0.25, 1.5], [-1.25, 0], [0.25, -1.5], [1.75, 0]];
  for (const [i, side] of ["south", "west", "north", "east"].entries()) {
    const {layers, gaps, excluded} = machinePicture(exchanger, {direction: i * 4, heat, frame: 17, connections: {}});
    assert.deepEqual(gaps, []);
    assert.deepEqual(layers.map(l => l.filename), [side, "body"]);
    assert.deepEqual(layers[0].shift, positions[i]);
    assert.ok(excluded.some(x => x.path === "energy_source.heat_pipe_covers"));
  }
  assert.deepEqual(machinePicture(exchanger, {connections: {}}).layers.map(l => l.filename), ["body"]);
});

test("reactor ports sharing a corner keep separate parked variations between the base and body", () => {
  const {layers, gaps} = machinePicture(reactor, {heat, frame: 5});
  assert.deepEqual(gaps, []);
  assert.deepEqual(layers.map(l => l.filename), ["base", "cold", "cold", "cold", "body"]);
  assert.deepEqual(layers.slice(1, -1).map(l => [l.region.left, l.region.top, l.shift, l.frames]), [
    [0, 4, [1, -0.75], 1], [4, 4, [1, -0.75], 1], [0, 8, [1, 1.25], 1],
  ]);
  assert.deepEqual(machinePicture(reactor).layers.map(l => l.filename), ["base", "body"]);
});

test("invalid observations and unsupported heat poses cannot silently select cold art", () => {
  for (const value of [null, {}, {temperature: 15}, {...heat, temperature: NaN}, {...heat, connected: 0}, {...heat, extra: 1}]) {
    assert.deepEqual(machinePicture(reactor, {heat: value}).gaps, [{path: "heat", reason: "invalid-connections"}]);
  }
  for (const extra of [{direction: 4}, {heat: {...heat, temperature: 50}}, {heat: {...heat, connected: true}},
    {active: true}, {flipped: true, connections: {}}]) {
    const {layers, gaps} = machinePicture(reactor, {heat, ...extra});
    assert.deepEqual(gaps, [{path: "heat", reason: "unsupported-connection"}]);
    assert.deepEqual(layers.map(l => l.filename), ["base", "body"]);
  }
  for (const prototype of [{picture: sprite("plain")}, {...reactor, heat_buffer: {}}]) {
    assert.deepEqual(machinePicture(prototype, {heat}).gaps, [{path: "heat", reason: "unsupported-connection"}]);
  }
});

test("broken heat ports and incomplete sheets are gaps", () => {
  const source = extra => ({...exchanger, energy_source: {...exchanger.energy_source, ...extra}});
  for (const connections of [[], Array(1), [{position: [0], direction: 8}], [{position: [0, 1], direction: 2}]]) {
    assert.deepEqual(machinePicture(source({connections}), {heat}).gaps,
      [{path: "energy_source.connections", reason: "invalid-connection"}]);
  }
  for (const direction of [0, 8]) {
    const missing = direction ? "north" : "south";
    const pipe_covers = {...exchanger.energy_source.pipe_covers};
    delete pipe_covers[missing];
    assert.deepEqual(machinePicture(source({pipe_covers}), {heat, direction}).gaps,
      [{path: "energy_source.pipe_covers." + missing, reason: "missing-direction"}]);
  }
  for (const [art, reason] of [[undefined, "missing-graphics"], [{sheet: sprite("few", {variation_count: 2})}, "unsupported-layout"]]) {
    const {gaps} = machinePicture({...reactor, connection_patches_disconnected: art}, {heat});
    assert.deepEqual(gaps, [{path: "connection_patches_disconnected.sheet", reason}]);
  }
});

test("force alpha attenuates the background once and preserves bright mask channels", () => {
  const mask = [0.5, 0.25, 0.125, 0.5];
  assert.deepEqual(blendForceMask([0.25, 0, 0.5, 0.5], mask, [1, 0.5, 0, 0.5]), [0.6875, 0.125, 0.375, 0.625]);
  assert.deepEqual(blendForceMask([0, 0, 0, 0], mask, [1, 1, 1, 1]), mask);
  assert.deepEqual(blendForceMask([1, 1, 1, 1], mask, [1, 1, 0, 0.5]), [1, 1, 0.75, 1]);
});
