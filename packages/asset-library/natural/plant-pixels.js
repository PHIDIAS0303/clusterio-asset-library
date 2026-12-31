import {elapsedGrowth} from "./plant-time.js";

// Work in normalized coordinates of the selected cell. A warp reaching its
// boundary must never borrow pixels from the next variation on the sheet.
const clamp = v => Math.min(1, Math.max(0, v));
// Only the initial deformation has a dead zone. The trunk and harvest
// offsets continue to track the remaining lifetime through maturity.
const initial = factor => clamp(1.111 * factor - 0.111);

// The atlas trims each color part independently before applying its offsets.
// The aligned rectangle, including transparent padding, is the shader's UV domain.
function bounds(bytes, width, height) {
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!bytes[4 * (y * width + x) + 3]) continue;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, y);
      bottom = y + 1;
    }
  }
  if (!right) return;
  left -= left % 4;
  top -= top % 4;
  right = Math.min(width, Math.ceil(right / 4) * 4);
  bottom = Math.min(height, Math.ceil(bottom / 4) * 4);
  return {left, top, width: right - left, height: bottom - top, stride: width, rows: height};
}

function texel({left, top, width, height, stride}, u, v, level) {
  if (level) {
    const step = 1 << level, w = Math.ceil(width / step);
    const x = u >= 1 ? w : Math.max(0, Math.floor(u * width / step));
    const y = v >= 1 ? Math.ceil(height / step) : Math.max(0, Math.floor(v * height / step));
    return 4 * (y * (w + 1) + x);
  }
  const x = left + Math.min(width - 1, Math.max(0, Math.floor(u * width)));
  const y = top + Math.min(height - 1, Math.max(0, Math.floor(v * height)));
  return 4 * (y * stride + x);
}

// Accumulate in row-major order before returning to bytes with ties to
// even. Regrouping the sum changes half-byte results in single precision.
const f = Math.fround;
const byteScale = f(1 / 255);
const unit = Float32Array.from({length: 256}, (_, value) => value * byteScale);

function mean(a, b, c, d) {
  return f(f(f(f(unit[a] + unit[b]) + unit[c]) + unit[d]) * (255 / 4));
}

// Generate lower levels only when a quad needs them. Average premultiplied
// color, but read the data channels of the deformation and reveal maps as-is.
function texture(data, box, kind = "mask") {
  const warp = kind === "warp";
  let {width, height, stride} = box;
  let start = box.top * stride + box.left;
  const levels = [warp ? warpBlocks(data, width, height) : data];
  let previous = levels[0];
  return level => {
    while (levels.length <= level) {
      const src = previous, premultiply = kind === "color" && levels.length === 1;
      const w = Math.ceil(width / 2), h = Math.ceil(height / 2);
      // UV 1 samples the replicated edge beyond the last block. Build that
      // column and row separately, filtering only along the other axis.
      const maxX = levels.length === 1 ? width - 1 : width;
      const maxY = levels.length === 1 ? height - 1 : height;
      const out = new Uint8ClampedArray((w + 1) * (h + 1) * 4);
      for (let y = 0; y <= h; y++) {
        const row = start + Math.min(2 * y, maxY) * stride;
        const dy = 2 * y < maxY ? stride * 4 : 0;
        for (let x = 0; x <= w; x++) {
          const a = (row + Math.min(2 * x, maxX)) * 4, b = a + (2 * x < maxX ? 4 : 0);
          const c = a + dy, d = b + dy;
          const dest = (y * (w + 1) + x) * 4;
          for (let k = 0; k < 4; k++) {
            const average = premultiply && k < 3 ?
              mean(Math.floor(src[a + k] * src[a + 3] / 255), Math.floor(src[b + k] * src[b + 3] / 255),
                Math.floor(src[c + k] * src[c + 3] / 255), Math.floor(src[d + k] * src[d + 3] / 255)) :
              mean(src[a + k], src[b + k], src[c + k], src[d + k]);
            // Quarter-size warp ramps round half up. At the preceding
            // level the clamped byte conversion rounds ties to even.
            out[dest + k] = warp && levels.length === 2 ? Math.round(average) : average;
          }
        }
      }
      // The next filter uses the average before the new block encoding.
      previous = out;
      levels.push(warp ? warpBlocks(new Uint8Array(out), w + 1, h + 1) : out);
      start = 0;
      stride = w + 1;
      width = w;
      height = h;
    }
    return levels[level];
  };
}

