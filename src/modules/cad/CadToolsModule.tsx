import React from "react";
import { GeometryToolbar } from "../../components/GeometryToolbar";
import type { CompassState, PrimaryToolId, RulerState } from "../../core/toolTypes";

export interface CadToolsModuleProps {
  cadBetaEnabled: boolean;
  open: boolean;
  activeTool: PrimaryToolId;
  onSelectTool: (tool: PrimaryToolId) => void;
  polygonSides: number;
  onChangePolygonSides: (sides: number) => void;
  ruler: RulerState;
  onToggleRuler: () => void;
  onChangeRuler: (patch: Partial<RulerState>) => void;
  compass: CompassState;
  onToggleCompass: () => void;
  onChangeCompass: (patch: Partial<CompassState>) => void;
  onDrawFullCompassCircle: () => void;
  pxPerCm: number;
  magneticSnap: boolean;
  onToggleMagneticSnap: () => void;
  onOpenGraphModal: () => void;
}

/**
 * Isolated CAD drafting & geometry toolbar module gated behind Settings -> `cadBetaEnabled`.
 */
export const CadToolsModule: React.FC<CadToolsModuleProps> = ({
  cadBetaEnabled,
  ...rest
}) => {
  if (!cadBetaEnabled) {
    return null;
  }
  return <GeometryToolbar {...rest} />;
};
