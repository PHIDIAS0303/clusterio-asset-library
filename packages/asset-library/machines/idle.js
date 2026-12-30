import {positive, still} from "./frames.js";

const cardinal = Object.freeze([0, 4, 8, 12]);
export const foldedDirections = Object.freeze([0, 2, 4, 6, 8, 10, 12, 14]);
export const headings = ["north", "north_east", "east", "south_east", "south", "south_west", "west", "north_west"];

// Only named folded poses. A RotatedAnimation sheet needs a different selector.
export function machineDirections(prototype) {
  if (prototype?.type === "ammo-turret") {
    const base = prototype.graphics_set?.base_visualisation?.animation;
    if (headings.some((key, i) => i % 2 && (Object.hasOwn(prototype.folded_animation ?? {}, key) ||
        Object.hasOwn(base ?? {}, key)))) return foldedDirections;
  }
  return cardinal;
}

export function foldedTurret({prototype, set, root, visit, exclude, gap, options}) {
  if (options.active) return gap("attacking_animation", "unsupported-artwork");
  for (const key of ["preparing_animation", "prepared_animation", "starting_attack_animation", "attacking_animation",
    "ending_attack_animation", "folding_animation", "resource_indicator_animation"]) {
    if (Object.hasOwn(prototype, key)) exclude(key, "activity");
  }
  const parked = {frame: 0, exactDirection: true};
  const path = root + ".base_visualisation.animation";
  if (set.base_visualisation?.animation) visit(set.base_visualisation.animation, path, parked);
  else gap(path, "missing-body");
  const effect = prototype.special_effect;
  const uncharged = effect?.type === "mask-by-circle" && effect.min_radius === 0;
  if (prototype.folded_animation) visit(prototype.folded_animation, "folded_animation", {...parked, uncharged});
  else gap("folded_animation", "missing-body");
}

// The five cells describe connection states, not animation time. The isolated
// coolant and plasma sockets use cells zero and one respectively.
function socket(plasma) {
  return sprite => {
    if (sprite.frame_count !== 5) return;
    return {sprite: {...still(sprite).sprite, frame_count: 5}, frame: plasma ? 1 : 0};
  };
}

export function disconnectedReactor({prototype, set, side, root, options, visit, gap, exclude}, ports) {
  const path = root + ".connections_graphics";
  const entries = set.connections_graphics, mapping = set.direction_to_connections_graphics?.[side];
  const links = prototype.neighbour_connectable?.connections;
  if (!options.fusionDisconnected || options.flipped || options.active || !ports.length || ports.some(p => p.state !== "open")) {
    return gap(path, "unsupported-connection");
  }
  if (!set.structure) gap(root + ".structure", "missing-body");
  if (!Array.isArray(entries) || !entries.length || !Array.isArray(links) || links.length !== entries.length ||
      !Array.isArray(mapping) || mapping.length !== links.length || new Set(mapping).size !== links.length ||
      !set.plasma_category || typeof set.plasma_category !== "string") return gap(path, "invalid-connection");
  for (const [i, index] of mapping.entries()) {
    const category = links[i]?.category;
    if (!positive(index) || index > entries.length || !category || typeof category !== "string") {
      return gap(path, "invalid-connection");
    }
    const entry = entries[index - 1], at = path + "[" + (index - 1) + "]";
    if (!entry?.pictures) return gap(at + ".pictures", "missing-body");
    visit(entry.pictures, at + ".pictures", {pick: socket(category === set.plasma_category)});
    for (const key of ["working_light_pictures", "fusion_effect_uv_map"]) {
      if (Object.hasOwn(entry, key)) exclude(at + "." + key, "activity");
    }
  }
}
