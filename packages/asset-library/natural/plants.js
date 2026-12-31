import {positive, record, selectFrame, singleSheet, uint} from "./sheet.js";
import {leafTint, paletteColor} from "./trees.js";

export const plantFields = ["graphicsVariation", "ticksUntilGrown", "treeStageIndex", "treeColorIndex", "treeGrayStageIndex"];
const stemMaps = ["growth_warp", "trunk_warp", "trunk_alpha"];
export const plantMaps = [...stemMaps, "harvest_warp", "harvest_alpha"];

// The mound is shared. Every other input comes from the same spatial variation.
export function plantInputPath(part, index) {
  if (part === "mound") return "growth_mounds[0]";
  const group = plantMaps.includes(part) ? "growth_variations" : "variations";
  return group + "[" + index + "]." + part;
}

export function plantParts(growing, leafy) {
  const parts = leafy ? ["trunk", "leaves"] : ["trunk"];
  return growing ? ["mound", ...parts, ...(leafy ? plantMaps : stemMaps)] : parts;
}

export function plantStage(index, frames) {
  if (positive(index) && index <= frames) return "leaves";
  if (index === frames + 1) return "leafless";
}

export function validGrowth(growth) {
  return record(growth) && Number.isSafeInteger(growth.growthTicks) && growth.growthTicks > 0 &&
    Number.isSafeInteger(growth.ticksUntilGrown) && growth.ticksUntilGrown <= growth.growthTicks &&
    growth.progressExponent === 1 && [1, 3].includes(growth.leafFrames);
}

// The variation is already a rectangle in every file. A new leaf stage switches
// files at the same rectangle. There is no horizontal strip of growth frames.
function leafSheet(sheet, stage) {
  if (!record(sheet) || sheet.filename !== undefined || !Array.isArray(sheet.filenames) ||
      sheet.filenames.length !== sheet.frame_count || sheet.line_length !== 1 || sheet.lines_per_file !== 1) return;
  const {filenames, ...cell} = sheet;
  return {...cell, filename: filenames[stage - 1], frame_count: 1};
}

function cell(sprite) {
  if (!sprite) return "missing-part";
  const {flags = []} = sprite;
  if (!singleSheet(sprite) || sprite.sheet !== undefined || sprite.sheets !== undefined ||
      (sprite.frame_count ?? 1) !== 1 || sprite.variation_count !== undefined || sprite.direction_count !== undefined ||
      ![0, 1].includes(sprite.line_length ?? 0)) return "unsupported-layout";
  if (sprite.tint !== undefined || sprite.generate_sdf || sprite.mipmap_count !== undefined ||
      !Array.isArray(flags) || flags.some(flag => !["mipmap", "not-compressed"].includes(flag))) {
    return "unsupported-effect";
  }
  return selectFrame(sprite, 0, 1);
}

export function aligned(a, b) {
  return a.region.width === b.region.width && a.region.height === b.region.height && a.scale === b.scale &&
    a.shift[0] === b.shift[0] && a.shift[1] === b.shift[1];
}

function sameMound(frame, sprite) {
  const other = cell(sprite);
  return typeof other !== "string" && other.filename === frame.filename && aligned(frame, other) &&
    other.region.left === frame.region.left && other.region.top === frame.region.top;
}

