import {positive, record, selectFrame, singleSheet, uint} from "./sheet.js";

export {treePicture} from "./trees.js";
export {plantPicture} from "./plants.js";
export {renderPlant} from "./growth.js";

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
  if (!record(stages) || Object.keys(stages).length !== 1 || !singleSheet(sheet)) {
    return gap("stages", "unsupported-layout");
  }
  const {frame_count: columns = 1, variation_count: rows = layered ? 1 : undefined, line_length = 0} = sheet;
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
  const frame = selectFrame(sheet, row * columns + graphicsVariation - 1, columns, rows);
  if (typeof frame === "string") return gap(path, frame);
  if (typeof randomizeVisualPosition !== "boolean") return gap(path, "invalid-transform");
  return {path, ...frame, renderLayer: "resource", randomizeVisualPosition};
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
