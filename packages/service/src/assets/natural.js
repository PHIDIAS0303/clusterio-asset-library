import {naturalPicture} from "@solarcloud7/clusterio-asset-library/natural";
import {accept} from "../refusal.js";
import {sheet} from "./machines.js";
import {validName, validateBatch} from "./selection.js";
import {own} from "./sprites.js";

function picture(pack, {type, name, state = {}}, options) {
  accept(type === "resource" && validName(name), "Expected a resource name");
  accept(state && typeof state === "object" && !Array.isArray(state) && Object.entries(state).every(([key, value]) =>
    (key === "amount" || key === "graphicsVariation") && (value == null || Number.isFinite(value))), "Invalid resource state");

  const prototype = own(pack.prototypes.resource, name);
  if (!prototype) return {type, name, state, complete: false, layers: [],
    gaps: [{part: "body", field: "name", reason: "missing-prototype"}]};
  const {layers, gaps, complete} = naturalPicture(prototype, state, options);
  const resolved = [];
  for (const layer of layers) {
    const source = sheet(pack, layer);
    if (typeof source === "string") gaps.push({part: "body", field: layer.path, reason: source});
    else resolved.push({...layer, source});
  }
  return {type, name, state, complete: complete && !gaps.length, layers: resolved, gaps};
}

// Match repeated names by observed state as well. No image processing until a caller asks for pixels.
export function naturalPictures(pack, queries, options) {
  validateBatch(queries);
  for (const query of queries) {
    accept(query && typeof query === "object" && !Array.isArray(query) &&
      Object.keys(query).every(key => ["type", "name", "state"].includes(key)), "Invalid natural picture query");
  }
  return {revision: pack.revision, rows: queries.map(query => picture(pack, query, options))};
}
