// Small sheets with a separate cell for each input, including the maps.
export function plant(filename = "__paint__/plant.png", frames = 1, count = 1) {
  const variations = [], growth_variations = [], growth_mounds = [];
  for (let x = 0; x < count; x++) {
    const cell = y => ({filename, size: 1, x, y, scale: 0.5, shift: [0.25, -1]});
    const {filename: file, ...leaf} = cell(1);
    variations.push({
      trunk: {...cell(0), frame_count: 1},
      leaves: {...leaf, filenames: [file, ...Array.from({length: frames - 1}, (_, i) => "__paint__/stage-" + (i + 2) + ".png")],
        frame_count: frames, line_length: 1, lines_per_file: 1},
      normal: cell(8), shadow: {...cell(9), frame_count: frames + 1}, water_reflection: {pictures: cell(10)},
    });
    growth_variations.push({growth_warp: cell(2), trunk_warp: cell(3), harvest_warp: cell(4),
      trunk_alpha: cell(5), harvest_alpha: cell(6), shadow_warp: cell(11), shadow_alpha: cell(12), progress_exponent: 1});
    growth_mounds.push({filename, size: 1, y: 7, scale: 0.5});
  }
  return {type: "plant", colors: [[255, 255, 255], [0, 255, 0]], growth_ticks: 100,
    variations, growth_variations, growth_mounds};
}

export const age = (ticksUntilGrown, graphicsVariation = 1) => ({
  graphicsVariation, ticksUntilGrown, treeStageIndex: 1, treeColorIndex: 1, treeGrayStageIndex: 0,
});

export function plantPixels() {
  return Uint8Array.of(
    80, 42, 18, 255, 212, 212, 32, 255, // trunk and leaves
    128, 0, 0, 255, 128, 128, 0, 255, 128, 128, 0, 255, // neutral warps
    255, 255, 255, 255, 0, 0, 0, 255, // stem visible before the leaves
    48, 29, 6, 255, // mound
  );
}

// Encode the sampled coordinates in red and green. A separate, opaque blue
// band distinguishes positions when a synthetic cell is wider than 256.
export function plantCell(width, height, sample = (x, y) => [x % 256, y % 256, 32 + (x >> 8) * 64 + (y >> 8) * 16]) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a = 255] = sample(x, y);
      const p = (y * width + x) * 4;
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = a;
    }
  }
  return data;
}

// Two neighboring variations with varying opacity, deformation and source
// margins. Both reference the same small mound below the seven body rows.
export function plantGrid(filename) {
  const prototype = plant(filename, 1, 2);
  prototype.colors.push([233, 218, 224]);
  const w = 32, h = 24, width = w * 2, height = h * 7 + 6;
  for (const [v, {trunk, leaves}] of prototype.variations.entries()) {
    for (const input of [trunk, leaves, ...Object.values(prototype.growth_variations[v])]) {
      if (typeof input !== "object") continue;
      input.size = [w, h];
      input.x *= w;
      input.y *= h;
    }
    Object.assign(prototype.growth_mounds[v], {size: [8, 6], y: 7 * h});
  }
  const data = plantCell(width, height, (x, y) => {
    const u = x % w, v = y % h;
    switch (Math.floor(y / h)) {
      case 0: return [x * 4, v * 7, 36, u < 3 || u > 27 ? 0 : 255];
      case 1: return [40, 255 - 3 * x, v * 6, v < 15 ? 61 + 6 * u : 0];
      case 2: return [112 + u, v, 0];
      case 3: return [148 - u, 116 + v, 0];
      case 4: return [80 + 2 * u, 152 - v, 0];
      case 5: return [64 + v * 8, 0, 0];
      case 6: return [12 + u * 5, 0, 0];
      default: return [97, 68, 23, 183];
    }
  });
  return {prototype, width, height, data};
}
