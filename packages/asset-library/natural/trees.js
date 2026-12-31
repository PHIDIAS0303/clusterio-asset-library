import {color as rgba} from "../images/layers.js";
import {positive, record, selectFrame, singleSheet, uint} from "./sheet.js";

const observations = new Set(["graphicsVariation", "treeStageIndex", "treeColorIndex", "treeGrayStageIndex"]);

function frameProblem(sprite, count) {
  if (sprite == null) return "missing-part";
  const {frame_count: frames = 1, line_length: columns = 0, flags = []} = sprite;
  if (!singleSheet(sprite) || sprite.sheet !== undefined || sprite.sheets !== undefined || frames !== count ||
      sprite.variation_count !== undefined || sprite.direction_count !== undefined ||
      columns !== 0 && columns !== count) {
    return "unsupported-layout";
  }
  if (!Array.isArray(flags) || flags.includes("shadow") || flags.includes("normal-map")) return "unsupported-effect";
}

// Nauvis leaf color is an HSV adjustment, including a round trip at gray
// stage zero. Preserve single precision through the conversion: flooring a
// channel after converting in double precision can select a different byte.
export function leafTint(rgba, gray) {
  const f = Math.fround;
  const [r, g, b] = rgba.map(f);
  const v = Math.max(r, g, b), delta = f(v - Math.min(r, g, b));
  if (!delta) return rgba;
  const sector = v === r ? f(f(g - b) / delta) : v === g ? f(2 + f(f(b - r) / delta)) : f(4 + f(f(r - g) / delta));
  const degrees = f(sector * 60);
  const hue = degrees < 0 ? f(degrees + 360) : degrees;
  const stage = f(gray / 15);
  // Follow the short arc to 44 degrees, wrapping through red for violet leaves.
  const target = hue > 44 + 180 ? 44 + 360 : 44;
  // Round each weighted hue before summing. The order affects byte boundaries.
  const degreesAtStage = f(f(hue * f(1 - stage)) + f(target * stage));
  // Wrap before dividing. Rounding the sector for 404 degrees loses
  // precision compared with 44 degrees and can lower green by a byte.
  const h = f((degreesAtStage % 360) / 60);
  const s = f(f(delta / v) * f(1 - stage / 2));
  const i = Math.floor(h), fraction = f(h - i);
  const p = f(v * f(1 - s));
  const q = f(v * f(1 - f(s * fraction)));
  const t = f(v * f(1 - f(s * f(1 - fraction))));
  const result = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6];
  return [...result.map(c => Math.floor(f(c * 255)) / 255), 1];
}

export function paletteColor(colors, index, gap) {
  if (!Array.isArray(colors) || !colors.length) return gap("leaves", "colors", "invalid-palette");
  if (!positive(index) || index > colors.length) {
    return gap("leaves", "treeColorIndex", index == null ? "missing-tree-color" : "invalid-tree-color");
  }
  const field = "colors[" + (index - 1) + "]";
  const entry = colors[index - 1];
  const [r, g, b, a] = Array.isArray(entry) ? entry : [entry?.r, entry?.g, entry?.b, entry?.a];
  if (![r, g, b, a === undefined ? 1 : a].every(c => Number.isFinite(c) && c >= 0 && c <= 255)) {
    return gap("leaves", field, "invalid-palette");
  }
  const tint = rgba(entry);
  if (tint[3] !== 1) return gap("leaves", field, "unverified-leaf-tint");
  return tint;
}

