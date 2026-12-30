// What `hook.ts` and `bridge.ts` say to each other, as JSON, because objects cannot cross between their worlds.
export const OUT = 'pjx-painterly-out',
  IN = 'pjx-painterly-in';

/** What a person has chosen for one site. */
export interface Settings {
  painted: boolean;
  panel: boolean;
  style: string;
  quality: string;
  /** Sliders moved away from the style's own values. */
  tweaks: Record<string, number>;
}
export interface FromPage {
  /** Asks for the painter, for this version of three.js. */
  painter?: number;
  save?: Settings;
}
/** What the popup reads from each frame. */
export interface Status {
  state: 'waiting' | 'webgpu' | 'loading' | 'painting' | 'original' | 'failed';
  three: number;
  why: string;
}