// A warp stores each channel separately in 4 × 4 blocks. Ramps with
// fixed endpoints give these eight interpolation weights in 256ths.
// Work in place on private padded bytes. The reveal masks and the
// color sheets do not use this encoding.
const weights = [0, 38, 74, 111, 147, 184, 220, 256];

function warpBlocks(data, width, height) {
  for (let y = 0; y < height; y += 4) {
    const endY = Math.min(y + 4, height);
    for (let x = 0; x < width; x += 4) {
      const endX = Math.min(x + 4, width);
      for (let channel = 0; channel < 2; channel++) {
        let min = 255, max = 0;
        for (let row = y; row < endY; row++) for (let col = x; col < endX; col++) {
          const value = data[4 * (width * row + col) + channel];
          min = Math.min(min, value);
          max = Math.max(max, value);
        }
        const range = max - min;
        if (range <= 7) continue;
        for (let row = y; row < endY; row++) for (let col = x; col < endX; col++) {
          const i = 4 * (width * row + col) + channel;
          const index = Math.round((7 * (data[i] - min) + 2) / range);
          data[i] = min + Math.floor(range * weights[index] / 256);
        }
      }
    }
  }
  return data;
}

// With a local origin this border becomes two texels, then one. A
// different texture-atlas origin can shift the quarter-level block grid.
const border = 4;

function warpTexture(data, {stride, rows}) {
  // Extend the edge before encoding. A block along the border has
  // different extrema than the block containing the last interior texel.
  const width = stride + 2 * border, height = rows + 2 * border;
  const padded = new Uint8Array(width * height * 4), words = new Uint32Array(padded.buffer);
  for (let row = 0; row < height; row++) {
    const i = Math.max(0, Math.min(row - border, rows - 1)) * stride * 4;
    const left = row * width + border, right = left + stride;
    padded.set(data.subarray(i, i + stride * 4), left * 4);
    words.fill(words[left], left - border, left);
    words.fill(words[right - 1], right, right + border);
  }
  return texture(padded, {left: 0, top: 0, width, height, stride: width}, "warp");
}

function warpTexel({left, top, width, height, stride}, u, v, level) {
  // A clamped UV of one can reach past the trimmed color box, but
  // never into another variation.
  const step = 1 << level;
  const w = Math.ceil((stride + 2 * border) / step) + (level ? 1 : 0);
  const x = Math.floor((border + left + clamp(u) * width) / step);
  const y = Math.floor((border + top + clamp(v) * height) / step);
  return 4 * (y * w + x);
}

function span(values, next, size, snap) {
  return snap ? Math.floor(values[next] * size) - Math.floor(values[0] * size) : (values[next] - values[0]) * size;
}

// Sampling footprint of the current 2 × 2 pixel group in source texels.
// Neutral stripes switch just past 0.5039 and 0.25195 scale. Use the
// same boundary for the unwarped and the deformed coordinates.
function levelFor(area) {
  return area >= 16 * 63 / 64 ? 2 : area >= 4 * 63 / 64 ? 1 : 0;
}

function mipLevel({width, height}, u, v, snap = false) {
  const x = span(u, 1, width, snap) ** 2 + span(v, 1, height, snap) ** 2;
  const y = span(u, 2, width, snap) ** 2 + span(v, 2, height, snap) ** 2;
  return levelFor(Math.max(x, y));
}

function layer({part, region, scale, shift}, extent = 1, width = region.width, height = region.height) {
  return {part, width, height, scale, shift: shift.map(offset => offset * extent), rgba: new Uint8Array(width * height * 4)};
}

function grayChannel(base, shade, gray, tint, opacity) {
  // Round each product independently before mixing. In particular, the
  // final conversion to a color byte rounds halfway cases to even.
  const mixed = f(f(unit[base] * f(1 - gray)) + f(shade * gray));
  const color = f(255 * tint * byteScale);
  const value = f(f(f(mixed * color) * opacity) * 255);
  return Math.round(value) - (value % 2 === 0.5 ? 1 : 0);
}

