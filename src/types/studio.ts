export type GestureMode = 'none' | 'select' | 'draw' | 'erase' | 'pause';

export type DrawTool =
  | 'pen'
  | 'spray'
  | 'line'
  | 'circle'
  | 'square'
  | 'triangle'
  | 'star';

export type CameraStatus =
  | 'idle'
  | 'loading-model'
  | 'requesting-camera'
  | 'active'
  | 'error';

export interface Point {
  x: number;
  y: number;
  seed?: number;
}

export interface DrawItem {
  id: string;
  tool: DrawTool;
  color: string;
  size: number;
  isEraser: boolean;
  points: Point[]; // For freehand: full path. For shapes: [start, end]
}

export interface ColorSwatch {
  id: string;
  name: string;
  hex: string;
}

export interface ColorPalette {
  id: string;
  name: string;
  swatches: ColorSwatch[];
}

export interface NormalizedLandmark {
  x: number;
  y: number;
  z: number;
}

export const COLOR_PALETTES: ColorPalette[] = [
  {
    id: 'atelier',
    name: 'Atelier',
    swatches: [
      { id: 'black', name: 'Black', hex: '#000000' },
      { id: 'pink', name: 'Rose Pink', hex: '#DB2777' },
      { id: 'crimson', name: 'Garnet', hex: '#9E2A2B' },
      { id: 'forest', name: 'Forest', hex: '#2D5A45' },
      { id: 'navy', name: 'Prussian', hex: '#1E3A5F' },
    ],
  },
  {
    id: 'vivid',
    name: 'Vivid',
    swatches: [
      { id: 'cobalt', name: 'Blue', hex: '#1D4ED8' },
      { id: 'emerald', name: 'Green', hex: '#15803D' },
      { id: 'vermilion', name: 'Red', hex: '#DC2626' },
      { id: 'amber', name: 'Gold', hex: '#EAB308' },
      { id: 'plum', name: 'Plum', hex: '#7E22CE' },
    ],
  },
  {
    id: 'soft',
    name: 'Pastel',
    swatches: [
      { id: 'slate', name: 'Slate', hex: '#475569' },
      { id: 'rose', name: 'Rose', hex: '#E17A8A' },
      { id: 'sage', name: 'Sage', hex: '#6B9080' },
      { id: 'ochre', name: 'Sand', hex: '#D4A373' },
      { id: 'sky', name: 'Mist', hex: '#5B8DB8' },
    ],
  },
];

export const BRUSH_SIZES: { id: 's' | 'm' | 'l'; label: string; px: number }[] = [
  { id: 's', label: 'S', px: 5 },
  { id: 'm', label: 'M', px: 11 },
  { id: 'l', label: 'L', px: 22 },
];

export const SHAPE_TOOLS: DrawTool[] = ['line', 'circle', 'square', 'triangle', 'star'];

export function isShapeTool(tool: DrawTool): boolean {
  return SHAPE_TOOLS.includes(tool);
}
