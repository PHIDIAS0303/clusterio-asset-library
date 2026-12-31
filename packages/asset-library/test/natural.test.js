import assert from "node:assert/strict";
import test from "node:test";
import {naturalPicture} from "@solarcloud7/clusterio-asset-library/natural";

const sheet = {filename: "__stones__/deposit.png", frame_count: 5, variation_count: 3, size: [7, 4], scale: 0.5,
  position: [3, 2], shift: {x: 0.25, y: -1}, tint: [255, 204, 0]};
const ore = {type: "resource", name: "pebble", stage_counts: [100, 60, 10], stages: {sheet}};
const state = {amount: 60, graphicsVariation: 4};
const change = values => ({...ore, stages: {sheet: {...sheet, ...values}}});

test("richness selects the first threshold met, clamping small amounts to the last row", () => {
  for (const [row, amounts] of [[0, [0xffffffff, 101, 100]], [1, [99, 61, 60]], [2, [59, 11, 10, 9, 1]]]) {
    for (const amount of amounts) for (let graphicsVariation = 1; graphicsVariation <= 5; graphicsVariation++) {
      assert.deepEqual(naturalPicture(ore, {amount, graphicsVariation}), {complete: true, gaps: [], layers: [{
        path: "stages.sheet", role: "body", filename: sheet.filename, renderLayer: "resource",
        region: {left: 3 + (graphicsVariation - 1) * 7, top: 2 + row * 4, width: 7, height: 4},
        scale: 0.5, shift: [0.25, -1], tint: [1, 0.8, 0, 1], blend: "normal", randomizeVisualPosition: true,
      }]});
    }
  }
});

test("a prototype supplies the shift and position flag, never a world offset", () => {
  const prototype = {...change({size: undefined, width: 8, height: 6, x: 4, y: 5, line_length: 5,
    shift: undefined, tint: undefined, scale: undefined}), randomize_visual_position: false};
  const {layers: [layer]} = naturalPicture(prototype, state);
  assert.deepEqual(layer.region, {left: 28, top: 11, width: 8, height: 6});
  assert.deepEqual(layer.shift, [0, 0]);
  assert.deepEqual(layer.tint, [1, 1, 1, 1]);
  assert.equal(layer.scale, 1);
  assert.equal(layer.randomizeVisualPosition, false);
});

test("an unobserved variation never becomes frame one, even for a single cell", () => {
  const single = {type: "resource", stage_counts: [1], stages: {sheet: {filename: sheet.filename, size: 1, variation_count: 1}}};
  for (const prototype of [ore, single]) {
    assert.deepEqual(naturalPicture(prototype, {amount: 1}), {complete: false, layers: [],
      gaps: [{part: "body", field: "graphicsVariation", reason: "missing-graphics-variation"}]});
    assert.equal(naturalPicture(prototype, {amount: 1, graphicsVariation: 1}).complete, true);
    assert.deepEqual(naturalPicture(prototype).gaps.map(g => g.reason), ["missing-amount", "missing-graphics-variation"]);
  }
  for (const [field, bad, reason] of [["amount", 2 ** 32, "invalid-amount"], ["graphicsVariation", 6, "invalid-graphics-variation"]]) {
    for (const value of [bad, -1, 0, 1.5, "1", true, NaN, Infinity]) {
      assert.deepEqual(naturalPicture(ore, {...state, [field]: value}), {complete: false, layers: [], gaps: [{field, part: "body", reason}]});
    }
  }
});

test("unknown layouts, invalid geometry and unsupported transforms never certify a crop", () => {
  for (const prototype of [
    undefined, {...ore, type: "tree"}, {...ore, infinite: true}, {...ore, category: "basic-fluid"},
    {...ore, minable: {results: [{type: "fluid"}]}}, {...ore, stages: [sheet]}, {...ore, stages: {sheet, sheets: [sheet]}},
    ...[{}, [], [1], Array(3), [2, 1, 1], [1, 2, 3], [100, 50, -1], [100, 1.5, 1], [2 ** 32, 2, 1]].map(stage_counts => ({...ore, stage_counts})),
    ...[{variation_count: 4}, {frame_count: 0}, {frame_count: 5.5}, {line_length: 3}, {frame_sequence: [3]},
      {run_mode: "backward"}, {repeat_count: 2}, {filenames: ["other"]}, {stripes: []}, {layers: [sheet]},
      {filename: ""}, {size: 0}, {width: 1}, {shift: Array(2)},
      {size: [1]}, {scale: -1}, {x: -1}, {y: Number.MAX_SAFE_INTEGER}, {position: [1.2, 0]}, {shift: [1]},
      {blend_mode: "additive"}, {apply_runtime_tint: true}, {draw_as_shadow: true}, {tint: [NaN, 0, 0]},
      {tint: "white"}, {tint: {r: Infinity}}].map(change),
  ]) {
    const answer = naturalPicture(prototype, state);
    assert.ok(!answer.complete && !answer.layers.length && answer.gaps.length, JSON.stringify(prototype));
  }
});

test("an ore mined with fluid keeps its body and reports unproven effects separately", () => {
  const result = naturalPicture({...ore, minable: {required_fluid: "solvent", results: [{type: "item", name: "stone"}]},
    stages_effect: {sheet}, stateless_visualisation: [{animation: sheet}]}, state);
  assert.equal(result.complete, false);
  assert.deepEqual(result.layers, naturalPicture(ore, state).layers);
  assert.deepEqual(result.gaps, ["stages_effect", "stateless_visualisation"].map(field => ({part: "effect", field, reason: "unsupported-effect"})));
});

test("a guessed variation or a world coordinate cannot supply missing observations", () => {
  for (const extra of [{variation: 1}, {x: 0, y: 1}, {frame: 1}]) {
    const result = naturalPicture(ore, {amount: 1, ...extra});
    assert.deepEqual(result, {complete: false, layers: [], gaps: [{part: "body", field: "state", reason: "unsupported-state"}]});
  }
});
