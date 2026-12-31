import type {LayerStyle, Region} from "../pipes/index.js";

/** Observations for one deposit. Leave unknown observations out to see the corresponding gaps. */
export interface NaturalState {
  /** Remaining amount of this deposit, a positive uint32. */
  amount?: number | null;
  /** One-based LuaEntity.graphics_variation. */
  graphicsVariation?: number | null;
}

export interface NaturalLayer extends LayerStyle {
  readonly role: "body";
  readonly path: "stages.sheet" | "stages.layers[0]";
  readonly filename: string;
  readonly region: Region;
  readonly renderLayer: "resource";
  /** The prototype flag. The shift only contains the displacement declared by the sheet. */
  readonly randomizeVisualPosition: boolean;
}

type SelectionGap = "unsupported-type" | "unsupported-state" | "unsupported-layout" | "unsupported-effect"
  | "missing-graphics-variation" | "invalid-graphics-variation" | "missing-file" | "invalid-geometry" | "invalid-transform";

export type NaturalGapReason = SelectionGap | "missing-prototype" | "unsupported-fluid-stage" | "unsupported-infinite-resource"
  | "invalid-stage-counts" | "missing-amount" | "invalid-amount" | "unverified-effect-phase";

export interface NaturalPicture {
  /** All requested artwork was selected. Offline selection alone cannot check the original file. */
  readonly complete: boolean;
  readonly layers: readonly NaturalLayer[];
  readonly gaps: readonly {readonly part: "body" | "effect"; readonly field: string; readonly reason: NaturalGapReason}[];
}

/** Select a resource body without reading files or placing the deposit. Set wells to false for the original solids-only contract. */
export function naturalPicture(prototype: Readonly<Record<string, unknown>>, state?: NaturalState,
  options?: {wells?: boolean}): NaturalPicture;

/** Observations for one tree in the same pack as its prototype. */
export interface TreeState {
  /** One-based LuaEntity.graphics_variation. Required even for a single picture. */
  graphicsVariation?: number | null;
  /** One-based LuaEntity.tree_stage_index. Stage 4 is leafless for the layered Nauvis trees. */
  treeStageIndex?: number | null;
  /** One-based LuaEntity.tree_color_index into the prototype's colors. */
  treeColorIndex?: number | null;
  /** Zero-based LuaEntity.tree_gray_stage_index. Observed range 0 through 15. */
  treeGrayStageIndex?: number | null;
}

export interface TreeLayer extends Omit<LayerStyle, "tint"> {
  readonly role: "body";
  readonly part: "trunk" | "leaves" | "picture";
  readonly path: string;
  readonly filename: string;
  readonly region: Region;
  /** Null means the source cell is known but its final color is unresolved. */
  readonly tint: LayerStyle["tint"] | null;
}

export type TreeGapReason = SelectionGap | "missing-part" | "missing-tree-stage" | "invalid-tree-stage"
  | "missing-tree-color" | "invalid-tree-color" | "invalid-palette" | "missing-gray-stage" | "invalid-gray-stage"
  | "unverified-leaf-tint" | "unverified-gray-stage";

export interface TreePicture {
  /** Covers offline selection of static color artwork only. */
  readonly complete: boolean;
  readonly layers: readonly TreeLayer[];
  readonly gaps: readonly {
    readonly part: TreeLayer["part"] | "tree" | "effect";
    readonly field: string;
    readonly reason: TreeGapReason;
  }[];
  readonly excluded: readonly {readonly path: string; readonly reason: "shadow" | "normal-map" | "reflection" | "leafless"}[];
}

/** Select static tree source cells offline. Check gaps before using a partial picture. */
export function treePicture(prototype: Readonly<Record<string, unknown>>, state?: TreeState): TreePicture;
