import {naturalPicture, plantPicture, treePicture} from "@solarcloud7/clusterio-asset-library/natural";
import {accept} from "../refusal.js";
import {sheet} from "./machines.js";
import {validName, validateBatch} from "./selection.js";
import {own} from "./sprites.js";

const resourceFields = ["amount", "graphicsVariation"];
const treeFields = ["graphicsVariation", "treeStageIndex", "treeColorIndex", "treeGrayStageIndex"];
const plantFields = [...treeFields, "ticksUntilGrown"];

function picture(pack, {type, name, state = {}}, select) {
  const prototype = own(pack.prototypes[type], name);
  const key = type === "plant" ? "inputs" : "layers";
  if (!prototype) return {type, name, state, complete: false, [key]: [],
    gaps: [{part: type === "resource" ? "body" : type, field: "name", reason: "missing-prototype"}],
    ...(type !== "resource" && {excluded: []}), ...(type === "plant" && {growth: null})};

  const selection = select(prototype, state);
  const {gaps} = selection, bound = [];
  for (const layer of selection[key]) {
    const source = sheet(pack, layer);
    if (typeof source === "string") gaps.push({part: layer.part ?? "body", field: layer.path, reason: source});
    else bound.push({...layer, source});
  }
  return {type, name, state, ...selection, complete: selection.complete && !gaps.length, [key]: bound};
}

// Match repeated names by observed state. No image processing until a caller asks for pixels.
function pictures(pack, queries, type, fields, select) {
  validateBatch(queries);
  for (const query of queries) {
    accept(query && typeof query === "object" && !Array.isArray(query) &&
      Object.keys(query).every(key => ["type", "name", "state"].includes(key)), "Invalid natural picture query");
    accept(query.type === type && validName(query.name), "Expected a " + type + " name");
    const {state = {}} = query;
    accept(state && typeof state === "object" && !Array.isArray(state) && Object.entries(state).every(([key, value]) =>
      fields.includes(key) && (value == null || Number.isFinite(value))), "Invalid " + type + " state");
  }
  return {revision: pack.revision, rows: queries.map(query => picture(pack, query, select))};
}

export function naturalPictures(pack, queries, options) {
  return pictures(pack, queries, "resource", resourceFields, (prototype, state) => naturalPicture(prototype, state, options));
}

export function treePictures(pack, queries) {
  return pictures(pack, queries, "tree", treeFields, treePicture);
}

export function plantPictures(pack, queries) {
  return pictures(pack, queries, "plant", plantFields, plantPicture);
}
