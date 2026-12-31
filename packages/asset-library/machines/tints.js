// Factorio's words for a color that the game gives to a part. "none" is left out, because then there is no such color.
export const recipeTints = Object.freeze(["primary", "secondary", "tertiary", "quaternary"]);
export const applyTints = Object.freeze(["resource-color", "input-fluid-base-color", "input-fluid-flow-color", "status", "visual-state-color"]);

const named = value => value === "none" ? undefined : value;
const known = (value, list) => value === undefined || list.includes(value);

// Both pixels are premultiplied. Force alpha attenuates the background without dimming the mask RGB again.
export function blendForceMask(background, mask, forceColor) {
  const alpha = mask[3] * forceColor[3];
  const channel = i => Math.min(1, mask[i] * forceColor[i] + background[i] * (1 - alpha));
  return [channel(0), channel(1), channel(2), alpha + background[3] * (1 - alpha)];
}

// Returns which color each kind of tint uses, or undefined if a word isn't known. A recipe's color has precedence.
export function tints({recipe, apply, module}) {
  const recipeTint = named(recipe), moduleTint = named(module), applyTint = recipeTint ? undefined : named(apply);
  if (known(recipeTint, recipeTints) && known(moduleTint, recipeTints) && known(applyTint, applyTints)) return {recipeTint, applyTint, moduleTint};
}
