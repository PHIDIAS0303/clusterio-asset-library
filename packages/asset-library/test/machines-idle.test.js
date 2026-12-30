import test from "node:test";
import assert from "node:assert/strict";
import {machineDirections, machinePicture} from "@solarcloud7/clusterio-asset-library/machines";

const sprite = (name, options) => ({filename: name + ".png", size: 8, ...options});
const sides = ["north", "north_east", "east", "south_east", "south", "south_west", "west", "north_west"];
const poses = make => Object.fromEntries(sides.map((side, i) => [side, make(side, i)]));
const mask = {flags: ["mask"], apply_runtime_tint: true};
const turret = () => ({
  type: "ammo-turret", name: "test", special_effect: {type: "mask-by-circle", min_radius: 0},
  graphics_set: {base_visualisation: {animation: poses((side, i) => ({layers: [
    sprite("base", {x: i * 8}), sprite("base-mask", {...mask, x: i * 8}),
  ]}))}},
  folded_animation: poses(side => ({layers: [
    sprite(side), sprite(side + "-mask", mask), sprite("ammo", {frame_count: 5}),
    sprite("charge", {draw_as_glow: true, blend_mode: "additive", apply_special_effect: true}),
    sprite("shade", {draw_as_shadow: true}),
  ]})),
  preparing_animation: sprite("rising"), prepared_animation: sprite("ready"), folding_animation: sprite("lowering"),
  starting_attack_animation: sprite("start"), attacking_animation: sprite("fire"), ending_attack_animation: sprite("stop"),
  resource_indicator_animation: sprite("led"),
});

test("an uncharged folded turret keeps both masks and its parked ammo cell in every exact heading", () => {
  const p = turret();
  assert.deepEqual(machineDirections(p), sides.map((_, i) => 2 * i));
  for (const [i, side] of sides.entries()) {
    const {layers, gaps, excluded} = machinePicture(p, {direction: 2 * i, frame: 3, connections: {}});
    assert.deepEqual(gaps, []);
    assert.deepEqual(layers.map(l => l.filename), ["base.png", "base-mask.png", side + ".png", side + "-mask.png", "ammo.png"]);
    assert.deepEqual(layers.map(l => l.runtimeTint), [false, true, false, true, false]);
    assert.deepEqual(layers.map(l => l.region.left), [8 * i, 8 * i, 0, 0, 0]);
    assert.ok(layers.every(l => l.frames === 1));
    assert.equal(excluded.filter(e => e.reason === "activity").length, 8);
    assert.equal(excluded.filter(e => e.reason === "direction").length, 14);
    assert.equal(excluded.filter(e => e.reason === "shadow").length, 1);
  }
});

test("a partial turret cannot fall back to north or silently lose a declared effect", () => {
  const p = turret();
  delete p.folded_animation.north_east;
  delete p.graphics_set.base_visualisation.animation.north_east;
  const missing = machinePicture(p, {direction: 2});
  assert.deepEqual(missing.layers, []);
  assert.deepEqual(missing.gaps.map(g => g.reason), ["missing-direction", "missing-direction"]);
  assert.equal(machinePicture(p, {direction: 3}).gaps[0].reason, "invalid-direction");
  assert.equal(machinePicture({graphics_set: p.graphics_set}, {direction: 2}).gaps[0].reason, "invalid-direction");
  assert.ok(machinePicture(p, {active: true}).gaps.length);
  delete p.special_effect;
  assert.equal(machinePicture(p).gaps[0].reason, "unsupported-effect");
  delete p.folded_animation;
  assert.deepEqual(machinePicture(p).gaps, [{path: "folded_animation", reason: "missing-body"}]);
});

test("resource observations affect only resource tints, independently of status, recipe and drill marks", () => {
  const visual = (name, fields) => ({always_draw: true, animation: sprite(name), ...fields});
  const p = {type: "mining-drill", graphics_set: {working_visualisations: [
    visual("ore", {apply_tint: "resource-color"}), visual("lamp", {apply_tint: "status"}),
    visual("recipe", {apply_tint: "resource-color", apply_recipe_tint: "primary"}),
    visual("mark", {mining_drill_scorch_mark: true}),
  ]}};
  const unknown = machinePicture(p);
  assert.deepEqual(unknown.layers.map(l => l.applyTint), ["resource-color", "status", undefined]);
  const present = machinePicture(p, {resourceTarget: "present"});
  assert.deepEqual(present, unknown);
  const ore = {mining_visualisation_tint: [0.3, 0.5, 0.7, 1]};
  assert.deepEqual(present.layers[0].tint.map((v, i) => v * ore.mining_visualisation_tint[i]), ore.mining_visualisation_tint);
  const empty = machinePicture(p, {resourceTarget: "absent"});
  assert.deepEqual(empty.layers.map(l => l.filename), ["lamp.png", "recipe.png"]);
  assert.equal(empty.layers[1].recipeTint, "primary");
  assert.equal(empty.excluded[0].reason, "no-resource");
  const digger = machinePicture({...p, type: "assembling-machine"}, {resourceTarget: "inapplicable"});
  assert.equal(digger.excluded[0].reason, "inapplicable-resource");
  assert.deepEqual(digger.layers.map(l => l.filename), ["lamp.png", "recipe.png", "mark.png"]);
});