// The texture atlas premultiplies first, then the shader modulates those bytes.
// Return straight RGBA that retains the same front color on the next upload.
function pixel(rgba, i, source, src, tint, opacity, premultiplied, gray) {
  const alpha = source[src + 3], a = Math.round(alpha * opacity);
  if (!a) return;
  // Foliage fades towards one quarter of the sum of its premultiplied
  // color channels. This is separate from the change to its palette tint.
  let shade = 0;
  if (gray) {
    for (let k = 0; k < 3; k++) {
      const channel = source[src + k];
      shade = f(shade + unit[premultiplied ? channel : Math.floor(channel * alpha / 255)]);
    }
    shade *= 0.25;
  }
  for (let k = 0; k < 3; k++) {
    const channel = source[src + k];
    const base = premultiplied ? channel : Math.floor(channel * alpha / 255);
    const front = gray ? grayChannel(base, shade, gray, tint[k], opacity) : Math.round(base * tint[k] * opacity);
    rgba[i + k] = !premultiplied && !gray && tint[k] === 1 && opacity === 1 ? channel : Math.ceil(front * 255 / a);
  }
  rgba[i + 3] = a;
}

function plain(input, source, opacity, gray = 0) {
  const result = layer(input);
  const {rgba} = result;
  for (let i = 0; i < rgba.length; i += 4) {
    pixel(rgba, i, source, i, input.tint, opacity, false, gray);
  }
  return result;
}

function axis(size, extent, offset, scale, phase = 0) {
  if (size * extent <= 1) return {length: 1, start: 0.5, step: size, parity: 0};
  // Centered neutral ramps give the same 0.01 native-pixel inset at
  // different growth fractions. Apply it before converting to source UV.
  const origin = phase + 0.01 + (32 * offset / scale - size / 2) * extent;
  // Rasterize the two edges independently. A centered 467.2 × 408.8
  // rectangle spans 468 × 408 pixel centers. Its UV step is still continuous.
  // Include a center on the leading edge and exclude one on the far edge.
  const first = Math.ceil(origin - 0.5), length = Math.ceil(origin + size * extent - 0.5) - first;
  return {length, start: 0.5 + first - origin, step: 1 / extent, parity: first & 1};
}

function deformation({inputs, growth}, pixels, phase) {
  const {growthTicks, ticksUntilGrown} = growth;
  if (ticksUntilGrown <= 0) return;
  // Subtract the integer ticks before division. Subtracting fractions can
  // put an exact half-pixel on the wrong side of the coverage boundary.
  const extent = clamp((growthTicks - ticksUntilGrown + growthTicks / 10) / growthTicks);
  const first = levelFor(1 / (extent * extent));
  let stemBox, trunk, warp;
  if (pixels.has("trunk") && pixels.has("trunk_warp") && pixels.has("growth_warp")) {
    const {width, height} = inputs.find(i => i.part === "trunk").region;
    stemBox = bounds(pixels.get("trunk"), width, height);
    if (stemBox) {
      trunk = warpTexture(pixels.get("trunk_warp"), stemBox);
      // Both parts sample the same encoded variation with different UV bounds.
      warp = warpTexture(pixels.get("growth_warp"), stemBox)(first);
    }
  }
  // Effective exponents estimated from independent coordinate ramps.
  // Opposite red and green translations isolate the stem from the bend.
  const age = elapsedGrowth(growthTicks - ticksUntilGrown, growthTicks);
  // The stored fraction is elapsed growth. Subtract the single-precision
  // value from one only after unpacking it from 16 bits. This affects
  // partially revealed colors whose byte value lands close to a tie.
  const reveal = 1 - f(Math.round(age * 65535) / 65535);
  const linear = 2 * Math.pow(reveal, 2.546875);
  return {
    extent, phase, stemBox, trunk, first, warp, linear,
    horizontal: initial(linear),
    curve: initial(Math.pow(reveal, 4.06186)),
    threshold: reveal,
    moundOpacity: Math.floor(clamp(2 * (1 - age)) * 255) / 255,
  };
}

