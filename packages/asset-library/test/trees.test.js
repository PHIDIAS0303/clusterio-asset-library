import assert from "node:assert/strict";
import test from "node:test";
import {PNG} from "pngjs";
import {treePicture} from "@solarcloud7/clusterio-asset-library/natural";

// Only the variation and palette counts come from the supported tree types.
// The artwork uses invented paths, non-square cells and distinct origins for every part.
const layered = [
  ["tree-01", 12, 8], ["tree-02", 12, 10], ["tree-02-red", 12, 16], ["tree-03", 12, 9],
  ["tree-04", 12, 12], ["tree-05", 12, 13], ["tree-06", 10, 7], ["tree-06-brown", 10, 7],
  ["tree-07", 12, 12], ["tree-08", 12, 7], ["tree-08-brown", 12, 8], ["tree-08-red", 12, 4],
  ["tree-09", 8, 7], ["tree-09-brown", 8, 7], ["tree-09-red", 8, 7],
];
const simple = [
  ["dry-tree", 9], ["dead-tree-desert", 10], ["dead-grey-trunk", 10],
  ["dead-dry-hairy-tree", 12], ["dry-hairy-tree", 9],
];
const sprite = {filename: "__grove__/bare.png", size: [7, 5], shift: [0.25, -0.375], scale: 0.5};
function variation(i, normal = true) {
  return {
    trunk: {filename: "__grove__/wood-" + i + ".png", width: 3, height: 9, position: [4, 1],
      frame_count: 1, scale: 0.5, shift: {x: 1 / 64, y: -1}},
    leaves: {filename: "__grove__/canopy-" + i + ".png", size: [6, 4], frame_count: 3, x: 2, y: 3,
      scale: 0.25, shift: [-1 / 16, -2]},
    shadow: {...sprite, draw_as_shadow: true, frame_count: 4},
    ...(normal ? {normal: {...sprite, filename: "__grove__/normal.png", frame_count: 3}} : {}),
    water_reflection: {pictures: sprite},
  };
}
function tree(name, count, palette) {
  return {type: "tree", name, variations: Array.from({length: count}, (_, i) => variation(i, !name.startsWith("tree-06"))),
    colors: Array.from({length: palette}, (_, i) => ({r: i + 12, g: 180, b: 90}))};
}
const sample = tree("custom", 2, 3);
const state = {graphicsVariation: 2, treeStageIndex: 1, treeColorIndex: 3, treeGrayStageIndex: 0};
const reasons = picture => picture.gaps.map(gap => gap.reason);

test("the 15 layered tree layouts select their own trunk, leaf stage and final leafless pose", () => {
  let poses = 0;
  for (const [name, count, palette] of layered) {
    const prototype = tree(name, count, palette);
    for (let i = 0; i < count; i++) for (let stage = 1; stage <= 4; stage++) {
      const picture = treePicture(prototype, {...state, graphicsVariation: i + 1, treeStageIndex: stage, treeColorIndex: palette});
      const path = "variations[" + i + "].";
      const [trunk, leaves] = picture.layers;
      assert.deepEqual(trunk, {part: "trunk", role: "body", path: path + "trunk", filename: "__grove__/wood-" + i + ".png",
        region: {left: 4, top: 1, width: 3, height: 9}, shift: [1 / 64, -1], scale: 0.5, blend: "normal", tint: [1, 1, 1, 1]});
      assert.equal(picture.complete, true);
      assert.deepEqual(picture.gaps, []);
      if (stage === 4) {
        assert.equal(picture.layers.length, 1);
        assert.ok(picture.excluded.some(e => e.path === path + "leaves" && e.reason === "leafless"));
      } else {
        assert.equal(picture.layers.length, 2);
        const {tint, ...art} = leaves;
        assert.deepEqual(art, {part: "leaves", role: "body", path: path + "leaves", filename: "__grove__/canopy-" + i + ".png",
          region: {left: 2 + 6 * (stage - 1), top: 3, width: 6, height: 4}, shift: [-1 / 16, -2], scale: 0.25,
          blend: "normal"});
        // A round trip through single-precision HSV can truncate one byte.
        assert.ok([palette + 11, 180, 90].every((c, i) => [c, c - 1].includes(tint[i] * 255)));
        assert.equal(tint[3], 1);
      }
      assert.ok(picture.excluded.some(e => e.path === path + "shadow" && e.reason === "shadow"));
      assert.ok(picture.excluded.some(e => e.path === path + "water_reflection" && e.reason === "reflection"));
      assert.equal(picture.excluded.some(e => e.path === path + "normal" && e.reason === "normal-map"), !name.startsWith("tree-06"));
      poses++;
    }
  }
  assert.equal(poses, 656);
});

