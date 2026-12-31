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

const wellBody = {filename: "__springs__/well.png", frame_count: 4, line_length: 4,
  width: 12, height: 6, shift: [0.25, -0.125], scale: 0.5};
const well = {type: "resource", category: "basic-fluid", infinite: true, stage_counts: [0],
  stages: {sheet: {...wellBody, variation_count: 1}}};
const vent = {type: "resource", minable: {results: [{type: "fluid", name: "brine"}]}, stage_counts: [0],
  stages: {layers: [wellBody]}};

test("a single-stage well selects its observed column independently of amount or depletion", () => {
  for (const [prototype, path] of [[well, "stages.sheet"], [vent, "stages.layers[0]"], [{...vent, infinite: true}, "stages.layers[0]"]]) {
    for (const amount of [1, 60000, 300000, 600000]) for (let graphicsVariation = 1; graphicsVariation <= 4; graphicsVariation++) {
      const {layers, complete, gaps} = naturalPicture(prototype, {amount, graphicsVariation});
      assert.ok(complete);
      assert.deepEqual(gaps, []);
      assert.deepEqual(layers, [{path, filename: wellBody.filename, renderLayer: "resource", role: "body", blend: "normal",
        region: {left: 12 * (graphicsVariation - 1), top: 0, width: 12, height: 6}, tint: [1, 1, 1, 1],
        shift: wellBody.shift, scale: 0.5, randomizeVisualPosition: true}]);
    }
  }
});

test("offset well sheets use their own frame count and origin", () => {
  for (const [prototype, columns] of [[well, 2], [vent, 3]]) {
    const layer = {...wellBody, x: 12, frame_count: columns, line_length: columns};
    const stages = prototype === well ? {sheet: {...layer, variation_count: 1}} : {layers: [layer]};
    const changed = {...prototype, stages};
    for (let i = 1; i <= columns; i++) {
      const picture = naturalPicture(changed, {amount: 100, graphicsVariation: i});
      assert.deepEqual(picture.layers[0].region, {left: i * 12, top: 0, width: 12, height: 6});
    }
    const outside = naturalPicture(changed, {amount: 100, graphicsVariation: columns + 1});
    assert.equal(outside.gaps[0].reason, "invalid-graphics-variation");
    assert.deepEqual(outside.layers, []);
  }
});

test("unresolved bubbles and smoke keep the selected well body incomplete", () => {
  const effects = [32, 47, 47].map(frame_count => ({animation: {frame_count}}));
  const subject = {...well, stateless_visualisation: effects, draw_stateless_visualisation_under_building: false};
  const result = naturalPicture(subject, state);
  assert.deepEqual(result.layers, naturalPicture(well, state).layers);
  assert.equal(result.complete, false);
  assert.deepEqual(result.gaps, effects.map((_, i) => ({part: "effect", field: "stateless_visualisation[" + i + "].animation",
    reason: "unverified-effect-phase"})));
  const unknown = naturalPicture(subject, {amount: 50});
  assert.deepEqual(unknown.layers, []);
  assert.deepEqual(unknown.gaps, [{part: "body", field: "graphicsVariation", reason: "missing-graphics-variation"}, ...result.gaps]);
  assert.equal(naturalPicture(subject, {...state, underBuilding: true}).gaps[0].reason, "unsupported-state");
});

test("other well effects stay unresolved without implying that a phase would suffice", () => {
  const result = naturalPicture({...vent, stages_effect: {}, stateless_visualisation: [
    {animation: {frame_count: 1}}, {animation: {frame_count: 64}}, {},
  ]}, state);
  assert.equal(result.complete, false);
  assert.deepEqual(result.layers, naturalPicture(vent, state).layers);
  assert.deepEqual(result.gaps, [
    {part: "effect", field: "stages_effect", reason: "unsupported-effect"},
    {part: "effect", field: "stateless_visualisation[0]", reason: "unsupported-effect"},
    {part: "effect", field: "stateless_visualisation[1].animation", reason: "unverified-effect-phase"},
    {part: "effect", field: "stateless_visualisation[2]", reason: "unsupported-effect"},
  ]);
});

test("well bodies require a proven layout, a positive amount and an in-range variation", () => {
  for (const p of [well, vent]) {
    for (const [given, reason] of [[{amount: 1}, "missing-graphics-variation"], [{graphicsVariation: 1}, "missing-amount"],
      [{amount: 1, graphicsVariation: 0}, "invalid-graphics-variation"], [{amount: 1, graphicsVariation: 5}, "invalid-graphics-variation"],
      [{amount: 0, graphicsVariation: 2}, "invalid-amount"]]) {
      const r = naturalPicture(p, given);
      assert.ok(!r.complete && !r.layers.length);
      assert.equal(r.gaps[0].reason, reason);
    }
  }
  for (const p of [{...well, stage_counts: [10]}, {...vent, stage_counts: [100, 0]},
    {...well, stages: {sheet: {...wellBody, variation_count: 2}}}, {...vent, stages: {layers: [wellBody, wellBody]}},
    {...vent, stages: {layers: [{...wellBody, line_length: 2}]}}, {...vent, stages: {...well.stages, ...vent.stages}},
    {...ore, stage_counts: [0], stages: vent.stages}, {...well, stages: {layers: []}}]) {
    const answer = naturalPicture(p, state);
    assert.ok(!answer.complete && !answer.layers.length && answer.gaps.length, JSON.stringify(p));
  }
});