// Source rectangles for a stationary tree on dry land. Neither the normal map nor the
// shadow is color artwork. The shadow's frame count still defines the last, leafless stage.
export function treePicture(prototype, state = {}) {
  const layers = [], gaps = [], excluded = [];
  const result = () => ({complete: layers.length > 0 && !gaps.length, layers, gaps, excluded});
  const gap = (part, field, reason) => { gaps.push({part, field, reason}); };
  const reject = (field, reason) => { gap("tree", field, reason); return result(); };
  if (prototype?.type !== "tree") return reject("type", "unsupported-type");
  if (!record(state) || Object.keys(state).some(key => !observations.has(key))) return reject("state", "unsupported-state");

  const {variations, pictures, colors} = prototype;
  const layered = variations !== undefined;
  const choices = layered ? variations : pictures;
  if (!Array.isArray(choices) || !choices.length || layered && pictures !== undefined) {
    return reject(layered ? "variations" : "pictures", "unsupported-layout");
  }
  const {graphicsVariation, treeStageIndex: stage, treeColorIndex: color, treeGrayStageIndex: gray} = state;
  if (!positive(graphicsVariation) || graphicsVariation > choices.length) {
    return reject("graphicsVariation", graphicsVariation == null ? "missing-graphics-variation" : "invalid-graphics-variation");
  }
  const index = graphicsVariation - 1;
  const choice = choices[index];
  const path = (layered ? "variations[" : "pictures[") + index + "]";
  if (!record(choice)) return reject(path, "missing-part");

  function select(part, field, sprite, cell = 0, count = 1, tint = null) {
    const problem = frameProblem(sprite, count);
    if (problem) return gap(part, field, problem);
    // Only a consistent layout can establish that the last stage has no leaf cell.
    if (part === "leaves" && cell === count) {
      excluded.push({path: field, reason: "leafless"});
      return;
    }
    const frame = selectFrame(sprite, cell, count);
    if (typeof frame === "string") return gap(part, field, frame);
    // Keep the source cell usable for inspection without advertising a guess as its final color.
    layers.push({part, path: field, ...frame, tint: part === "leaves" ? tint : frame.tint});
  }

  for (const field of ["stateless_visualisation_variations", "stateless_visualisation"]) {
    if (prototype[field] !== undefined) gap("effect", field, "unsupported-effect");
  }
  if (!layered) {
    // Direct sprite lists have neither a palette nor a choice of leaf stages.
    if (stage != null && stage !== 1) gap("picture", "treeStageIndex", "invalid-tree-stage");
    if (color != null && color !== 1) gap("picture", "treeColorIndex", "invalid-tree-color");
    if (gray != null && gray !== 0) gap("picture", "treeGrayStageIndex", "invalid-gray-stage");
    if (colors !== undefined) gap("picture", "colors", "unsupported-layout");
    select("picture", path, choice);
    return result();
  }

  for (const [field, reason] of [["shadow", "shadow"], ["normal", "normal-map"], ["water_reflection", "reflection"]]) {
    if (choice[field] !== undefined) excluded.push({path: path + "." + field, reason});
  }
  for (const field of ["overlay", "underwater"]) {
    if (choice[field] !== undefined) gap("effect", path + "." + field, "unsupported-effect");
  }
  select("trunk", path + ".trunk", choice.trunk);

  // Only the Nauvis layout with three leaf cells and a fourth, bare stage is supported.
  const stages = choice.shadow?.frame_count;
  if (stages !== 4) return reject(path + ".shadow.frame_count", "unsupported-layout");
  if (!positive(stage) || stage > stages) {
    gap("leaves", "treeStageIndex", stage == null ? "missing-tree-stage" : "invalid-tree-stage");
    return result();
  }
  let tint = null;
  if (stage < stages) {
    const base = paletteColor(colors, color, gap);
    if (!uint(gray) || gray > 15) {
      gap("leaves", "treeGrayStageIndex", gray == null ? "missing-gray-stage" : "invalid-gray-stage");
    } else if (choice.leaves?.tint !== undefined) {
      gap("leaves", path + ".leaves.tint", "unverified-leaf-tint");
    } else if (base) tint = leafTint(base, gray);
  }
  select("leaves", path + ".leaves", choice.leaves, stage - 1, stages - 1, tint);
  return result();
}
