// What `hook.ts` and `bridge.ts` say to each other, as JSON, because objects cannot cross between their worlds.
export const OUT = 'pjx-painterly-out',
  IN = 'pjx-painterly-in';

/** Once nothing moves, go on painting for this many milliseconds, to fill the canvas. */
export const FILL = 3000;
/** Where the settings for whole pages are kept, the same for all sites. */
export const PAGE_LOOK = 'page-look';

/** Not a version of three.js. */
export const PICTURE = 0;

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
  /** Asks for the painter, for this version of three.js, or `PICTURE` for the one that needs no three.js on the page. */
  painter?: number;
  save?: Settings;
}
/** What the popup reads from each frame. */
export interface Status {
  state: 'waiting' | 'loading' | 'painting' | 'original' | 'failed';
  three: number;
  /** Painted from the finished picture alone, not from a three.js scene. */
  flat: boolean;
  why: string;
}