test("the five dry and dead layouts use one direct picture per variation without a palette", () => {
  let poses = 0;
  for (const [name, count] of simple) {
    const pictures = Array.from({length: count}, (_, i) => ({...sprite, filename: "__grove__/" + i + ".png",
      shift: [(i + 0.5) / 64, -1.5], position: [i, 4]}));
    const prototype = {type: "tree", name, pictures};
    for (let i = 0; i < count; i++) {
      const picture = treePicture(prototype, {graphicsVariation: i + 1});
      assert.deepEqual(picture, {complete: true, gaps: [], excluded: [], layers: [{
        part: "picture", role: "body", filename: pictures[i].filename, path: "pictures[" + i + "]",
        shift: pictures[i].shift, scale: 0.5, blend: "normal", tint: [1, 1, 1, 1],
        region: {left: i, top: 4, width: 7, height: 5},
      }]});
      assert.deepEqual(treePicture(prototype, {...state, graphicsVariation: i + 1, treeColorIndex: 1}), picture);
      poses++;
    }
  }
  assert.equal(poses, 50);
});

const bare = {type: "tree", pictures: [sprite]};
const parts = picture => picture.layers.map(layer => layer.part);
const changed = fields => ({...sample, variations: [sample.variations[0], {...sample.variations[1], ...fields}]});
const invalid = [-1, 0.5, "1", false, NaN, Infinity];

test("native leaf rectangles crop just their marker pixels, independent of scale, shift and padding", () => {
  const sheet = new PNG({width: 22, height: 8, fill: true});
  const markers = [1, 2, 3].map(stage => {
    const marker = new PNG({width: 6, height: 4});
    marker.data.fill(Buffer.from([stage, 25, 60, 255]));
    marker.data[0] = 200;
    return marker;
  });
  PNG.bitblt(markers[0], sheet, 0, 0, 6, 4, 2, 3);
  PNG.bitblt(markers[1], sheet, 0, 0, 6, 4, 8, 3);
  PNG.bitblt(markers[2], sheet, 0, 0, 6, 4, 14, 3);
  for (const [i, expected] of markers.entries()) {
    const picture = treePicture(sample, {...state, treeStageIndex: i + 1});
    const {left, top, width, height} = picture.layers[1].region;
    const crop = new PNG({width, height});
    PNG.bitblt(sheet, crop, left, top, width, height, 0, 0);
    assert.deepEqual(crop.data, expected.data);
  }
});

test("observed variation is required even for a single picture or a weighted list", () => {
  for (const prototype of [bare, {...sample, variation_weights: [1, 0]}]) {
    for (const graphicsVariation of [undefined, null, 0, 3, ...invalid]) {
      assert.deepEqual(treePicture(prototype, {...state, graphicsVariation}), {complete: false, layers: [], excluded: [],
        gaps: [{part: "tree", field: "graphicsVariation",
          reason: graphicsVariation == null ? "missing-graphics-variation" : "invalid-graphics-variation"}]});
    }
  }
  assert.deepEqual(treePicture({...sample, variation_weights: [1, 0]}, state), treePicture(sample, state));
  assert.deepEqual(treePicture({...bare, pictures: Array(1)}, {graphicsVariation: 1}).gaps,
    [{part: "tree", field: "pictures[0]", reason: "missing-part"}]);
});

