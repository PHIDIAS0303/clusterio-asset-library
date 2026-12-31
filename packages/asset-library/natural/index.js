import {color, layerRole, sheetCell, sheetOf, specialEffect} from "../images/layers.js";

const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const uint = value => Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
const positive = value => uint(value) && value > 0;
const path = "stages.sheet";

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

// A single AnimationSheet has one row per richness stage and one column per graphics variation.
function selectBody(prototype, state, gaps) {
  const gap = (field, reason) => { gaps.push({part: "body", field, reason}); };
  if (!record(state) || Object.keys(state).some(key => key !== "amount" && key !== "graphicsVariation")) {
    return gap("state", "unsupported-state");
  }
  if (prototype?.type !== "resource") return gap("type", "unsupported-type");
  if (prototype.category === "basic-fluid") return gap("category", "unsupported-fluid-stage");
  const products = prototype.minable?.results;
  if (Array.isArray(products) && products.some(item => item?.type === "fluid")) {
    return gap("minable.results", "unsupported-fluid-stage");
  }
  if (prototype.infinite) return gap("infinite", "unsupported-infinite-resource");
  const {stage_counts: counts, stages, randomize_visual_position: randomizeVisualPosition = true} = prototype;
  const sheet = stages?.sheet;
  if (!record(stages) || Object.keys(stages).length !== 1 || !record(sheet) || sheet.layers !== undefined ||
      sheet.stripes !== undefined || sheet.filenames !== undefined || sheet.frame_sequence !== undefined ||
      (sheet.run_mode ?? "forward") !== "forward" || (sheet.repeat_count ?? 1) !== 1) {
    return gap("stages", "unsupported-layout");
  }
  const {frame_count: columns = 1, variation_count: rows, line_length = 0, filename, scale = 1} = sheet;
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

export function naturalPicture(prototype, state = {}) {
  const gaps = [];
  const layer = selectBody(prototype, state, gaps);
  if (prototype?.type === "resource") {
    for (const field of ["stages_effect", "stateless_visualisation"]) {
      if (prototype[field] !== undefined) gaps.push({part: "effect", field, reason: "unsupported-effect"});
    }
  }
  return {complete: !!layer && !gaps.length, layers: layer ? [layer] : [], gaps};
}