export function plantPicture(prototype, state = {}) {
  const inputs = [], gaps = [], excluded = [];
  let growth = null, observed = {};
  const result = () => ({state: observed, inputs, growth, gaps, excluded, complete: inputs.length > 0 && !gaps.length});
  const gap = (part, field, reason) => { gaps.push({part, field, reason}); };
  const reject = (field, reason) => { gap("plant", field, reason); return result(); };
  if (prototype?.type !== "plant") return reject("type", "unsupported-type");
  if (!record(state) || Object.keys(state).some(k => !plantFields.includes(k))) return reject("state", "unsupported-state");
  observed = {...state};

  // Mod scripts can attach the entire visible animation to an empty entity.
  // Neither its phase nor its glow can be recovered from the prototype.
  if (prototype.created_effect != null) {
    gap("effect", "created_effect", "unverified-script-effect");
    return result();
  }
  const {variations, growth_variations: maps, growth_mounds: mounds, growth_ticks: duration} = prototype;
  if (!Array.isArray(variations) || !variations.length || prototype.pictures !== undefined) {
    return reject("variations", "unsupported-layout");
  }
  const {graphicsVariation: v, ticksUntilGrown: left, treeStageIndex: stage, treeColorIndex: color, treeGrayStageIndex: gray} = state;
  if (!positive(v) || v > variations.length) {
    return reject("graphicsVariation", v == null ? "missing-graphics-variation" : "invalid-graphics-variation");
  }
  if (!Number.isSafeInteger(duration) || duration <= 0) return reject("growth_ticks", "invalid-growth");
  if (!Number.isSafeInteger(left) || left > duration) {
    return reject("ticksUntilGrown", left == null ? "missing-growth-time" : "invalid-growth-time");
  }

  const i = v - 1, choice = variations[i], path = "variations[" + i + "]";
  if (!record(choice)) return reject(path, "missing-part");
  const {leaves, shadow} = choice;
  const frames = leaves?.frame_count;
  if (![1, 3].includes(frames) || shadow?.frame_count !== frames + 1) return reject(path, "unsupported-layout");
  const young = left > 0;
  const map = Array.isArray(maps) && maps.length === variations.length ? maps[i] : null;
  const exponent = young ? map?.progress_exponent : 1;
  if (!Number.isFinite(exponent) || exponent <= 0) return reject("growth_variations", "invalid-growth");
  if (exponent !== 1) return reject("growth_variations[" + i + "].progress_exponent", "unsupported-growth");
  growth = {ticksUntilGrown: left, growthTicks: duration, progressExponent: exponent, leafFrames: frames};
  for (const field of ["stateless_visualisation_variations", "stateless_visualisation"]) {
    if (prototype[field] != null) gap("effect", field, "unsupported-effect");
  }
  for (const field of ["overlay", "underwater"]) {
    if (choice[field] != null) gap("effect", path + "." + field, "unsupported-effect");
  }
  for (const [key, reason] of [["normal", "normal-map"], ["shadow", "shadow"], ["water_reflection", "reflection"]]) {
    if (choice[key]) excluded.push({path: path + "." + key, reason});
  }

  let reference;
  function add(part, sprite, tint = undefined) {
    const field = plantInputPath(part, i);
    const frame = cell(sprite);
    if (typeof frame === "string") return gap(part, field, frame);
    const input = {part, path: field, ...frame, tint: tint ?? frame.tint};
    reference ??= input;
    if (!aligned(input, reference)) return gap(part, field, "invalid-geometry");
    inputs.push(input);
  }

  if (young) {
    // An index into non-identical mounds would need a separate observation.
    const first = Array.isArray(mounds) && cell(mounds[0]);
    if (!first || typeof first === "string" || !mounds.every(m => sameMound(first, m))) {
      gap("mound", "growth_mounds", "unsupported-layout");
    } else inputs.push({part: "mound", path: plantInputPath("mound", i), ...first});
  }
  add("trunk", choice.trunk);
  const foliage = plantStage(stage, frames);
  if (!foliage) gap("leaves", "treeStageIndex", stage == null ? "missing-tree-stage" : "invalid-tree-stage");
  else if (foliage === "leafless") excluded.push({path: path + ".leaves", reason: "leafless"});
  else {
    const base = paletteColor(prototype.colors, color, gap);
    if (!uint(gray) || gray > 15) gap("leaves", "treeGrayStageIndex", gray == null ? "missing-gray-stage" : "invalid-gray-stage");
    else if (base) add("leaves", leafSheet(leaves, stage), leafTint(base, gray));
  }
  if (young) {
    const prefix = "growth_variations[" + i + "].";
    for (const field of foliage === "leaves" ? plantMaps : stemMaps) add(field, map[field]);
    for (const field of ["shadow_warp", "shadow_alpha"]) {
      if (map[field] != null) excluded.push({path: prefix + field, reason: "shadow"});
    }
  }
  return result();
}