test("a drill keeps its stationary footing below the body when the target is empty", () => {
  const drill = {type: "mining-drill", graphics_set: {animation: sprite("body")},
    integration_patch: {north: sprite("north"), east: sprite("east", {frame_count: 4})}};
  const pose = machinePicture(drill, {direction: 4, frame: 3, resourceTarget: "absent"});
  assert.deepEqual(pose.gaps, []);
  assert.deepEqual(pose.layers.map(l => [l.filename, l.region.left, l.renderLayer]),
    [["east.png", 0, "lower-object"], ["body.png", 0, "object"]]);
  assert.equal(machinePicture(drill, {direction: 8}).gaps[0].reason, "missing-direction");
});

const reactor = () => ({
  type: "fusion-reactor", neighbour_connectable: {connections: [{category: "plasma"}, {category: "coolant"}]},
  input_fluid_box: {pipe_connections: [{position: [1, 0], direction: 4}]},
  graphics_set: {structure: sprite("core"), plasma_category: "plasma",
    direction_to_connections_graphics: {north: [1, 2], east: [2, 1]},
    connections_graphics: ["a", "b"].map(name => ({pictures: {layers: [sprite(name, {frame_count: 5})]},
      working_light_pictures: sprite("light"), fusion_effect_uv_map: sprite("uv")}))},
});

test("disconnected reactor sockets follow the one-based direction table and ignore the clock", () => {
  const p = reactor(), port = "input_fluid_box.pipe_connections[0]";
  const options = {connections: {[port]: "open"}, fusionDisconnected: true, frame: 4};
  assert.equal(machinePicture(p, {fusionDisconnected: true}).gaps[0].reason, "invalid-connections");
  const noPorts = {...p, input_fluid_box: {pipe_connections: []}};
  assert.equal(machinePicture(noPorts, {...options, connections: {}}).gaps[0].reason, "unsupported-connection");
  for (const direction of [0, 4]) {
    const {layers, gaps, excluded} = machinePicture(p, {...options, direction});
    assert.deepEqual(gaps, []);
    assert.deepEqual(layers.map(l => l.filename), direction ? ["core.png", "b.png", "a.png"] : ["core.png", "a.png", "b.png"]);
    assert.deepEqual(layers.map(l => l.region.left), [0, 8, 0]);
    assert.ok(layers.every(l => l.frames === 1));
    assert.equal(excluded.filter(e => e.reason === "activity").length, 4);
  }
  for (const override of [{fusionDisconnected: undefined}, {fusionDisconnected: false}, {connections: {}},
    {connections: {[port]: "connected"}}, {connections: {[port]: "unused"}}, {flipped: true}]) {
    assert.equal(machinePicture(p, {...options, ...override}).gaps[0].reason, "unsupported-connection");
  }
  for (const mapping of [[0, 1], [1, 1], [1], [2, 3]]) {
    p.graphics_set.direction_to_connections_graphics.north = mapping;
    assert.equal(machinePicture(p, options).gaps[0].reason, "invalid-connection");
  }
  p.graphics_set.connections_graphics[0].pictures.layers[0].frame_count = 1;
  assert.equal(machinePicture(p, {...options, direction: 4}).gaps[0].reason, "unsupported-layout");
});

test("unverified ghosts and stages return no ordinary artwork, and crane gaps keep unknown recipe requirements", () => {
  for (const [p, options, reason] of [[turret(), {ghost: true, roles: ["shadow", "body"]}, "unsupported-ghost"],
    [{type: "entity-ghost"}, {}, "unsupported-ghost"], [{type: "plant"}, {}, "unsupported-growth-stage"],
    [{type: "resource", minable: {results: [{type: "fluid"}]}}, {}, "unsupported-fluid-stage"]]) {
    const picture = machinePicture({...p, picture: sprite("ordinary")}, options);
    assert.deepEqual(picture.layers, []);
    assert.equal(picture.bounds, null);
    assert.deepEqual(picture.gaps.map(g => g.reason), [reason]);
  }
  const tower = {type: "agricultural-tower", crane: {parts: [{}]}, graphics_set: {working_visualisations: [
    {always_draw: true, apply_recipe_tint: "primary", animation: sprite("overlay")},
  ]}};
  const picture = machinePicture(tower);
  assert.deepEqual(picture.gaps, [{path: "crane", reason: "unsupported-crane-geometry"}]);
  assert.equal(picture.layers[0].recipeTint, "primary");
});
