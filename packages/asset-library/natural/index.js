import {color, layerRole, sheetCell, sheetOf, specialEffect} from "../images/layers.js";

const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const uint = value => Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
const positive = value => uint(value) && value > 0;

function fluidField(prototype) {
  if (prototype?.category === "basic-fluid") return "category";
  const products = prototype?.minable?.results;
  if (Array.isArray(products) && products.some(item => item?.type === "fluid")) return "minable.results";
}

function richness(counts, rows, amount) {
  if (!Array.isArray(counts) || counts.length !== rows) return;
  // Equality stays on the richer row. Below the last count the last row remains visible.
  // Check the entire definition, including rows below the one we select.
  let row = rows - 1;
  for (let i = rows - 1; i >= 0; i--) {
    const count = counts[i];
    if (!uint(count) || i < rows - 1 && count <= counts[i + 1]) return;
    if (amount >= count) row = i;
  }
  return row;
}

// One row per richness stage and one column per observed graphics variation.
function selectBody(prototype, state, gaps, fluid, wells) {
  const gap = (field, reason) => { gaps.push({part: "body", field, reason}); };
  if (!record(state) || Object.keys(state).some(key => key !== "amount" && key !== "graphicsVariation")) {
    return gap("state", "unsupported-state");
  }
  if (prototype?.type !== "resource") return gap("type", "unsupported-type");
  const {stage_counts: counts, stages, randomize_visual_position: randomizeVisualPosition = true} = prototype;
  // These wells have a single row even when infinite. Neither depletion nor initial amount changes it.
  if (fluid && (!wells || !Array.isArray(counts) || counts.length !== 1 || counts[0] !== 0)) {
    return gap(fluid, "unsupported-fluid-stage");
  }
  if (prototype.infinite && !fluid) return gap("infinite", "unsupported-infinite-resource");
  const layered = fluid && Array.isArray(stages?.layers) && stages.layers.length === 1;
  const path = layered ? "stages.layers[0]" : "stages.sheet";
  const sheet = layered ? stages.layers[0] : stages?.sheet;
  if (!record(stages) || Object.keys(stages).length !== 1 || !record(sheet) || sheet.layers !== undefined ||
      sheet.stripes !== undefined || sheet.filenames !== undefined || sheet.frame_sequence !== undefined ||
      (sheet.run_mode ?? "forward") !== "forward" || (sheet.repeat_count ?? 1) !== 1) {
    return gap("stages", "unsupported-layout");
  }
  const {frame_count: columns = 1, variation_count: rows = layered ? 1 : undefined, line_length = 0, filename, scale = 1} = sheet;
  if (!positive(columns) || !positive(rows) || !Number.isSafeInteger(rows * columns) ||
      line_length !== 0 && line_length !== columns) {
    return gap(path, "unsupported-layout");
  }
  const {amount, graphicsVariation} = state;
  if (!positive(amount)) gap("amount", amount == null ? "missing-amount" : "invalid-amount");
  if (!positive(graphicsVariation) || graphicsVariation > columns) {
    gap("graphicsVariation", graphicsVariation == null ? "missing-graphics-variation" : "invalid-graphics-variation");
  }
  if (gaps.length) return;
  const row = richness(counts, rows, amount);
  if (row === undefined) return gap("stage_counts", "invalid-stage-counts");
  if (typeof filename !== "string" || !filename) return gap(path, "missing-file");
  if (layerRole(sheet) !== "body" || specialEffect(sheet, "body") || sheet.apply_runtime_tint || sheet.tint_as_overlay) {
    return gap(path, "unsupported-effect");
  }
  const base = sheetOf(sheet), {width, height, x, y} = base;
  const [w, h] = Array.isArray(sheet.size) ? sheet.size : [sheet.size, sheet.size];
  if (![width, height].every(positive) || !uint(x) || !uint(y) ||
      sheet.size !== undefined && (w !== width || h !== height) ||
      !Number.isSafeInteger(x + columns * width) || !Number.isSafeInteger(y + rows * height)) {
    return gap(path, "invalid-geometry");
  }
  const {shift = [0, 0]} = sheet;
  const offset = Array.isArray(shift) ? shift : [shift?.x, shift?.y];
  const channels = Array.isArray(sheet.tint) ? sheet.tint : [sheet.tint?.r, sheet.tint?.g, sheet.tint?.b, sheet.tint?.a];
  if (offset.length !== 2 || !Number.isFinite(offset[0]) || !Number.isFinite(offset[1]) ||
      !Number.isFinite(scale) || scale <= 0 || typeof randomizeVisualPosition !== "boolean" ||
      sheet.tint !== undefined && !Array.isArray(sheet.tint) && !record(sheet.tint) ||
      channels.some(c => c !== undefined && !Number.isFinite(c))) {
    return gap(path, "invalid-transform");
  }
  const region = sheetCell(base, row * columns + graphicsVariation - 1, columns);
  return {path, filename, region, role: "body", scale, shift: [...offset], blend: "normal",
    tint: color(sheet.tint), renderLayer: "resource", randomizeVisualPosition};
}

function effectGaps(prototype, well, gaps) {
  const gap = (field, reason = "unsupported-effect") => { gaps.push({part: "effect", field, reason}); };
  if (prototype.stages_effect !== undefined) gap("stages_effect");
  const effects = prototype.stateless_visualisation;
  if (effects === undefined) return;
  if (!well || !Array.isArray(effects) || !effects.length) return gap("stateless_visualisation");
  // The observed body variation says nothing about the phase of each independent animation.
  for (const [i, effect] of effects.entries()) {
    const field = "stateless_visualisation[" + i + "]";
    const frames = effect?.animation?.frame_count;
    if (positive(frames) && frames > 1) gap(field + ".animation", "unverified-effect-phase");
    else gap(field);
  }
}

export function naturalPicture(prototype, state = {}, {wells = true} = {}) {
  const gaps = [];
  const fluid = fluidField(prototype);
  const layer = selectBody(prototype, state, gaps, fluid, wells);
  if (prototype?.type === "resource") effectGaps(prototype, fluid && wells, gaps);
  return {complete: !!layer && !gaps.length, layers: layer ? [layer] : [], gaps};
}
