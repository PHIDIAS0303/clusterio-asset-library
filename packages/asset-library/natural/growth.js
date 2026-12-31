import {paintPlant} from "./plant-pixels.js";
import {plantInputPath, plantMaps, plantParts, plantStage, validGrowth} from "./plants.js";
import {positive} from "./sheet.js";

function rgba(data, width, height) {
  // A texture cache can live in a different frame with its own constructors.
  if (!ArrayBuffer.isView(data) || data.byteLength !== 4 * width * height) return false;
  const type = Object.prototype.toString.call(data);
  return type === "[object Uint8Array]" || type === "[object Uint8ClampedArray]";
}

function visible(rgba) {
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i]) return true;
  return false;
}

// Read one sheet once per picture, even when several maps use the same file.
function offlineReader(sources) {
  const files = new Map();
  async function read(filename) {
    const image = await sources.getTexture(filename);
    if (!image) return;
    return {width: image.width, height: image.height, data: await image.toRGBA()};
  }
  return async ({filename, region}) => {
    if (!files.has(filename)) files.set(filename, read(filename));
    const file = await files.get(filename);
    if (!file) return;
    const {left, top, width, height} = region;
    if (left + width > file.width || top + height > file.height || !rgba(file.data, file.width, file.height)) return null;
    const pixels = new Uint8Array(4 * width * height);
    for (let y = 0; y < height; y++) {
      const offset = ((top + y) * file.width + left) * 4;
      pixels.set(file.data.subarray(offset, offset + 4 * width), 4 * width * y);
    }
    return pixels;
  };
}

async function cells(picture, sources) {
  const {inputs, revision} = picture;
  if (revision !== undefined) {
    if (revision !== sources?.revision || typeof sources.batch !== "function") {
      throw new TypeError("Use the service snapshot for this plant revision");
    }
    const rows = await sources.batch(inputs.map(({source, region}) =>
      ({kind: "region", path: source.path, sha256: source.sha256, region, sourcePixels: true})));
    return Promise.all(rows.map(row => row.layers[0]?.image.toRGBA()));
  }
  const read = typeof sources === "function" ? sources : offlineReader(sources);
  return Promise.all(inputs.map(input => read(input)));
}

// The same straight-alpha crops feed the renderer from a local reader, a
// browser's own texture cache or the service's revision-pinned region API.
export async function renderPlant(picture, sources) {
  const {inputs, growth} = picture;
  const gaps = [...picture.gaps];
  if (!validGrowth(growth)) {
    if (!gaps.length) gaps.push({part: "plant", field: "growth", reason: "invalid-growth"});
    return {complete: false, layers: [], gaps};
  }
  if (picture.complete) {
    const leafy = !picture.excluded.some(e => e.reason === "leafless");
    const required = plantParts(growth.ticksUntilGrown > 0, leafy);
    for (const part of required) {
      if (!inputs.some(i => i.part === part)) gaps.push({part, field: "inputs", reason: "missing-part"});
    }
    if (inputs.length !== required.length || inputs.some((input, i) => input.part !== required[i])) {
      if (!gaps.length) gaps.push({part: "plant", field: "inputs", reason: "unsupported-layout"});
      return {complete: false, layers: [], gaps};
    }
    // A serialized selection must still describe the observation being drawn.
    const {ticksUntilGrown, treeStageIndex, graphicsVariation: variation, treeColorIndex: color} = picture.state ?? {};
    if (ticksUntilGrown !== growth.ticksUntilGrown) {
      gaps.push({part: "plant", field: "ticksUntilGrown", reason: ticksUntilGrown == null ? "missing-growth-time" : "invalid-growth-time"});
    }
    if (plantStage(treeStageIndex, growth.leafFrames) !== (leafy ? "leaves" : "leafless")) {
      gaps.push({part: "leaves", field: "treeStageIndex", reason: treeStageIndex == null ? "missing-tree-stage" : "invalid-tree-stage"});
    }
    if (!positive(variation) || inputs.some(i => i.path !== plantInputPath(i.part, variation - 1))) {
      gaps.push({part: "plant", field: "graphicsVariation",
        reason: variation == null ? "missing-graphics-variation" : "invalid-graphics-variation"});
    }
    if (leafy && !positive(color)) {
      gaps.push({part: "leaves", field: "treeColorIndex", reason: color == null ? "missing-tree-color" : "invalid-tree-color"});
    }
    if (gaps.length) return {complete: false, layers: [], gaps};
  }
  if (!inputs.length) return {complete: false, layers: [], gaps};
  const gray = picture.state?.treeGrayStageIndex;
  if (inputs.some(i => i.part === "leaves") && (!Number.isInteger(gray) || gray < 0 || gray > 15)) {
    gaps.push({part: "leaves", field: "treeGrayStageIndex", reason: gray == null ? "missing-gray-stage" : "invalid-gray-stage"});
    return {complete: false, layers: [], gaps};
  }
  const bytes = await cells(picture, sources);
  const pixels = new Map();
  for (const [i, input] of inputs.entries()) {
    const {width, height} = input.region;
    if (!rgba(bytes[i], width, height)) {
      gaps.push({part: input.part, field: input.path, reason: bytes[i] === undefined ? "missing-file" : "invalid-geometry"});
    } else {
      // Color sources must contain artwork even when the current age hides
      // them. The warp and reveal channels are data, independent of alpha.
      if (!plantMaps.includes(input.part) && !visible(bytes[i])) {
        gaps.push({part: input.part, field: input.path, reason: "empty-artwork"});
      }
      pixels.set(input.part, bytes[i]);
    }
  }
  const layers = paintPlant(picture, pixels);
  if (!gaps.length && !layers.some(l => visible(l.rgba))) {
    gaps.push({part: "plant", field: "layers", reason: "empty-artwork"});
  }
  return {complete: picture.complete && !gaps.length, layers, gaps};
}