test("a trunk survives a missing or invalid leaf stage without guessing a canopy or declaring the tree leafless", () => {
  for (const treeStageIndex of [undefined, null, 0, 5, ...invalid]) {
    const picture = treePicture(sample, {...state, treeStageIndex});
    assert.deepEqual(parts(picture), ["trunk"]);
    assert.ok(!picture.excluded.some(e => e.reason === "leafless"));
    assert.deepEqual(picture.gaps.filter(gap => gap.part === "leaves"), [{part: "leaves", field: "treeStageIndex",
      reason: treeStageIndex == null ? "missing-tree-stage" : "invalid-tree-stage"}]);
  }
});

test("unresolved leaf observations keep both cells and a usable trunk without implying a white canopy", () => {
  const expected = treePicture(sample, state).layers;
  for (const [field, values, kind] of [
    ["treeColorIndex", [0, 4, ...invalid], "tree-color"], ["treeGrayStageIndex", [16, ...invalid], "gray-stage"],
  ]) {
    for (const value of [undefined, null, ...values]) {
      const picture = treePicture(sample, {...state, [field]: value});
      assert.equal(picture.complete, false);
      assert.deepEqual(picture.layers, [expected[0], {...expected[1], tint: null}]);
      assert.equal(picture.gaps.find(g => g.field === field)?.reason, (value == null ? "missing-" : "invalid-") + kind);
    }
  }
  const neither = treePicture(sample, {graphicsVariation: 2, treeStageIndex: 1});
  assert.deepEqual(reasons(neither).sort(), ["missing-gray-stage", "missing-tree-color"]);
  const leafless = treePicture(sample, {graphicsVariation: 2, treeStageIndex: 4, treeGrayStageIndex: 15});
  assert.deepEqual(leafless.layers, expected.slice(0, 1));
  assert.ok(leafless.complete);
  assert.deepEqual(leafless.gaps, []);
});

test("gray stages move leaf hue toward 44 degrees and halve saturation without dimming the peak channel", () => {
  const prototype = {...sample, colors: [[0, 180, 0], {r: 240, g: 0, b: 0}, [0.5, 0.5, 0.5]]};
  const query = (treeColorIndex, treeGrayStageIndex) => treePicture(prototype, {...state, treeColorIndex, treeGrayStageIndex});
  for (const [color, gray, rgb] of [[1, 0, [0, 180, 0]], [1, 5, [93, 180, 30]], [1, 10, [161, 180, 60]],
    [1, 15, [180, 156, 90]], [2, 15, [240, 208, 120]]]) {
    const picture = query(color, gray);
    assert.equal(picture.complete, true);
    assert.deepEqual(picture.layers[1].tint, [...rgb.map(c => c / 255), 1]);
  }
  for (let gray = 0; gray <= 15; gray++) {
    const {layers: [trunk, leaves]} = query(1, gray);
    const [wood, original] = query(1, 0).layers;
    assert.deepEqual(trunk, wood);
    assert.deepEqual({...leaves, tint: original.tint}, original);
    assert.deepEqual(query(3, gray).layers[1].tint, [0.5, 0.5, 0.5, 1]);
  }
});

test("weight the two hues separately before truncating at a gray-stage byte boundary", () => {
  const prototype = {...sample, colors: [[240, 120, 60]]};
  const picture = treePicture(prototype, {...state, treeColorIndex: 1, treeGrayStageIndex: 5});
  assert.deepEqual(picture.layers[1].tint.map(c => c * 255), [240, 159, 90, 255]);
});

test("violet leaves follow the shorter hue arc through red", () => {
  const prototype = {...sample, colors: [[120, 0, 240]]};
  const picture = treePicture(prototype, {...state, treeColorIndex: 1, treeGrayStageIndex: 7});
  assert.deepEqual(picture.layers[1].tint.map(c => c * 255), [240, 56, 140, 255]);
});