function growing(input, pixels, transform, gray) {
  const {extent, phase, stemBox, trunk, first, warp, linear, horizontal, curve, threshold} = transform;
  const {part, region, shift, scale, tint} = input;
  const leaves = part === "leaves", maskPart = leaves ? "harvest_alpha" : "trunk_alpha";
  if (!trunk || !pixels.has(maskPart) || (leaves && !pixels.has("harvest_warp"))) return;
  const box = leaves ? bounds(pixels.get(part), region.width, region.height) : stemBox;
  if (!box) return;
  const source = texture(pixels.get(part), box, "color"), alpha = texture(pixels.get(maskPart), box);
  const harvest = leaves && warpTexture(pixels.get("harvest_warp"), box);
  const ax = axis(region.width, extent, shift[0], scale, phase?.[0]);
  const ay = axis(region.height, extent, shift[1], scale, phase?.[1]);
  const target = layer(input, extent, ax.length, ay.length);
  const u = new Float64Array(4), v = new Float64Array(4), dx = new Float64Array(4), dy = new Float64Array(4);
  for (let y = -ay.parity; y < target.height; y += 2) {
    const top = ((y + ay.start) * ay.step - box.top) / box.height;
    if (top >= 1 || top + ay.step / box.height < 0) continue;
    for (let x = -ax.parity; x < target.width; x += 2) {
      const left = ((x + ax.start) * ax.step - box.left) / box.width;
      if (left >= 1 || left + ax.step / box.width < 0) continue;
      let draw = 0;
      for (let i = 0; i < 4; i++) {
        const a = left + (i & 1) * ax.step / box.width, b = top + (i >> 1) * ay.step / box.height;
        if (a >= 0 && a < 1 && b >= 0 && b < 1) draw |= 1 << i;
        const g = warpTexel(box, a, b, first);
        const bend = 1000 * (warp[g + 1] / 255 * curve) ** 2;
        dx[i] = (a - 0.3) * bend;
        dy[i] = (b - 0.8) * bend;
        u[i] = clamp(a + (warp[g] / 255 - 0.5) * horizontal + dx[i]);
        v[i] = clamp(b + dy[i]);
      }
      // The leaves follow the stem in normalized coordinates. Even when
      // rendering foliage, look up the trunk warp in the stem's own bounds.
      const level = mipLevel(stemBox, u, v), stem = trunk(level);
      for (let i = 0; i < 4; i++) {
        const t = warpTexel(stemBox, u[i], v[i], level);
        u[i] = clamp(u[i] + (stem[t] / 255 - 0.5) * linear + dx[i]);
        v[i] = clamp(v[i] - (stem[t + 1] / 255 - 0.5) * linear + dy[i]);
      }
      if (harvest) {
        const next = mipLevel(box, u, v), leaf = harvest(next);
        for (let i = 0; i < 4; i++) {
          const h = warpTexel(box, u[i], v[i], next);
          u[i] = clamp(u[i] + (leaf[h] / 255 - 0.5) * linear);
          v[i] = clamp(v[i] - (leaf[h + 1] / 255 - 0.5) * linear);
        }
      }
      // Foliage snaps to source texels before computing the final sampling
      // footprint. Neighboring groups can therefore select different levels.
      const reveal = mipLevel(box, u, v);
      const last = leaves ? mipLevel(box, u, v, true) : reveal;
      const mask = alpha(reveal), color = source(last);
      for (let i = 0; i < 4; i++) {
        const col = x + (i & 1), row = y + (i >> 1);
        if (!(draw & (1 << i)) || col < 0 || col >= target.width || row < 0 || row >= target.height) continue;
        const src = texel(box, u[i], v[i], last);
        // Both reveal maps use the red channel independently of PNG alpha.
        const coverage = reveal === last ? src : texel(box, u[i], v[i], reveal);
        // The cutoff applies to the source, before the reveal subtracts
        // alpha. Surviving pixels can therefore fade below the cutoff.
        const alphaByte = color[src + 3];
        if (alphaByte < 26) continue;
        const alphaLoss = f(f(threshold - unit[mask[coverage]]) * 100);
        const opacity = clamp(f(f(unit[alphaByte] - alphaLoss) / unit[alphaByte]));
        if (opacity) pixel(target.rgba, (row * target.width + col) * 4, color, src, tint, opacity, last > 0, gray);
      }
    }
  }
  return target;
}

export function paintPlant(picture, pixels, phase) {
  const {inputs, state} = picture;
  const transform = deformation(picture, pixels, phase);
  const layers = [];
  for (const input of inputs) {
    const data = pixels.get(input.part);
    if (!data) continue;
    if (input.part === "mound" && transform) layers.push(plain(input, data, transform.moundOpacity));
    if (input.part === "trunk" || input.part === "leaves") {
      // The retained color fraction is rounded first. Reusing the stage
      // fraction directly changes ties on a full 8-bit gradient.
      const gray = input.part === "leaves" ? 1 - f(1 - f(state.treeGrayStageIndex / 15)) : 0;
      const color = transform ? growing(input, pixels, transform, gray) : plain(input, data, 1, gray);
      if (color) layers.push(color);
    }
  }
  return layers;
}
