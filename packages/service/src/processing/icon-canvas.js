import {maxIconSide} from "@solarcloud7/clusterio-asset-library/offline";

export const validBounds = (box, {width, height}) => box === null ||
  box && [box.left, box.top, box.right, box.bottom].every(Number.isSafeInteger)
    && 0 <= box.left && box.left < box.right && box.right <= width
    && 0 <= box.top && box.top < box.bottom && box.bottom <= height;

// Exclusive right and bottom. Transparent RGB and empty, tinted-out layers
// contribute nothing to the canvas, even if their declared shifts are large.
export function visibleBounds({width, height, data}) {
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!data[4 * (y * width + x) + 3]) continue;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, y);
      bottom = y + 1;
    }
  }
  return right ? {left, top, right, bottom} : null;
}

// Factorio can draw outside the nominal square. Preserve that square and
// every visible pixel, centering the shorter extent without resampling.
export async function nativeCanvas(size, layers, bounds) {
  let x0 = 0, y0 = 0, x1 = size, y1 = size;
  for (const {image, left, top} of layers) {
    if (left >= 0 && top >= 0 && left + image.width <= size && top + image.height <= size) continue;
    const box = await bounds(image);
    if (!box) continue;
    x0 = Math.min(x0, left + box.left);
    y0 = Math.min(y0, top + box.top);
    x1 = Math.max(x1, left + box.right);
    y1 = Math.max(y1, top + box.bottom);
  }
  const side = Math.max(x1 - x0, y1 - y0);
  if (side === size) return {size, layers};
  if (!Number.isSafeInteger(side) || side > maxIconSide) return undefined;
  const dx = Math.floor((side - (x1 - x0)) / 2) - x0;
  const dy = Math.floor((side - (y1 - y0)) / 2) - y0;
  return {size: side, layers: layers.map(layer => ({...layer, left: layer.left + dx, top: layer.top + dy}))};
}