test("a single-precision HSV round trip can change a byte even at gray stage zero", () => {
  const prototype = {...sample, colors: [[19, 180, 90]]};
  const {layers} = treePicture(prototype, {...state, treeColorIndex: 1});
  assert.deepEqual(layers[1].tint.map(c => c * 255), [18, 180, 90, 255]);
});

test("a palette with opacity or an extra sheet tint remains unresolved", () => {
  for (const prototype of [{...sample, colors: [[120, 90, 30, 210]]},
    changed({leaves: {...sample.variations[1].leaves, tint: [1, 0, 0]}})]) {
    const picture = treePicture(prototype, {...state, treeColorIndex: 1});
    assert.equal(picture.complete, false);
    assert.deepEqual(reasons(picture), ["unverified-leaf-tint"]);
    assert.equal(picture.layers[1].tint, null);
    assert.deepEqual(picture.layers[0].tint, [1, 1, 1, 1]);
  }
});

test("even trees that share a leaf sheet must use their own selected palette entry", () => {
  for (const colors of [undefined, [], Array(3), [1, 2, null], [1, 2, {r: 12}], [1, 2, [1, NaN, 0]]]) {
    const picture = treePicture({...sample, colors}, state);
    assert.deepEqual(parts(picture), ["trunk", "leaves"]);
    assert.equal(picture.layers[1].tint, null);
    assert.deepEqual(picture.gaps.filter(g => g.part === "leaves"), [
      {part: "leaves", field: colors?.length ? "colors[2]" : "colors", reason: "invalid-palette"},
    ]);
  }
  const shorter = treePicture({...sample, colors: sample.colors.slice(0, 2)}, state);
  assert.ok(reasons(shorter).includes("invalid-tree-color"));
  assert.equal(shorter.layers[1].tint, null);
  const other = treePicture({...sample, colors: [[35, 90, 100]]}, {...state, treeColorIndex: 1});
  assert.deepEqual(other.layers[1].region, shorter.layers[1].region);
  assert.deepEqual(other.layers[1].tint, [35 / 255, 90 / 255, 100 / 255, 1]);
});

test("direct pictures report contradictory observations and never infer a different picture", () => {
  for (const [field, value, reason] of [["treeStageIndex", 2, "invalid-tree-stage"],
    ["treeColorIndex", 2, "invalid-tree-color"], ["treeGrayStageIndex", 1, "invalid-gray-stage"]]) {
    const picture = treePicture(bare, {graphicsVariation: 1, [field]: value});
    assert.equal(picture.complete, false);
    assert.deepEqual(picture.gaps, [{part: "picture", field, reason}]);
    assert.deepEqual(picture.layers, treePicture(bare, {graphicsVariation: 1}).layers);
  }
});

test("the selector rejects other families, ambiguous layouts and caller-owned state", () => {
  for (const prototype of [undefined, {...sample, type: "plant"}, {...bare, type: "resource"}]) {
    assert.deepEqual(reasons(treePicture(prototype, state)), ["unsupported-type"]);
  }
  for (const prototype of [{type: "tree"}, {...bare, pictures: []}, {...sample, variations: {}}, {...sample, ...bare}]) {
    assert.deepEqual(reasons(treePicture(prototype, state)), ["unsupported-layout"]);
  }
  for (const unsupported of [null, [], "tree", ...["position", "x", "amount", "tick", "variation", "frame", "tint"]
    .map(key => ({...state, [key]: 1}))]) {
    const picture = treePicture(sample, unsupported);
    assert.deepEqual(picture.layers, []);
    assert.deepEqual(reasons(picture), ["unsupported-state"]);
  }
});

test("a broken part identifies its own source and leaves other parts available", () => {
  for (const [part, other] of [["trunk", "leaves"], ["leaves", "trunk"]]) {
    for (const [patch, reason] of [
      [null, "missing-part"], [{filename: ""}, "missing-file"], [{size: 0}, "invalid-geometry"],
      [{x: -1}, "invalid-geometry"], [{scale: 0}, "invalid-transform"], [{shift: [0, Infinity]}, "invalid-transform"],
      [{draw_as_shadow: true}, "unsupported-effect"], [{apply_runtime_tint: true}, "unsupported-effect"],
    ]) {
      const choice = patch && {...sample.variations[1][part], ...patch};
      const picture = treePicture(changed({[part]: choice}), state);
      assert.deepEqual(parts(picture), [other]);
      assert.ok(picture.gaps.some(g => g.field === "variations[1]." + part && g.part === part && g.reason === reason));
    }
  }
});

