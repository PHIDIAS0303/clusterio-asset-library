import {aligned, plantFields, plantMaps, plantParts, validGrowth} from "../natural/plants.js";
import {positive, record, uint} from "../natural/sheet.js";
import {sha} from "./transport.js";

const text = value => typeof value === "string" && value.length > 0;
const parts = plantParts(true, true);

export function validPlantQuery(query) {
  if (!record(query) || query.type !== "plant" || !text(query.name) ||
      Object.keys(query).some(key => !["type", "name", "state"].includes(key))) return false;
  const {state = {}} = query;
  return record(state) && Object.entries(state).every(([key, value]) =>
    plantFields.includes(key) && (value == null || Number.isFinite(value)));
}

function validInput(input, index) {
  const {source, region, part, path, shift, scale, tint} = input;
  const expected = part === "mound" ? "growth_mounds[0]" :
    (plantMaps.includes(part) ? "growth_variations[" : "variations[") + index + "]." + part;
  return path === expected && text(input.filename) && input.filename === source?.path && sha(source.sha256) &&
    [source.size, source.width, source.height].every(positive) && source.width <= 16384 && source.height <= 16384 &&
    source.width * source.height <= 8192 ** 2 && record(region) && Object.keys(region).length === 4 &&
    uint(region.left) && uint(region.top) && positive(region.width) && positive(region.height) &&
    region.left + region.width <= source.width && region.top + region.height <= source.height &&
    input.role === "body" && input.blend === "normal" && Number.isFinite(scale) && scale > 0 &&
    Array.isArray(shift) && shift.length === 2 && shift.every(Number.isFinite) &&
    Array.isArray(tint) && tint.length === 4 && tint.every(c => Number.isFinite(c) && c >= 0 && c <= 1) &&
    (part === "leaves" ? tint[3] === 1 : tint.every(c => c === 1));
}

// Never treat a missing opacity or warp map as a request for mature art.
export function plantAnswer(row, query, originals) {
  const {state, inputs, growth, gaps, excluded, complete} = row;
  if (row.type !== "plant" || !record(state) || Object.keys(state).some(k => !plantFields.includes(k)) ||
      plantFields.some(k => state[k] !== query.state?.[k]) || !Array.isArray(inputs) || !Array.isArray(gaps) ||
      !Array.isArray(excluded) || complete !== (gaps.length === 0) ||
      !gaps.every(g => (parts.includes(g?.part) || g?.part === "plant" || g?.part === "effect") && text(g.field) && text(g.reason)) ||
      !excluded.every(e => text(e?.path) && ["normal-map", "shadow", "reflection", "leafless"].includes(e.reason))) return false;
  if (growth === null) return !complete && !inputs.length;
  const {graphicsVariation, ticksUntilGrown: left, treeStageIndex: stage, treeColorIndex: color, treeGrayStageIndex: gray} = state;
  if (!validGrowth(growth) || !positive(graphicsVariation) || growth.ticksUntilGrown !== left) return false;
  const leafy = positive(stage) && stage <= growth.leafFrames;
  const bare = stage === growth.leafFrames + 1;
  if (bare !== excluded.some(e => e.reason === "leafless") || complete && !leafy && !bare) return false;
  const wanted = plantParts(left > 0, leafy);
  if (complete && inputs.length !== wanted.length) return false;
  let previous = -1, cell;
  for (const input of inputs) {
    const order = wanted.indexOf(input?.part);
    if (order <= previous || !validInput(input, graphicsVariation - 1)) return false;
    previous = order;
    const {source} = input, known = originals.get(source.path);
    if (known && (known.sha256 !== source.sha256 || known.size !== source.size ||
        known.width !== source.width || known.height !== source.height)) return false;
    originals.set(source.path, source);
    if (input.part === "leaves" && !(positive(color) && uint(gray) && gray <= 15)) return false;
    if (input.part !== "mound") {
      if (cell && !aligned(input, cell)) return false;
      cell = input;
    }
  }
  return true;
}
