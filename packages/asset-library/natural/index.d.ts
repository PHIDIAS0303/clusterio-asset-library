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
  readonly path: "stages.sheet";
  readonly filename: string;
  readonly region: Region;
  readonly renderLayer: "resource";
  /** The prototype flag. The shift only contains the displacement declared by the sheet. */
  readonly randomizeVisualPosition: boolean;
}

export type NaturalGapReason = "missing-prototype" | "unsupported-type" | "unsupported-fluid-stage"
  | "unsupported-infinite-resource" | "unsupported-state" | "unsupported-layout" | "invalid-stage-counts"
  | "missing-amount" | "invalid-amount" | "missing-graphics-variation" | "invalid-graphics-variation"
  | "missing-file" | "invalid-geometry" | "invalid-transform" | "unsupported-effect";

export interface NaturalPicture {
  /** All requested artwork was selected. Offline selection alone cannot check the original file. */
  readonly complete: boolean;
  readonly layers: readonly NaturalLayer[];
  readonly gaps: readonly {readonly part: "body" | "effect"; readonly field: string; readonly reason: NaturalGapReason}[];
}

/** Select a finite solid resource from a resolved prototype without reading files or placing the deposit. */
export function naturalPicture(prototype: Readonly<Record<string, unknown>>, state?: NaturalState): NaturalPicture;