test("inconsistent stage definitions cannot turn the last requested frame into a leafless tree", () => {
  const {shadow, leaves} = sample.variations[1];
  for (const fields of [{shadow: undefined}, {shadow: {...shadow, frame_count: 3}},
    {leaves: {...leaves, frame_count: 4}}, {leaves: {...leaves, line_length: 2}}]) {
    const picture = treePicture(changed(fields), {...state, treeStageIndex: fields.shadow?.frame_count ?? 4});
    assert.deepEqual(parts(picture), ["trunk"]);
    assert.ok(reasons(picture).includes("unsupported-layout"));
    assert.ok(!picture.excluded.some(e => e.reason === "leafless"));
  }
});

test("layer lists, split sheets, alternate frame orders and effects never pass as a direct color picture", () => {
  for (const patch of [
    {layers: [sprite]}, {sheet: sprite}, {sheets: [sprite]}, {filenames: [sprite.filename]}, {stripes: []},
    {frame_count: 2}, {frame_count: null}, {frame_sequence: [1]}, {direction_count: 2}, {variation_count: 2},
    {run_mode: "backward"}, {repeat_count: 2}, {line_length: 2}, {draw_as_light: true}, {draw_as_glow: true},
    {blend_mode: "additive"}, {tint_as_overlay: true}, {flags: ["shadow"]}, {flags: ["normal-map"]},
  ]) {
    const picture = treePicture({...bare, pictures: [{...sprite, ...patch}]}, {graphicsVariation: 1});
    assert.ok(!picture.complete && !picture.layers.length && picture.gaps.length, JSON.stringify(patch));
  }
});

test("unfamiliar tree variants stay incomplete even when one sprite resembles a known part", () => {
  const {leaves, shadow} = sample.variations[1];
  const split = changed({leaves: {...leaves, filenames: ["one.png", "two.png"]}, shadow: {...shadow, frame_count: 2}});
  const picture = treePicture(split, state);
  assert.deepEqual(parts(picture), ["trunk"]);
  assert.ok(reasons(picture).includes("unsupported-layout"));
  const dry = treePicture({...bare, colors: sample.colors}, {graphicsVariation: 1});
  assert.equal(dry.complete, false);
  assert.deepEqual(dry.gaps, [{part: "picture", field: "colors", reason: "unsupported-layout"}]);
});

test("unsupported visual effects stay separate from static parts and excluded maps", () => {
  const extra = {stateless_visualisation_variations: [[{animation: sprite}]]};
  const picture = treePicture({...changed({overlay: sprite, underwater: sprite}), ...extra}, state);
  assert.deepEqual(picture.layers, treePicture(sample, state).layers);
  assert.deepEqual(picture.gaps.filter(g => g.part === "effect"),
    ["stateless_visualisation_variations", "variations[1].overlay", "variations[1].underwater"]
      .map(field => ({part: "effect", field, reason: "unsupported-effect"})));
  const dry = treePicture({...bare, ...extra}, {graphicsVariation: 1});
  assert.deepEqual(parts(dry), ["picture"]);
  assert.equal(dry.complete, false);
  assert.deepEqual(reasons(dry), ["unsupported-effect"]);
});

test("selection returns independent transforms and diagnostics on repeated reads", () => {
  const original = structuredClone(sample);
  const picture = treePicture(sample, state);
  picture.layers[1].shift[0] = 20;
  picture.layers[0].region.left = 50;
  picture.gaps.pop();
  picture.excluded.pop();
  assert.deepEqual(sample, original);
  assert.deepEqual(treePicture(sample, state), treePicture(original, state));
});
