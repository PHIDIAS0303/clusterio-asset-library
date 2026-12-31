import {color, layerRole, sheetCell, sheetOf, specialEffect} from "../images/layers.js";

export const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
export const uint = value => Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
export const positive = value => uint(value) && value > 0;

export function singleSheet(sheet) {
  return record(sheet) && sheet.layers === undefined && sheet.stripes === undefined && sheet.filenames === undefined &&
    sheet.frame_sequence === undefined && (sheet.run_mode ?? "forward") === "forward" && (sheet.repeat_count ?? 1) === 1;
}

// The caller determines which cell exists. Keep the original geometry and validate every declared row.
export function selectFrame(sheet, index, columns, rows = 1) {
  const {filename, scale = 1} = sheet;
  if (typeof filename !== "string" || !filename) return "missing-file";
  if (layerRole(sheet) !== "body" || specialEffect(sheet, "body") || sheet.apply_runtime_tint || sheet.tint_as_overlay) {
    return "unsupported-effect";
  }
  const base = sheetOf(sheet), {width, height, x, y} = base;
  const [w, h] = Array.isArray(sheet.size) ? sheet.size : [sheet.size, sheet.size];
  if (![width, height].every(positive) || !uint(x) || !uint(y) ||
      sheet.size !== undefined && (w !== width || h !== height) ||
      !Number.isSafeInteger(x + columns * width) || !Number.isSafeInteger(y + rows * height)) {
    return "invalid-geometry";
  }
  const {shift = [0, 0]} = sheet;
  const offset = Array.isArray(shift) ? shift : [shift?.x, shift?.y];
  const channels = Array.isArray(sheet.tint) ? sheet.tint : [sheet.tint?.r, sheet.tint?.g, sheet.tint?.b, sheet.tint?.a];
  if (offset.length !== 2 || !Number.isFinite(offset[0]) || !Number.isFinite(offset[1]) ||
      !Number.isFinite(scale) || scale <= 0 ||
      sheet.tint !== undefined && !Array.isArray(sheet.tint) && !record(sheet.tint) ||
      channels.some(c => c !== undefined && !Number.isFinite(c))) {
    return "invalid-transform";
  }
  const region = sheetCell(base, index, columns);
  return {filename, region, role: "body", scale, shift: [...offset], blend: "normal",
    tint: color(sheet.tint)};
}
