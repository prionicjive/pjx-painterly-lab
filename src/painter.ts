// Painter: turns any three.js scene into a painting.
//
// It never looks at the scene's materials or needs anything authored. Per frame it reads only:
//   colour, world position, normal, and how far each surface point moved since the last frame.
// Every modern engine already has these (motion vectors + depth give the last one).
//
// Route "strokes": a pool of brushstrokes lives on the GPU, sized to the picture and brush. Each remembers a WORLD position, a
//   colour and a direction along its surface. It rides and turns with that surface; when hidden it dries off; where the canvas
//   thins out, new ones are laid down. Nothing is ever re-scattered.
// Route "post": anisotropic Kuwahara filter + bristle texture dragged along the same flow field.
// Both end in the same finishing pass (paint relief, canvas, colour grade).
import * as THREE from 'three';
import type { PassTimer } from './gpu-timer.js';
import { loadMarks } from './marks.js';
import { COLORS, type Palette } from './reference.js';
import { SHARP, Surfaces } from './surfaces.js';

const N = 256, // strokes in one row of the pool
  SIZES = [1.25, 0.5, 0.25, 0.125], // the four brushes, broad to finest, as shares of the brush width
  SPACING = [23.75, 10.5, 6, 3.2], // pixels between strokes of each brush
  SHARE = [1, 1, 0.8, 0.15], // how much of the picture each brush has slots for; the finest goes only on small shapes
  THIN_OUT = [0.6, 0, 0.3, 0], // how much of each brush `sparse` leaves out
  SPARE = 1.6; // slots per stroke wanted: a cell may hold 1.6 times its share, and new strokes need empty slots
const SEGMENTS = [8, 4, 2, 1]; // how many pieces a stroke may bend in; see `bend`
export const OVER = 1.07; // paint a little past the frame so strokes enter from outside it
const V3 = THREE.Vector3,
  V2 = THREE.Vector2;

export type View = 'strokes' | 'post' | 'compare' | 'scene';
export type StyleName = 'Dabs' | 'Swirl' | 'Knife' | 'Dry' | 'Sunlit' | 'Blocks' | 'Contour' | 'Lamplit' | 'Watercolor';
export interface BrushStyle {
  size: number;
  length: number;
  curl: number;
  swirl: number;
  relief: number;
  vary: number;
  /** 0 = loaded with paint, 1 = nearly dry, so the bristles break up. */
  dry: number;
  /** Tip shape: 2 is round, 9 is nearly rectangular. */
  square: number;
  sat: number;
  /** Colour of the toned canvas under the paint. */
  ground: number;
  /** How many pixels paint may spill past an edge. */
  loose: number;
  coverage: number;
  /** 0 to 1: fewer strokes of the broadest brush and the fine one, for styles whose long strokes bury most of them. */
  sparse: number;
  /** 1 = strokes are cut from scans of real brush marks, 0 = from made-up ones. `dry` and `square` work on both. */
  real: number;
  /** How much strokes differ in shape (round, flat, dragged, smeared) and size. 0 = all alike. Small shapes stay as they are. */
  variety: number;

  // What a painter decides rather than copies. All of these leave the picture alone at 0, except `detail` (1) and `bare` (0.38).
  /** Pulls lightness into a few clear steps. */
  mass: number;
  /** Raises the darkest darks (above 0) or sinks them (below 0). */
  lift: number;
  /** How far lights lean towards the colour `lights`, and darks towards `shades`. */
  tint: number;
  lights: number;
  shades: number;
  /** Neighbouring strokes differ in hue but not in lightness, so colours mix in the eye. */
  broken: number;
  /** Quietens blues and greens, as if painted from a few earth colours. */
  mute: number;
  /** Lets paint run across an edge where both sides are alike, so that only edges with contrast stay sharp. */
  lost: number;
  /** Draws lines in the colour `ink` just inside every outline. */
  line: number;
  ink: number;
  /** Thick paint in the lights and thin paint in the darks. */
  body: number;
  /** How strongly the toned canvas shows its own colour between strokes. */
  bare: number;
  /** Share of the fine strokes to keep. Lower is simpler. */
  detail: number;

  // What gives the subject weight, in any style. All leave the painting as it is at 0.
  /** Quiets what lies far behind the subject, and plain places: fewer, broader, flatter strokes and softer edges. */
  calm: number;
  /** Stops strokes at sharp changes of color on one surface, such as the edge of a shadow, and not only where the surface ends. */
  hold: number;
  /** Two colors on one brush, so that each stroke is streaked and changes along its way. */
  streak: number;
  /** Paint that is heavy in the lights and thin in the darks, and casts small shadows. */
  impasto: number;
  /** A few loaded strokes, laid last, where a light or a dark stands out. */
  accent: number;

  /** 1 = watercolor: see-through washes on white paper, `ground`, instead of paint on canvas. 0 = off. `relief` then sets how
   *  unevenly the pigment dries, and `canvas` how rough the paper is. */
  wash: number;
  /** Bare paper left around a watercolor, in 800ths of the picture's height. 0 = washes run to the edge. */
  margin: number;
}
export interface PaintSettings extends BrushStyle {
  /** Share of strokes redone each second even when nothing moves. */
  repaint: number;
  warm: number;
  canvas: number;
}
/** How much work goes into each frame. It never touches the settings in `p`, so a style keeps its character at any quality. */
export interface Quality {
  /** Share of the visible pixels to paint, up to 1. The finish always runs at full size. */
  pixels: number;
  /** The most edge smoothing (MSAA) for the picture under the paint. `Painter.samples` can lower it further. */
  samples: number;
  /** Multiplies the brush size. Broader strokes means fewer of them. */
  broader: number;
  /** Multiplies the coverage. */
  coverage: number;
}
export const FULL_QUALITY: Quality = { pixels: 1, samples: 4, broader: 1, coverage: 1 };
const SETTLE = 1; // seconds that a change of quality takes to show in the strokes

/** Everything the painter reads to paint one frame. `render` makes it from a scene; `FrameReader` from a bare picture. */
export interface Frame {
  /** The finished picture: display colours, mipmapped, `OVER` times the visible size on each side. */
  picture: THREE.Texture;
  /** For each pixel, the point it shows (`w`: object id, 0 = sky), the way its surface faces, and its move since last frame. `motion.w` is how far
   *  it turned about its normal, in radians. */
  position: THREE.Texture;
  normal: THREE.Texture;
  motion: THREE.Texture;
  /** From those points to the screen, and the camera's place among them. */
  viewProjection: THREE.Matrix4;
  eye: THREE.Vector3;
  /** The camera's right and up, among the same points. */
  right: THREE.Vector3;
  up: THREE.Vector3;
  far: number;
  /** World size of a pixel at distance 1. */
  pixel: number;
  /** Rough size of the scene; sets the scale of the Swirl flow. */
  scale: number;
  /** Subtracted from distances before they are compared, for a camera without perspective. */
  back?: number;
  /** 1 = objects have no ids, so strokes stop where the picture's colour changes. */
  byColour: number;
}
type Values = Record<string, unknown>;
type Target = THREE.WebGLRenderTarget;
const uniformsOf = (values: Values): Record<string, THREE.IUniform> =>
  Object.fromEntries(Object.entries(values).map(([k, value]) => [k, { value }]));

const FS_VERT = `precision highp float; in vec3 position; out vec2 uv;
void main(){ uv=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.); }`;

const HEAD = `precision highp float; precision highp int; precision highp sampler2D;
float h11(float p){p=fract(p*.1031);p*=p+33.33;p*=p+p;return fract(p);}
float h21(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec4 h42(vec2 p){vec4 q=fract(vec4(p.xyxy)*vec4(.1031,.1030,.0973,.1099));q+=dot(q,q.wzxy+33.33);return fract((q.xxyz+q.yzzw)*q.zywx);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+1.),f.x),f.y);}
float h31(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
float vn3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
            mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+1.),f.x),f.y),f.z);}
uvec4 pcg(uvec4 v){v=v*1664525u+1013904223u;v.x+=v.y*v.w;v.y+=v.z*v.x;v.z+=v.x*v.y;v.w+=v.y*v.z;v^=v>>16u;v.x+=v.y*v.w;v.y+=v.z*v.x;v.z+=v.x*v.y;v.w+=v.y*v.z;return v;}
vec4 rnd4(ivec2 p,float f,int k){return vec4(pcg(uvec4(p.x,p.y,int(f),k)))/4294967296.;}
float luma(vec3 c){return dot(c,vec3(.299,.587,.114));}
`;
const OKLAB = `
vec3 toLab(vec3 c){c=mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(.04045,c));
 vec3 l=pow(max(mat3(.4122214708,.2119034982,.0883024619,.5363325363,.6806995451,.2817188376,.0514459929,.1073969566,.6299787005)*c,0.),vec3(1./3.));
 return mat3(.2104542553,1.9779984951,.0259040371,.793617785,-2.428592205,.7827717662,-.0040720468,.4505937099,-.808675766)*l;}
vec3 fromLab(vec3 c){vec3 l=mat3(1.,1.,1.,.3963377774,-.1055613458,-.0894841775,.2158037573,-.0638541728,-1.291485548)*c;l=l*l*l;
 c=clamp(mat3(4.0767416621,-1.2684380046,-.0041960863,-3.3077115913,2.6097574011,-.7034186147,.2309699292,-.3413193965,1.707614701)*l,0.,1.);
 return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c));}
`;
// Moves a color to where a painting would have it: first as a whole, so that the picture gets the painting's average and spread
// of colors, then towards the main colors of the painting. Neighboring strokes may choose different ones.
const FOLLOW = `uniform sampler2D tones;uniform vec4 colors[${COLORS}];uniform vec3 toMean;uniform vec4 toSpread;uniform float follow,mottled;uniform vec2 toRange;
vec3 root(vec3 m){float d=sqrt(max(m.x*m.y-m.z*m.z,0.));return vec3(m.x+d,m.y+d,m.z)/sqrt(max(m.x+m.y+2.*d,1e-9));}   // of a symmetric 2 x 2 matrix: xx, yy, xy
mat2 full(vec3 m){return mat2(m.x,m.z,m.z,m.y);}
vec3 followed(vec3 c,vec4 r){vec3 from=texelFetch(tones,ivec2(0),0).rgb,v=texelFetch(tones,ivec2(1,0),0).rgb;float ab=texelFetch(tones,ivec2(2,0),0).r;
 vec3 x=toLab(c),y;y.x=toMean.x+(x.x-from.x)*clamp(sqrt(toSpread.x/(v.x+1e-4)),.6,1.8);
 {float top=toRange.y,low=toRange.x,k=.12;if(y.x>top-k)y.x=top-k+k*(1.-exp(-(y.x-top+k)/k));if(y.x<low+k)y.x=low+k-k*(1.-exp((y.x-low-k)/k));}   // no lighter or darker than the painting
 mat2 A=full(root(vec3(v.yz,ab)+vec3(4e-4,4e-4,0.))),I=inverse(A),K=A*full(vec3(toSpread.yz+4e-4,toSpread.w))*A;
 vec2 o=I*full(root(vec3(K[0][0],K[1][1],K[0][1])))*I*(x.yz-from.yz);y.yz=toMean.yz+o*min(1.,.3/max(length(o),1e-4));
 float W=0.;vec3 to=vec3(0.);for(int i=0;i<${COLORS};i++){vec4 k=colors[i];vec3 d=(y-k.xyz)*vec3(.6,1.6,1.6);
  float w=exp(-dot(d,d)*300.+(.6+4.*mottled)*(fract(r.x*7.13+float(i)*.618+.5)-.5)*2.)*(.02+k.w);W+=w;to+=w*k.xyz;}
 to/=max(W,1e-9);return fromLab(mix(x,vec3(mix(y.x,to.x,.25+.25*mottled),mix(y.yz,to.yz,.85)),follow));}
`;
// When a place gets painted, for a painting in the making: 0 is the start and 1 the end. Patches of the picture come one after
// another, and each brush after the broader ones. It depends on the place in the world, so it holds as the camera moves.
const ORDER = `uniform float progress,worldScale;
float order(vec3 P,int L,ivec2 slot){vec3 q=distance(P,cam)>skyR*.8?(P-cam)/skyR*3.:P/worldScale*7.;float patch_=smoothstep(.2,.8,.7*vn3(q)+.3*vn3(q*2.7));
 vec2 when=L==0?vec2(.1,.32):L==1?vec2(.3,.34):L==2?vec2(.52,.32):vec2(.74,.22);return when.x+when.y*(.7*patch_+.3*h21(vec2(slot)));}
`;
// Shared access to the surface seen at a screen position. Sky becomes a very distant dome.
const SURF = `
uniform sampler2D gPos,gNor,gDis; uniform mat4 VP; uniform mat3 rays; uniform vec3 cam; uniform float skyR,pxW,back; uniform vec2 res;
vec3 proj(vec3 P){vec4 c=VP*vec4(P,1.);return vec3(c.xy/max(c.w,1e-12)*.5+.5,c.w);}
// How far away it counts as. That is less than it is when the camera has no perspective; see parallel().
float away(vec3 P){float d=distance(P,cam)-back;return back>0.?max(d,back*2e-5):d;}
vec3 skyP(vec2 uv){return cam+normalize(rays*vec3(uv*2.-1.,1.))*skyR;}
// spin: how far it turned about N since the last frame, radians. clear: form of see-through things in front, 0 = none.
// bends: drawn with the scene's own shader, so it may also move in ways that D does not tell.
struct S{vec3 P;vec3 N;vec3 D;float id;float spin;float clear;bool bends;};
S surf(vec2 uv){ivec2 p=ivec2(clamp(uv,0.,.99999)*vec2(textureSize(gPos,0)));vec4 a=texelFetch(gPos,p,0),n=texelFetch(gNor,p,0);S s;s.id=a.w;s.clear=n.w;s.bends=false;
 if(a.w<.5){s.P=skyP(uv);s.N=normalize(cam-s.P);s.D=vec3(0.);s.spin=0.;}
 else{s.P=a.xyz;s.N=n.xyz;vec4 d=texelFetch(gDis,p,0);s.D=d.xyz;s.bends=d.w>2.;s.spin=s.bends?d.w-4.:d.w;}return s;}
`;
const CELL = `
uniform vec4 spacing; uniform float coverage,sparse;
vec2 cellOf(vec2 uv,int L){return floor(uv*res/(2.*spacing[L]));}
ivec2 cellTexel(vec2 uv,int L){return ivec2(cellOf(uv,L))+ivec2(L==0?0:L==1?256:L==2?512:1024,0);}
`;
// The pool is a texture split by row into four brush sizes; `rows` holds where each ends.
const LAYER = `uniform ivec4 rows; int layerOf(int y){return y<rows.x?0:y<rows.y?1:y<rows.z?2:3;}
const float SIZES[4]=float[4](${SIZES.map((s) => s.toFixed(4)).join()});\n`;

// How surely color `c`, seen here, is a thin line or a dot: the picture differs from it on both sides. At an edge it differs on
// only one.
const THIN = `uniform float thinPx;
float thin(vec2 uv,vec3 c[4],int n){float m=0.;for(int i=0;i<4;i++){float t=float(i)*.7854;vec2 d=vec2(cos(t),sin(t))*thinPx/res;
  vec3 a=textureLod(ldr,uv+d,1.).rgb,b=textureLod(ldr,uv-d,1.).rgb;for(int k=0;k<n;k++)m=max(m,min(distance(c[k],a),distance(c[k],b)));}
 return smoothstep(.1,.22,m);}
`;

export function pass(frag: string, uniforms: Values, n = 1): THREE.RawShaderMaterial {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: FS_VERT,
    uniforms: uniformsOf(uniforms),
    fragmentShader:
      HEAD +
      'in vec2 uv;\n' +
      Array.from({ length: n }, (_, i) => `layout(location=${i}) out vec4 o${i};\n`).join('') +
      frag,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
  });
}

/** Paints the colours it sees. */
const PLAIN = {
  coverage: 1,
  sparse: 0,
  real: 1,
  variety: 0.5,
  mass: 0,
  lift: 0,
  tint: 0,
  lights: 0xffe2a8,
  shades: 0x4a4a9c,
  broken: 0,
  mute: 0,
  lost: 0,
  line: 0,
  ink: 0x1a2050,
  body: 0,
  bare: 0.38,
  detail: 1,
  hold: 0,
  calm: 1,
  streak: 0.6,
  impasto: 0.7,
  accent: 0.6,
  wash: 0,
  margin: 0,
};
export const STYLES: Record<StyleName, BrushStyle> = {
  Dabs: {
    ...PLAIN,
    size: 1,
    length: 0.8,
    curl: 0.6,
    swirl: 0.15,
    relief: 0.8,
    vary: 0.55,
    dry: 0.25,
    square: 2.6,
    sat: 1.18,
    ground: 0xb98a5e,
    loose: 4,
  },
  Swirl: {
    ...PLAIN,
    size: 0.9,
    length: 1.9,
    curl: 1,
    swirl: 0.9,
    relief: 1.2,
    vary: 0.7,
    dry: 0.35,
    square: 5,
    sat: 1.3,
    ground: 0x3f5a78,
    loose: 5,
    sparse: 1,
  },
  Knife: {
    ...PLAIN,
    size: 1.7,
    length: 1.0,
    curl: 0.1,
    swirl: 0.1,
    relief: 1.1,
    vary: 0.35,
    dry: 0.12,
    square: 9,
    sat: 1.1,
    ground: 0x9a6a50,
    loose: 7,
  },
  Dry: {
    ...PLAIN,
    calm: 0.8,
    streak: 0.4,
    impasto: 0.3,
    accent: 0.4,
    size: 1.15,
    length: 1.5,
    curl: 0.5,
    swirl: 0.1,
    relief: 0.45,
    vary: 0.3,
    dry: 0.85,
    square: 6,
    sat: 0.92,
    ground: 0xe6d9c0,
    loose: 8,
  },
  // Short separate touches of pure colour, violet shadows and no black.
  Sunlit: {
    ...PLAIN,
    calm: 0.8,
    streak: 0.3,
    impasto: 0.6,
    accent: 0.5,
    size: 0.95,
    length: 0.65,
    curl: 0.5,
    swirl: 0.25,
    relief: 0.9,
    vary: 0.6,
    dry: 0.2,
    square: 2.4,
    sat: 1.2,
    ground: 0xe0b088,
    loose: 6,
    coverage: 0.85,
    variety: 0.6,
    lift: 0.12,
    tint: 0.45,
    lights: 0xffe09a,
    shades: 0x5a50c0,
    broken: 0.45,
    bare: 0.45,
  },
  // Few, big, flat strokes in a handful of values, over a red ground.
  Blocks: {
    ...PLAIN,
    calm: 0.7,
    streak: 0.4,
    impasto: 0.6,
    accent: 0.5,
    size: 1.7,
    length: 0.75,
    curl: 0,
    swirl: 0.1,
    relief: 0.7,
    vary: 0.25,
    dry: 0.12,
    square: 9,
    sat: 1.15,
    ground: 0xb5482e,
    loose: 3,
    coverage: 0.75,
    variety: 0.8,
    mass: 0.9,
    lift: 0.04,
    tint: 0.4,
    lights: 0xffe8c0,
    shades: 0x2c4a78,
    bare: 0.8,
    detail: 0.85,
  },
  // Flat strong colour inside drawn outlines.
  Contour: {
    ...PLAIN,
    hold: 1,
    calm: 1,
    streak: 0.3,
    impasto: 0.4,
    accent: 0.4,
    size: 1.1,
    length: 1.6,
    curl: 1,
    swirl: 0.5,
    relief: 0.8,
    vary: 0.4,
    dry: 0.25,
    square: 4,
    sat: 1.35,
    ground: 0x2c3a6a,
    loose: 3,
    mass: 0.75,
    lift: 0.08,
    tint: 0.25,
    shades: 0x3a3a90,
    line: 1,
    ink: 0x10142c,
  },
  // A few earth colours, thick lights, and shapes that melt into thin darks.
  Lamplit: {
    ...PLAIN,
    calm: 1,
    streak: 0.5,
    impasto: 0.7,
    accent: 0.7,
    size: 1.2,
    length: 1.1,
    curl: 0.6,
    swirl: 0.3,
    relief: 1.1,
    vary: 0.35,
    dry: 0.4,
    square: 4,
    sat: 1.05,
    ground: 0x5a3820,
    loose: 3,
    lift: -0.03,
    tint: 0.6,
    lights: 0xffdca4,
    shades: 0x4a2c18,
    mute: 0.8,
    lost: 1,
    body: 1,
    bare: 0.6,
  },
  // Transparent washes that dry with dark edges. Lights are bare paper.
  Watercolor: {
    ...PLAIN,
    wash: 1,
    margin: 22,
    hold: 1,
    calm: 1,
    streak: 0.5,
    impasto: 0,
    accent: 0,
    size: 1.7,
    length: 0.7,
    curl: 0.5,
    swirl: 0.2,
    relief: 1,
    vary: 0.3,
    dry: 0.2,
    square: 2.6,
    sat: 1.25,
    ground: 0xfbf7ee,
    loose: 3,
    coverage: 1.2,
    variety: 0.5,
    mass: 0.4,
    lift: 0.06,
    tint: 0.25,
    lights: 0xffeec8,
    shades: 0x3c4a8c,
    bare: 0.1,
  },
};

/** Each style's name, for lists of buttons. */
export const STYLE_NAMES = Object.fromEntries(Object.keys(STYLES).map((k) => [k, k])) as Record<StyleName, string>;

/** Display colours, as in the picture. */
const hex = (c: number) => new THREE.Color().setHex(c, THREE.LinearSRGBColorSpace);

function makeMaterials() {
  const t = null,
    m4 = () => new THREE.Matrix4();
  const surf = () => ({
    gPos: t,
    gNor: t,
    gDis: t,
    VP: m4(),
    rays: new THREE.Matrix3(),
    cam: new V3(),
    skyR: 1,
    back: 0,
    pxW: 1,
    res: new V2(),
  });

  const mResolve = pass(
    `uniform sampler2D src; uniform float exposure; uniform bool see,shown,margin;   // shown: these are display colours already. margin: it has none, so mirror its edges
vec3 aces(vec3 x){return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.);}
void main(){vec2 q=uv;if(margin)q=1.-abs(1.-abs((uv-.5)*float(${OVER})+.5));vec4 s=texture(src,q);float a=see?clamp(s.a,0.,1.):1.;vec3 c=max(s.rgb,0.)/max(a,1e-3);
if(!shown){c=aces(c*exposure*.8);c=mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c));}
 o0=vec4(c,a);}`,
    { src: t, see: false, shown: false, margin: false, exposure: 1 },
  );

  // Structure tensor of colour AND form, so strokes follow a curved wall even when it is one flat colour.
  const mTensor = pass(
    SURF +
      `uniform sampler2D ldr;
void main(){vec2 e=1.5/res;vec3 gx=vec3(0.),gy=vec3(0.);
 for(int i=-1;i<=1;i++){float w=i==0?2.:1.;float k=float(i);
  gx+=w*(textureLod(ldr,uv+vec2(e.x,k*e.y),1.).rgb-textureLod(ldr,uv+vec2(-e.x,k*e.y),1.).rgb);
  gy+=w*(textureLod(ldr,uv+vec2(k*e.x,e.y),1.).rgb-textureLod(ldr,uv+vec2(k*e.x,-e.y),1.).rgb);}
 vec2 d=2./res;S a=surf(uv+vec2(d.x,0.)),b=surf(uv-vec2(d.x,0.)),c=surf(uv+vec2(0.,d.y)),f=surf(uv-vec2(0.,d.y));
 vec3 nx=a.N-b.N,ny=c.N-f.N; float zx=log(away(a.P)/away(b.P)),zy=log(away(c.P)/away(f.P));
 zx=clamp(zx*6.,-1.,1.);zy=clamp(zy*6.,-1.,1.); if(abs(zx)<.12)zx=0.; if(abs(zy)<.12)zy=0.;
 vec2 k=clamp(vec2(a.clear-b.clear,c.clear-f.clear),-1.,1.);
 vec3 T=vec3(dot(gx,gx),dot(gy,gy),dot(gx,gy))*.25+vec3(dot(nx,nx),dot(ny,ny),dot(nx,ny))*.3+vec3(zx*zx,zy*zy,zx*zy)*.6+vec3(k*k,k.x*k.y);
 o0=vec4(T,length(gx)+length(gy)+.8*(abs(zx)+abs(zy))+.35*(length(nx)+length(ny))+.6*(abs(k.x)+abs(k.y)));}`,
    { ...surf(), ldr: t },
  );
  const mBlur = pass(
    `uniform sampler2D src;uniform vec2 dir;
void main(){vec4 s=vec4(0.);float W=0.;for(int i=-6;i<=6;i++){float w=exp(-float(i*i)/14.);s+=w*texture(src,uv+dir*float(i));W+=w;}o0=s/W;}`,
    { src: t, dir: new V2() },
  );
  const mFlow = pass(
    SURF +
      `uniform sampler2D ten,ldr,focus;uniform float swirl,worldScale,smallPx,detail,calm;
${THIN}void main(){vec4 a=textureLod(ten,uv,0.),b=textureLod(ten,uv,2.5),c=textureLod(ten,uv,4.5);
 vec3 T=a.xyz+b.xyz*.25+c.xyz*.08; vec2 d=-vec2(T.x-T.y,2.*T.z);          // direction ALONG edges, as a doubled angle
 float A=length(d)/(T.x+T.y+1e-6);
 S s=surf(uv);vec3 q=s.id<.5?(s.P-cam)/skyR*5.:s.P/worldScale*5.;          // quiet areas: a slow flow fixed in the world
 float e=.02,n0=vn3(q);vec3 rx=normalize((skyP(uv+vec2(.01,0.))-skyP(uv))),ry=normalize((skyP(uv+vec2(0.,.01))-skyP(uv)));
 vec2 g=vec2(vn3(q+rx*e)-n0,vn3(q+ry*e)-n0)/e;vec2 tg=normalize(vec2(-g.y,g.x)+1e-5);
 vec2 quiet=mix(vec2(1.,0.),vec2(tg.x*tg.x-tg.y*tg.y,2.*tg.x*tg.y),clamp(swirl,0.,1.));
 d+=quiet*(.0006+.006*swirl);
 // Which brush belongs here: 0 = broad only, 1 = medium too, 2 = fine too, 3 = finest too.
 // A small shape has edges running in several directions close together; a long edge or a fold has only one.
 vec3 W=textureLod(ten,uv,log2(max(smallPx,1.))).xyz;float edge=mix(a.w,b.w,.35);
 float small=sqrt(max(0.,.5*(W.x+W.y-length(vec2(W.x-W.y,2.*W.z)))));
 float level=smoothstep(.03,.2,edge)+smoothstep(.10,.38,edge)*(1.+smoothstep(.20,.36,small));
 ivec2 at=ivec2(gl_FragCoord.xy)*2;vec3 four[4];for(int i=0;i<4;i++)four[i]=texelFetch(ldr,min(at+ivec2(i&1,i>>1),ivec2(res)-1),0).rgb;
 level=max(level,3.*thin(uv,four,4));
 if(calm>0.){float behind=s.id<.5?9.:log(away(s.P))-texelFetch(focus,ivec2(0),0).r,plain=1.-smoothstep(.03,.14,c.w);
  A=calm*max(smoothstep(.1,.7,behind),.75*plain)*(1.-smoothstep(.06,.25,max(edge,b.w)));level*=1.-.7*A;}   // from here on, z is how quiet it is here
 o0=vec4(normalize(d+1e-9),A,textureLod(ldr,uv,2.).a<.02||s.id>${SHARP}.5?-1.:level*detail);   // below 0: nothing here to paint, only the page behind the canvas, or a thing to leave as it is
}`,
    { ...surf(), ten: t, ldr: t, thinPx: 5, swirl: 0, worldScale: 1, smallPx: 16, detail: 1, calm: 0, focus: t },
  );

  // How far away the subject is, as a logarithm: the usual distance of what has detail, more so near the middle. Eases by blending.
  const mFocus = pass(
    SURF +
      `uniform sampler2D ten;uniform float ease;void main(){vec2 sum=vec2(1e-5,0.);
 for(int i=0;i<144;i++){vec2 u=(vec2(i%16,i/16)+.5)/vec2(16.,9.);S s=surf(u);if(s.id<.5)continue;vec2 m=(u-.5)*2.;
  float w=(.01+pow(textureLod(ten,u,4.).w,2.))*exp(-1.5*dot(m,m));sum+=w*vec2(1.,log(away(s.P)));}
 o0=vec4(sum.y/sum.x,0.,0.,ease);}`,
    { ...surf(), ten: t, ease: 1 },
  );
  mFocus.transparent = true;
  mFocus.blending = THREE.NormalBlending;


  // The average color of the picture, then how far colors spread: what `Palette` holds for a painting. Eases by blending.
  const mTones = pass(
    OKLAB +
      `uniform sampler2D ldr;uniform float ease;void main(){vec3 m=vec3(0.),v=vec3(0.);float ab=0.;
 for(int i=0;i<240;i++){vec3 c=toLab(textureLod(ldr,(vec2(i%20,i/20)+.5)/vec2(20.,12.),4.).rgb);m+=c/240.;v+=c*c/240.;ab+=c.y*c.z/240.;}
 int x=int(gl_FragCoord.x);o0=vec4(x==0?m:x==1?max(v-m*m,0.):vec3(ab-m.y*m.z,0.,0.),ease);}`,
    { ldr: t, ease: 1 },
  );
  mTones.transparent = true;
  mTones.blending = THREE.NormalBlending;

  // One step in the life of every stroke.
  const mUpdate = pass(
    SURF +
      CELL +
      LAYER +
      ORDER +
      `uniform sampler2D s0,s1,s2,ldr,flow,cnt,painted;uniform float dt,frame,since,repaint,widthPx,variety,line,linePx,byColour,reach,calm;uniform bool wipe;uniform mat4 VP0;uniform ivec4 keep;uniform vec3 right,up,ink;
${THIN}// The flow at a screen position, laid onto the surface there: the direction along it that looks the same from here.
vec3 laid(float t,S s){vec3 v=right*cos(t)+up*sin(t),e=normalize(cam-s.P);
 return normalize(v-e*dot(v,s.N)/max(dot(e,s.N),.05));}
vec3 along(vec2 uv,S s){vec2 d=textureLod(flow,uv,0.).xy;return laid(.5*atan(d.y,d.x),s);}
const float THIN_OUT[4]=float[4](${THIN_OUT.map((x) => x.toFixed(3)).join()});
float want(vec2 uv,int L){vec2 z=textureLod(flow,uv,0.).zw;float d=z.y;if(d<0.)return 0.;float k=L==0?1.:clamp(d-float(L-1),0.,1.);if(L==1)k=mix(.2,1.,k);if(calm>0.){float g=1.+.7*z.x;k/=1.+.75*(g*g-1.);}return 4.*coverage*k*(1.-sparse*THIN_OUT[L]);}
// How surely this is just inside an outline. Across a flat surface 1/distance changes evenly, so a dip on either side means
// that something further away begins there. A bare picture has no distances: there, take the darker side of a colour edge.
float outline(vec2 uv){vec4 z=vec4(VP[0].w,VP[1].w,VP[2].w,VP[3].w-back);S s=surf(uv);float e=0.,r=linePx*(1.-.45*smoothstep(1.8,2.8,textureLod(flow,uv,0.).w));   // finer on small shapes
 if(s.id<.5&&s.clear<=0.)return 0.;
 vec3 c=byColour>0.?textureLod(ldr,uv,1.).rgb:vec3(0.);float w=dot(z,vec4(s.P,1.));if(back>0.)w=max(w,back*2e-5);
 for(int i=0;i<4;i++){float t=float(i)*.7854;vec2 d=vec2(cos(t),sin(t))*r/res;
  if(byColour>0.){for(float k=-1.;k<2.;k+=2.){vec3 o=textureLod(ldr,uv+d*k,1.).rgb;e=max(e,smoothstep(.2,.4,distance(o,c))*step(luma(c),luma(o)));}continue;}
  S a=surf(uv+d),b=surf(uv-d);
  // The rim of something see-through, unless that is only where a nearer thing covers it.
  for(int k=0;k<2;k++){S o=a;if(k==1)o=b;if(s.id<.5||o.id<.5||dot(z,vec4(o.P,1.))>w*.97)e=max(e,smoothstep(.15,.3,s.clear-o.clear)*(s.id<.5&&o.id>.5?0.:1.));}
  if(s.id<.5)continue;
  float ka=a.id<.5?0.:w/dot(z,vec4(a.P,1.)),kb=b.id<.5?0.:w/dot(z,vec4(b.P,1.));
  float near=max(ka,kb),dip=smoothstep(.02,.07,2.-ka-kb)*smoothstep(.9,.97,near);   // not where both sides fall away: a stem would be all line
  // Look further out too, so that a mere crack gets no line, and further in, so that a petal is not all line.
  if(dip>e){vec2 o=ka<kb?d:-d;S f=surf(uv+o*1.5),g=surf(uv-o*4.),h=surf(uv-o*2.);float kf=f.id<.5?0.:w/dot(z,vec4(f.P,1.)),kg=g.id<.5?0.:w/dot(z,vec4(g.P,1.)),kh=h.id<.5?0.:w/dot(z,vec4(h.P,1.)),ki=ka<kb?kb:ka;
   // Nor does a blade of grass: a little further in, its surface has ended too, even if another begins close behind it.
   float broad=1.-smoothstep(.006,.018,max(max(1.+kh-2.*ki,1.+kg-2.*kh)*.5,kg<kh?2.*kh-kg-1.:0.)-.15*abs(1.-kg));
   // An edge that the picture does not show, because it is lost in smoke or haze, gets no line either.
   float shown=smoothstep(.04,.11,distance(textureLod(ldr,uv+o*1.3,1.).rgb,textureLod(ldr,uv-o*.7,1.).rgb));
   e=max(e,min(dip,smoothstep(.02,.07,2.-kf-near))*smoothstep(.85,.95,kg)*broad*shown);}}
 return e;}
// The pixel near uv that stands out most, because a line or a dot is easily missed by a few pixels.
vec2 onto(vec2 uv){vec3 around=textureLod(ldr,uv,3.).rgb;vec2 to=uv;float most=0.;
 for(int i=0;i<9;i++){vec2 u=(floor(uv*res)+vec2(i%3,i/3)*2.-1.5)/res;float d=distance(textureLod(ldr,u,0.).rgb,around);if(d>most){most=d;to=u;}}return to;}
// Clear glass changes the picture so little that strokes lose it. Painters then set down its rim lighter than what is behind it,
// or darker where that is light. How much to change the color by, less where the rim shows anyway.
float rim(vec2 uv,S s){float e=0.,r=linePx*.7,far=s.id<.5?1e9:distance(s.P,cam);for(int i=0;i<4;i++){float t=float(i)*.7854;vec2 d=vec2(cos(t),sin(t))*r/res;
  for(float k=-1.;k<2.;k+=2.){S o=surf(uv+d*k);if(o.clear>=s.clear-.1||(o.id>.5&&distance(o.P,cam)<far*.97))continue;   // not where a nearer thing only covers it
   e=max(e,smoothstep(.1,.35,s.clear-o.clear)*(1.-smoothstep(.12,.3,distance(textureLod(ldr,uv+d*k,1.).rgb,textureLod(ldr,uv,1.).rgb))));}}
 return e*(luma(textureLod(ldr,uv,5.).rgb)>.62?-.25:.25);}
// The way a line runs from here: the direction in which the picture changes least. In radians on the screen.
float runs(vec2 uv,vec3 c){float best=1e9,to=0.;for(int i=0;i<16;i++){float t=float(i)*.19635,m=0.;vec2 d=vec2(cos(t),sin(t))/res;
  for(float k=1.5;k<thinPx*1.6;k+=1.5)m+=min(.5,distance(textureLod(ldr,uv+d*k,0.).rgb,c))+min(.5,distance(textureLod(ldr,uv-d*k,0.).rgb,c));
  if(m<best){best=m;to=t;}}return to;}
// The closest surface within a pixel of uv. A line thinner than a pixel is in the picture, but only in some pixels of the surfaces.
vec2 front(vec2 uv){vec2 to=uv;float most=1e9;for(int i=0;i<9;i++){vec2 u=uv+(vec2(i%3,i/3)-1.)/res;S s=surf(u);float d=distance(s.P,cam);if(d<most*.999){most=d;to=u;}}return to;}
float inked;   // set by pick(): how much of the colour is ink
vec3 pick(vec2 uv,int L,bool mark){inked=0.;vec3 c=textureLod(ldr,uv,max(0.,log2(widthPx*SIZES[L])-2.2-(calm>0.?2.*textureLod(flow,uv,0.).z:0.))).rgb;if(mark)return c;
 if(line>0.&&L>1){inked=line*outline(uv);c=mix(c,ink*(.7+.6*luma(c)),inked);}
 else if(L>1&&texelFetch(gNor,ivec2(clamp(uv,0.,.99999)*vec2(textureSize(gNor,0))),0).w>.3)c=clamp(c+rim(uv,surf(uv)),0.,1.);
 return c;}
// Shape and size of a new stroke, kept for life. Whole part: 0 round, 1 flat, 2 dragged dry, 3 smeared thick; lights get
// thick paint, darks thin. The rest: its size, 0 to 1. Both even out where the picture has detail.
float make(vec2 uv,vec3 c,int L,vec2 x){float calm=L==3?0.:1.-smoothstep(.9,2.2,textureLod(flow,uv,0.).w),light=smoothstep(.35,.8,luma(c));
 vec3 k=vec3(.18,.35-.2*light,.15+.35*light)*variety*calm;float shape=x.x<k.x?1.:x.x<k.x+k.y?2.:x.x<k.x+k.y+k.z?3.:0.;
 return shape+.5+.49*(x.y*2.-1.-.28*variety)*calm/1.28;}   // slightly smaller on average, so the paint on each pixel stays the same
void main(){ivec2 ij=ivec2(gl_FragCoord.xy);int L=layerOf(ij.y);bool spare=ij.y-(L==0?0:rows[L-1])>=keep[L];   // in a row that is about to go
 vec4 a=texelFetch(s0,ij,0),b=texelFetch(s1,ij,0),c=texelFetch(s2,ij,0);float life=wipe?0.:a.w;
 vec4 rnd=rnd4(ij,frame,0);
 if(life!=0.){vec3 P=a.xyz;bool ok=false,behind=false,mark=L==3&&c.w>=.25&&c.w<.5;   // mark: laid on a line or a dot, see below
  vec2 q=proj(P).xy;S s=surf(q),now=s;
  if(distance(P,cam)>skyR*.8){ok=s.id<.5;
   // Without perspective every pixel looks the same way, so a sky would rush past at the least turn. Keep it on the screen.
   if(back>0.&&VP0!=VP){vec4 h=VP0*vec4(P,1.);P=skyP(h.xy/h.w*.5+.5);}
   P=cam+normalize(P-cam)*skyR;q=proj(P).xy;
   // Its middle is covered, but it still shows in the gaps between small shapes, as between leaves or in a flock. So it stays,
   // as it is, while there is sky within its reach.
   if(!ok)for(int i=0;i<4&&!ok;i++)ok=behind=surf(q+(vec2(i&1,i>>1)-.5)*widthPx*SIZES[L]/res).id<.5;}
  else{float w=proj(P).z,tol=pxW*w*4./max(.2,dot(s.N,normalize(cam-s.P)));
   float e0=s.id<.5?1e9:distance(s.P-s.D,P)+length(s.D)*.01;vec3 D=s.D;     // e0: still under the same pixel?
   vec2 q1=q;vec3 was=vec3(0.);S s1=s;for(int i=0;i<3&&D!=was;i++){was=D;q1=proj(P+D).xy;s1=surf(q1);D=s1.D;}   // done once it settles, which is at once where nothing moves
   float e1=s1.id<.5?1e9:distance(s1.P-s1.D,P);
   if(e0<=e1){D=s.D;s1=s;e1=e0;}
   if(mark&&e1>=tol){for(int i=0;i<9;i++){S o=surf(q1+(vec2(i%3,i/3)-1.)/res);float e=o.id<.5?1e9:distance(o.P-o.D,P);if(e<e1){e1=e;s1=o;D=o.D;}}}   // it may be missing from this pixel only
   // A small or fast shape may have left its old place within one frame, so that something else is seen there now. Look around
   // for it. Whatever is found counts only if it was where this stroke was, so a wrong guess does no harm.
   if(byColour<=0.&&e1>=tol)for(int i=0;i<24&&e1>=tol;i++){float t=(float(i)+.5*float(i>>3))*.7854;vec3 M=texelFetch(gDis,ivec2(clamp(q+vec2(cos(t),sin(t))*reach*(i<8?1.:i<16?2.5:6.)/res,0.,.99999)*vec2(textureSize(gDis,0))),0).xyz;
    if(dot(M,M)==0.)continue;S o=surf(proj(P+M).xy);float e=o.id<.5?1e9:distance(o.P-o.D,P);
    if(e>=tol&&e<1e8){o=surf(proj(P+o.D).xy);e=o.id<.5?1e9:distance(o.P-o.D,P);}if(e<e1){e1=e;s1=o;D=o.D;}}
   // Moved in a way that three.js does not tell, as by a scene's own shader, or its parts change places: stay on what is here now.
   // Not for a finished picture: that is a flat sheet, where the place is always right, so lost strokes would stick to the screen.
   if(byColour<=0.&&e1>=tol&&s.id>.5&&dot(s.D,s.D)>0.&&distance(s.P,P)<tol){D=vec3(0.);s1=s;s1.bends=true;e1=distance(s.P,P);}
   if(e1<tol){ok=true;now=s1;P+=D;if(dot(D,D)>0.||s1.bends)P-=s1.N*dot(P-s1.P,s1.N);}
   vec3 r=proj(P);q=r.xy;if(r.z<=0.)q=vec2(-9.);}
  if(any(lessThan(q,vec2(-.03)))||any(greaterThan(q,vec2(1.03))))life=0.;
  else if(life<0.)life=min(0.,life+dt*3.);
  else{life=ok?min(1.,life+dt*(progress<1.?2.:since<2.5?3.:9.)):life-dt*(b.w<1.?7.:60.);if(life<=0.)life=0.;   // ink that has lost its edge would show as a speck
   vec2 qc=clamp(q,0.,1.);
   if(ok&&!behind){vec3 t=pick(mark?onto(qc):qc,L,mark);b.w=fract(b.w)+step(.35,inked);b.rgb=mix(b.rgb,t,1.-exp(-dt*(2.5+(L>1?22.+60.*line:22.)*distance(b.rgb,t))));
  vec3 T=c.xyz-now.N*dot(c.xyz,now.N);T=normalize(T+1e-6);T=T*cos(now.spin)+cross(now.N,T)*sin(now.spin);   // turn with the surface
  if(!mark){vec3 F=along(qc,now);if(dot(F,T)<0.)F=-F;T=mix(T,F,1.-exp(-dt));}c.xyz=normalize(T+1e-6);}   // and settle slowly into the flow
  if(ok){float n=texelFetch(cnt,cellTexel(qc,L),0).r,full=want(qc,L);if(mark)full*=2.;
  if(n>full*1.6+min(full,1.)&&rnd.x<(n-full*1.6)/n*dt*(mark?30.:3.))life=mark?0.:-1.;   // at once, or sparks would leave trails
  if(rnd.y<repaint*dt||(spare&&rnd.w<dt*6.))life=-1.;}
  if(progress<1.&&life>0.&&order(P,L,ij)>progress+.02)life=-life;}   // so that a painting can also come undone
  a=vec4(P,life);
 }else{a=vec4(0.);
  float start=float(L)*.48;bool mark=false;
  if(since>start&&!wipe&&!spare&&rnd.z<1.-exp(-dt*(since<2.?5.:25.))){vec2 best=vec2(0.);float need=0.,begin=.01;
   for(int i=0;i<4;i++){vec2 u=rnd4(ij,frame,i+1).xy;float T=want(u,L),n=texelFetch(cnt,cellTexel(u,L),0).r;
  float k=(T-n)/(T+.5);if(T>.4&&k>need&&(progress>=1.||order(surf(u).P,L,ij)<progress)){need=k;best=u;}}
   // The count alone misses a strip that a moving shape has just uncovered, because the shape's own strokes fill the cell. So
   // also look for canvas left bare in the last frame.
   // Nor does it see an outline without ink, as where a turning shape brings a new part of its surface to its edge.
   if(since>2.5)for(int i=0;i<12&&need<1.;i++){vec2 u=rnd4(ij,frame,i+10).xy;if(progress<1.&&order(surf(u).P,L,ij)>progress)continue;vec4 p=textureLod(painted,u,0.);
  // Nor does it see a line or a dot that is not painted yet, among many small shapes.
  if(L==3&&p.a>.5&&textureLod(flow,u,0.).w>2.){u=onto(u);vec3 k[4];k[0]=textureLod(ldr,u,0.).rgb;
   if(distance(k[0],textureLod(painted,u,0.).rgb)>.12&&texelFetch(cnt,cellTexel(u,L),0).r<want(u,L)*2.&&thin(u,k,1)>.5){need=1.;best=u;begin=.5;mark=true;continue;}}
  bool bare=p.a<=.5,plain=line>0.&&L>1&&luma(p.rgb)>luma(ink)+.2;if(!bare&&!plain)continue;
  float T=want(u,L);if(T<=.4||texelFetch(cnt,cellTexel(u,L),0).r>=T*1.6)continue;
  if(bare||line*outline(u)>.5){need=1.;best=u;begin=progress<1.?.01:.5;}}   // half laid already, to close the gap at once
   if(need>.12){vec2 at=mark?front(best):best;S s=surf(at);a=vec4(s.P,begin);b.rgb=pick(best,L,mark);b.w=min(rnd.x,.9999999)+step(.35,inked);c=vec4((mark?laid(runs(best,textureLod(ldr,best,0.).rgb),s):along(best,s))*(rnd.y<.5?-1.:1.),make(best,b.rgb,L,vec2(rnd4(ij,frame,9).x,rnd.w))*.25+(mark?.25:0.));}}
 }
 o0=a;o1=b;o2=c;}`,
    {
      ...surf(),
      spacing: new THREE.Vector4(),
      coverage: 1,
      sparse: 0,
      variety: 0,
      s0: t,
      s1: t,
      s2: t,
      ldr: t,
      flow: t,
      cnt: t,
      painted: t,
      rows: new THREE.Vector4(),
      keep: new THREE.Vector4(),
      dt: 0,
      frame: 0,
      since: 0,
      repaint: 0,
      widthPx: 1,
      line: 0,
      thinPx: 5,
      linePx: 1,
      byColour: 0,
      reach: 1,
      calm: 0,
      ink: new THREE.Color(),
      right: new V3(),
      up: new V3(),
      wipe: true,
      VP0: m4(),
      progress: 1,
      worldScale: 1,
    },
    3,
  );

  // Moves living strokes into a pool with a different number of rows.
  const mMove = pass(
    LAYER +
      `uniform sampler2D s0,s1,s2;uniform ivec4 was;
void main(){ivec2 ij=ivec2(gl_FragCoord.xy);int L=layerOf(ij.y);if(L>0)ij.y+=was[L-1]-rows[L-1];
 if(ij.y>=was[L]){o0=o1=o2=vec4(0.);return;}
 o0=texelFetch(s0,ij,0);o1=texelFetch(s1,ij,0);o2=texelFetch(s2,ij,0);}`,
    { s0: t, s1: t, s2: t, rows: new THREE.Vector4(), was: new THREE.Vector4() },
    3,
  );

  // Carries the last frame's paint over to a new size.
  const mKeep = pass(
    `uniform sampler2D col,hgt;void main(){o0=texture(col,uv);o1=texture(hgt,uv);}`,
    { col: t, hgt: t },
    2,
  );

  // Alpha starts at 0 here, so after the strokes are drawn it holds how much of each pixel they cover.
  const mUnder = pass(
    `uniform sampler2D ldr;uniform vec3 ground;uniform float bare,progress;uniform bool wash;uniform vec2 res;void main(){vec3 c=textureLod(ldr,uv,4.5).rgb;float n=vn(uv*vec2(90.,14.))*.6+vn(uv*vec2(23.,40.))*.4;
 o0=vec4(wash?pow(c,vec3(1.-bare-.2*n)):mix(c,ground*(.55+.6*luma(c)),bare+.2*n),0.);   // under a wash, a thinner one
 // A painting in the making starts as a toned canvas with a sketch in charcoal, drawn along the edges in the picture.
 if(progress<1.){float grain=vn(uv*res*.55)*.6+vn(uv*res*.23+7.)*.4;vec2 px=res.y/800./res,u=uv+(vec2(vn(uv*vec2(23.,17.)),vn(uv*vec2(19.,29.)+5.))-.5)*7.*px;
  float e=0.;for(int k=0;k<2;k++){vec2 v=u+float(k)*px*vec2(3.5,-2.5);vec3 gx=textureLod(ldr,v+vec2(px.x,0.)*1.2,1.).rgb-textureLod(ldr,v-vec2(px.x,0.)*1.2,1.).rgb,gy=textureLod(ldr,v+vec2(0.,px.y)*1.2,1.).rgb-textureLod(ldr,v-vec2(0.,px.y)*1.2,1.).rgb;
   e=max(e,smoothstep(.07,.3,length(gx)+length(gy))*(k==0?1.:.6));}
  float drawn=smoothstep(0.,.08,progress*1.6-.1*vn(uv*vec2(5.,4.)+3.));e*=drawn*smoothstep(.15,.6,grain+.25*e);
  vec3 bareC=ground*(.92+.13*grain);o0.rgb=mix(mix(bareC,bareC*.28,.8*e),o0.rgb,smoothstep(.75,1.,progress));}
 o1=vec4(wash?.5:.05*n,0.,0.,1.);}`,
    { ldr: t, ground: new THREE.Color(), bare: 0.38, progress: 1, wash: false, res: new V2() },
    2,
  );

  const mBrush = pass(
    `uniform float dry,square;
// Four shapes of each brush across; round, flat, dragged and smeared brushes up.
void main(){float k=floor(uv.x*4.),u=fract(uv.x*4.),row=floor(uv.y*4.),v=fract(uv.y*4.)*2.-1.,sd=k*17.3+3.+row*71.;
 bool flat_=row==1.,drag=row==2.,smear=row==3.;
 float dr=flat_?dry*.6:drag?max(dry,.62):smear?dry*.2:dry,sq=flat_?max(square,4.5):drag?max(square,6.):smear?max(square,7.):square;
 float fr=drag?.6:smear?.35:1.;
 float br=vn(vec2(v*22.*fr+sd,u*(drag?1.2:2.2)+sd))*.65+vn(vec2(v*52.*fr+sd,u*(drag?1.6:3.)+sd))*.35;
 if(smear)br=.55+(br-.5)*.5;
 float u0=.05+(flat_?.1:drag?.16:.09)*vn(vec2(v*(drag?6.:9.)+sd,1.)),u1=.96-(flat_?.16:drag?.5:smear?.2:.08+.28*dr)*vn(vec2(v*(drag?7.:smear?3.:13.),sd));
 float a=smoothstep(u0-.03,u0+.03,u)*(1.-smoothstep(u1-.05,u1+.02,u));
 float r=pow(max(0.,1.-pow(abs(u*2.-1.),sq)),1./sq)*.9;if(smear)r*=.78+.22*vn(vec2(u*3.+sd,sign(v)*4.+sd));
 a*=1.-smoothstep(r-.12,r+.02,abs(v)+.10*(br-.5));
 a*=mix(1.,smoothstep(-.12,.10,br-.72*dr*(.35+.65*u)+.05),step(.01,dr));
 float ridge=smoothstep(.45,.95,abs(v)/max(r,.01))*(smear?.6:.45)+smoothstep(.6,.95,u)*(smear?.45:.25);
 float two=vn(vec2(v*5.+sd,u*.9+sd))*.6+vn(vec2(v*16.+sd,u*1.3+sd))*.4;
 o0=vec4(br,clamp(.25+.55*br+ridge,0.,1.),smoothstep(.62,.3,two-.28*(u-.5)),a);}`,
    { dry: 0, square: 3 },
  );

  // The same, cut from scans of real strokes (`marks.ts`). The scans hold how much light each bristle's ridge catches, and where
  // there is paint.
  const mMarks = pass(
    `uniform sampler2D marks;uniform float dry,square;
void main(){vec2 at=uv*4.,c=floor(at),f=at-c;float u=f.x,v=f.y*2.-1.;bool drag=c.y==2.,smear=c.y==3.;
#define SCAN(p,half_,lod) textureLod(marks,vec2((c.x+clamp((p).x,.004,.996))*.25,(c.y+1.-clamp((p).y,.008,.992))*.125+half_),lod).r
 float br=SCAN(f,0.,0.),a=SCAN(f,.5,0.);
 // Rounder brushes lose their corners, along the bristles' own edge.
 float r=pow(max(0.,1.-pow(abs(u*2.-1.),square*3.)),1./(square*3.));a*=1.-smoothstep(r-.1,r+.04,abs(v)+.25*(br-.5));
 // Less paint: the bristles that carry least leave gaps first, more so towards the end.
 float dr=drag?dry*.3:smear?dry*.3:dry;a*=mix(1.,smoothstep(-.12,.10,br-.72*dr*(.35+.65*u)+.05),step(.01,dr));
 // Paint gathers along the sides. Where they are is read off the scan, because no two marks have the same outline.
 float low=1.,high=0.;for(int i=0;i<32;i++){float y=(float(i)+.5)/32.;if(SCAN(vec2(u,y),.5,2.5)>.5){low=min(low,y);high=max(high,y);}}
 float side=high>low?abs((f.y-low)/(high-low)*2.-1.):1.,ridge=smoothstep(.45,.95,side)*(smear?.6:.45);
 float two=0.;for(int i=0;i<5;i++)two+=SCAN(vec2(mix(u,(float(i)+.5)*.2,.7),f.y),0.,2.5)*.2;   // whole bristles share a color
 o0=vec4(br,clamp(.25+.55*br+ridge,0.,1.),smoothstep(.62,.3,.5+(two-.5)*2.2-.28*(u-.5)),a);}`,
    { marks: t, dry: 0, square: 3 },
  );

  // Washes instead of bristles. Red is how soon each part dries, green how much pigment settles there (0.5 = as mixed), blue
  // where the second color has run in, alpha how far inside the wash it is. Four kinds up: a wet wash with a soft edge, one that
  // dried with a dark edge, a dragged one with a ragged end, and a bloom, where water pushed the pigment outwards.
  const mWash = pass(
    `float fb(vec2 p){return vn(p)*.5+vn(p*2.1+7.)*.3+vn(p*4.3+3.)*.2;}
void main(){vec2 at=uv*4.,c=floor(at),f=at-c;float u=f.x*2.-1.,v=f.y*2.-1.,sd=c.x*17.3+3.+c.y*71.;vec2 p=vec2(u*2.,v)*1.6+sd;
 bool wet=c.y==0.,drag=c.y==2.,bloom=c.y==3.;float e=drag?5.:3.;
 float d=1.-pow(pow(abs(u),e)+pow(abs(v),e),1./e)-.16*fb(p*1.3)-(drag?.25*smoothstep(-.2,1.,u)*vn(vec2(v*9.+sd,u*2.)):.06*vn(p*7.));   // 0 at its edge
 float a=smoothstep(0.,wet?.42:.07,d),n=fb(p*.9+31.);
 float g=.5+.5*(n-.5)-.05*smoothstep(.1,.4,d);if(!wet)g+=.32*exp(-pow(max(d-.03,0.)/.05,2.));
 if(bloom){float q=length(vec2(u*1.3,v)-.3*vec2(vn(vec2(sd,1.))-.5,vn(vec2(sd,2.))-.5))-.42+.30*(vn(p*3.)-.5)+.12*(vn(p*8.)-.5);g+=.14*exp(-pow(q/.045,2.))-.10*smoothstep(.02,-.25,q);}
 o0=vec4(n,clamp(g,0.,1.),smoothstep(.35,.7,fb(p*.7+53.)),a*.75);}`,
    {},
  );

  // Route "post": anisotropic Kuwahara (Kyprianidis et al. 2009, polynomial weights 2010).
  const mKuw = pass(
    `uniform sampler2D ldr,flow;uniform vec2 res;uniform float radius;
void main(){vec4 f=texture(flow,uv);float th=.5*atan(f.y,f.x),A=clamp(f.z,0.,1.),a=radius*(1.+A),b=radius/(1.+A),c=cos(th),s=sin(th);
 mat2 SR=mat2(c/a,-s/b,s/a,c/b);int mx=int(sqrt(a*a*c*c+b*b*s*s)),my=int(sqrt(a*a*s*s+b*b*c*c));
 float zeta=2./radius,eta=(zeta+cos(.58))/(sin(.58)*sin(.58));vec4 m[8];vec3 sg[8];vec3 c0=texture(ldr,uv).rgb;
 for(int k=0;k<8;k++){m[k]=vec4(c0,1.)*.125;sg[k]=c0*c0*.125;}
 for(int y=0;y<=my;y++)for(int x=-mx;x<=mx;x++){if(y==0&&x<=0)continue;vec2 v=SR*vec2(x,y);float r2=dot(v,v);if(r2>1.)continue;
  vec2 o=vec2(x,y)/res;vec3 p=textureLod(ldr,uv+o,0.).rgb,q=textureLod(ldr,uv-o,0.).rgb;float w[8];float z,vx=zeta-eta*v.x*v.x,vy=zeta-eta*v.y*v.y;
  z=max(0.,v.y+vx);w[0]=z*z;z=max(0.,-v.x+vy);w[2]=z*z;z=max(0.,-v.y+vx);w[4]=z*z;z=max(0.,v.x+vy);w[6]=z*z;
  v=.70710678*vec2(v.x-v.y,v.x+v.y);vx=zeta-eta*v.x*v.x;vy=zeta-eta*v.y*v.y;
  z=max(0.,v.y+vx);w[1]=z*z;z=max(0.,-v.x+vy);w[3]=z*z;z=max(0.,-v.y+vx);w[5]=z*z;z=max(0.,v.x+vy);w[7]=z*z;
  float S=0.;for(int k=0;k<8;k++)S+=w[k];float g=exp(-3.125*r2)/max(S,1e-6);
  for(int k=0;k<8;k++){float wk=w[k]*g;m[k]+=vec4(p*wk,wk);sg[k]+=p*p*wk;int j=(k+4)&7;m[j]+=vec4(q*wk,wk);sg[j]+=q*q*wk;}}
 vec4 O=vec4(0.);for(int k=0;k<8;k++){vec3 M=m[k].rgb/m[k].w,V=abs(sg[k]/m[k].w-M*M);float w=1./(1.+pow(900.*(V.r+V.g+V.b),4.));O+=vec4(M,1.)*w;}
 o0=vec4(O.rgb/max(O.w,1e-9),1.);}`,
    { ldr: t, flow: t, res: new V2(), radius: 6 },
  );
  const mPost = pass(
    `uniform sampler2D src,flow;uniform vec2 res;uniform float len,vary,grain;
void main(){vec3 c=vec3(0.);float h=0.,W=0.;
 for(int s=-1;s<=1;s+=2){vec2 p=uv*res,d=vec2(0.);for(int i=0;i<14;i++){vec4 f=texture(flow,p/res);float t=.5*atan(f.y,f.x);vec2 e=vec2(cos(t),sin(t))*float(s);
   if(i>0&&dot(e,d)<0.)e=-e;d=e;float w=1.-float(i)/14.;c+=w*texture(src,p/res).rgb;h+=w*(vn(p/grain)*.6+vn(p/grain*2.3+9.)*.4);W+=w;p+=d*len/14.;}}
 c/=W;h/=W;h=clamp((h-.5)*3.2+.5,0.,1.);c*=1.+(h-.5)*.34*vary;o0=vec4(c,1.);o1=vec4(h*.75,0.,0.,1.);}`,
    { src: t, flow: t, res: new V2(), len: 20, vary: 0.5, grain: 2 },
    2,
  );

  // The end of both finishes: things to leave as they are, with a soft edge.
  const KEEP = `float a=see?textureLod(ldr,v,0.).a:1.;c=clamp(c,0.,1.);
 if(keeps){vec2 p=v*vec2(textureSize(gPos,0))-.5;ivec2 i=ivec2(floor(p));p-=vec2(i);vec4 k;
  for(int j=0;j<4;j++)k[j]=step(${SHARP}.5,texelFetch(gPos,clamp(i+ivec2(j&1,j>>1),ivec2(0),textureSize(gPos,0)-1),0).w);
  c=mix(c,paged?texture(page,uv).rgb:textureLod(ldr,v,0.).rgb,mix(mix(k.x,k.y,p.x),mix(k.z,k.w,p.x),p.y));}
`;
  const mFinish = pass(
    `uniform sampler2D col,hgt,ldr,gPos,page;uniform vec2 res;uniform float relief,sat,warm,canvas,unit,impasto;uniform bool see,keeps,paged;
float H(vec2 p){float h=texture(hgt,p).r;vec2 q=p*res/unit*1.15;float w=.5+.25*(sin(q.x*2.1)*sin(q.y*1.05+3.14159*step(0.,sin(q.x*1.05)))+sin(q.y*2.1)*.6);return h*relief+w*canvas*.11*(1.-.6*smoothstep(.2,.8,h));}
void main(){vec2 e=1./res,v=(uv-.5)/float(${OVER})+.5;float h=H(v);vec2 g=vec2(H(v+vec2(e.x,0.))-H(v-vec2(e.x,0.)),H(v+vec2(0.,e.y))-H(v-vec2(0.,e.y)));
 vec3 n=normalize(vec3(-g*1.7*unit,1.)),l=normalize(vec3(-.55,.65,.75)),c=texture(col,v).rgb;
 float d=dot(n,l)/l.z,sp=pow(max(0.,dot(n,normalize(l+vec3(0.,0.,1.)))),60.);float y=luma(c);
 c=mix(vec3(y),c,sat);c+=warm*mix(vec3(-.022,-.004,.035),vec3(.03,.012,-.03),smoothstep(.15,.8,y));
 c*=mix(1.,d,.62);c+=max(0.,sp-.42)*.10*relief;
 if(impasto>0.){float top=texture(hgt,v).r,dark=0.;   // paint between here and the lamp, higher than its light
  for(int i=1;i<=5;i++){float k=float(i)*1.1*unit;dark=max(dark,texture(hgt,v+vec2(-.65,.76)*k*e).r-top-.045*float(i));}
  c*=1.-impasto*min(.38,dark*1.2*relief)*(1.-.6*smoothstep(.7,1.,y));c+=impasto*relief*.16*smoothstep(.5,1.1,top)*max(0.,d-1.)*(.3+c);}
${KEEP} o0=vec4(c*a,a);}`,
    { col: t, hgt: t, ldr: t, gPos: t, page: t, keeps: false, paged: false, see: false, res: new V2(), relief: 1, sat: 1, warm: 0, canvas: 0.5, unit: 1, impasto: 0 },
  );
  // The finish for washes. The strokes hold the color that was mixed; here it becomes pigment on paper. Pigment only takes light
  // away, so its color is worked out as a density: twice as much of it is deeper and richer, never gray.
  const mPaper = pass(
    `uniform sampler2D col,hgt,ldr,gPos,page;uniform vec2 res;uniform vec3 ground;uniform float relief,sat,warm,canvas,unit,margin;uniform bool see,keeps,paged;
float tooth(vec2 q){return vn(q*.42)*.45+vn(q*.21+9.)*.3+vn(q*.9+4.)*.25;}   // how high the paper stands
vec3 thick(vec3 c){return -log(clamp(c,.015,1.));}
void main(){vec2 v=(uv-.5)/float(${OVER})+.5,q=v*res/unit;float t=tooth(q);vec2 g=vec2(tooth(q+vec2(1.,0.)),tooth(q+vec2(0.,1.)))-t;
 vec2 w=v+g*canvas*5.*unit/res;   // wet edges follow the paper
 vec3 c=texture(col,w).rgb;float m=1.+relief*1.5*(texture(hgt,w).r*2.-1.),y=luma(c);
 c=max(mix(vec3(y),c,sat),0.);c+=warm*mix(vec3(-.022,-.004,.035),vec3(.03,.012,-.03),smoothstep(.15,.8,y));
 vec3 D=thick(c);float d=dot(D,vec3(1./3.)),near=0.;
 for(int i=0;i<8;i++){float k=float(i)*.7854;near+=dot(thick(texture(col,w+vec2(cos(k),sin(k))*(i%2==0?3.:6.)*unit/res).rgb),vec3(1./24.));}
 m+=relief*1.1*clamp(d-near,-.12,.45);   // pigment is carried to where a dark wash ends
 float to=1.35*(1.-exp(-d*.75/1.35))*smoothstep(.02,.35,d);   // lights are paper, and no dark is black
 m+=canvas*(.5-t)*1.1*smoothstep(0.,.5,d)*(1.-.5*smoothstep(1.,2.,d));   // it settles in the hollows
 if(margin>0.){vec2 b=min(uv,1.-uv)*res/float(${OVER})/unit;float in_=min(b.x,b.y)-margin-.7*margin*(-.5+vn(q*.012)*.6+vn(q*.05+5.)*.3+vn(q*.3)*.1);m*=smoothstep(0.,2.5,in_)*(1.+.5*relief*exp(-pow(max(in_-3.,0.)/3.,2.)));}   // the washes stop short of the end of the sheet
 m*=1.-canvas*.8*smoothstep(.6,.75,t)*(1.-smoothstep(.12,.45,d));   // and a thin wash misses the peaks
 c=ground*exp(-D*to/max(d,1e-3)*max(m,0.));
 c*=1.+canvas*.6*dot(g,vec2(.6,-.7));c=clamp(c,0.,1.);
 ${KEEP} o0=vec4(c*a,a);}`,
    { col: t, hgt: t, ldr: t, gPos: t, page: t, keeps: false, paged: false, see: false, res: new V2(), ground: new THREE.Color(), relief: 1, sat: 1, warm: 0, canvas: 0.5, unit: 1, margin: 0 },
  );
  const mCopy = pass(`uniform sampler2D src;void main(){vec4 c=texture(src,(uv-.5)/float(${OVER})+.5);o0=vec4(c.rgb*c.a,c.a);}`, {
    src: t,
  });
  // What a stroke needs to know about the surface under each of its pixels, in a quarter of the space.
  const mNear = pass(
    // The object id is a whole number. Its fraction holds the form of see-through things in front.
    `uniform sampler2D gPos,gNor;uniform mat4 VP;void main(){ivec2 p=ivec2(gl_FragCoord.xy);vec4 a=texelFetch(gPos,p,0);
 o0=vec4(a.w<.5?0.:(VP*vec4(a.xyz,1.)).w,a.w+.4*min(texelFetch(gNor,p,0).w,1.),0.,1.);}`,
    { gPos: t, gNor: t, VP: m4() },
  );
  // How each stroke looks this frame: its size, its colors and which way it lies. Worked out once, because the ribbons need it
  // at every corner, and up to twice over.
  const mLook = pass(
    SURF +
      LAYER +
      OKLAB +
      FOLLOW +
      `layout(location=0) out uvec4 o0;layout(location=1) out uvec4 o1;
uniform sampler2D s0,s1,s2,ldr,flow,gNear;
uint packed(vec3 c){uvec3 u=uvec3(clamp(c,0.,1.)*vec3(2047.,2047.,1023.)+.5);return u.r|u.g<<11|u.b<<22;}
uint bytes(vec4 c){uvec4 u=uvec4(clamp(c,0.,1.)*255.+.5);return u.x|u.y<<8|u.z<<16|u.w<<24;}
uniform float widthPx,lengthPx,vary,loose,variety,byColour,mass,lift,tint,broken,mute,lost,body,calm,streak,impasto,accent,hold;uniform vec3 lights,shades;
// The colour a painter would mix for what is seen here. r: random, -0.5 to 0.5.
bool ownColor=false;   // ink is already a color of the painting
vec3 mixed(vec3 c,vec4 r){if(follow>0.&&!ownColor)c=followed(c,r);float y=luma(c),Y=max(0.,lift+(1.-lift)*y),v=Y*5.+.25+r.w*.2;
 Y=mix(Y,(floor(v)-.25+smoothstep(.25,.75,fract(v)))/5.,mass);vec3 k=(c-y)*min(1.6,(Y+.02)/(y+.02));
 k+=mute*(.8*max(0.,.7*(k.b-k.r))*vec3(.7,0.,-.7)+.7*max(0.,k.g-max(k.r,k.b))*vec3(.4,-.6,-.1));
 vec3 a=lights-luma(lights),b=shades-luma(shades);
 k=mix(k,b*min(1.,.35+1.6*Y),tint*(1.-smoothstep(.1,.45,Y)));k=mix(k,a,tint*.5*smoothstep(.55,.95,Y));
 k+=broken*.5*(.25+2.*Y*(1.-Y))*(r.x*vec3(1.,-.509,0.)+r.y*vec3(0.,-.194,1.));   // neither changes the lightness
 return clamp(Y+k,0.,1.);}
void main(){o0=o1=uvec4(0u);ivec2 ij=ivec2(gl_FragCoord.xy);int L=layerOf(ij.y);vec4 a=texelFetch(s0,ij,0);if(a.w==0.)return;vec3 q=proj(a.xyz);if(q.z<=0.)return;
 vec4 b=texelFetch(s1,ij,0),c=texelFetch(s2,ij,0);bool inked=b.w>=1.;ownColor=inked;b.w=fract(b.w);float lay=0.;
 float quiet=0.;if(calm>0.)quiet=textureLod(flow,q.xy,0.).z;
 // An accent: one in a few fine strokes, on a light or a dark that the form makes. On a flat surface it would be a pattern.
 if(accent>0.&&L==2&&!inked&&fract(b.w*57.)<.16){float y=luma(b.rgb),up=0.,down=0.,id=floor(texelFetch(gNear,ivec2(clamp(q.xy,0.,.99999)*res),0).y);vec3 N0=texelFetch(gNor,ivec2(clamp(q.xy,0.,.99999)*res),0).xyz;
  for(int i=0;i<4;i++){float w=float(i)*.7854;vec2 o=vec2(cos(w),sin(w))*widthPx*1.1/res;vec2 e=vec2(1.);bool same=true;float bent=1.;
   for(int j=0;j<2;j++){vec2 u=q.xy+o*(float(j)*2.-1.);ivec2 k=ivec2(clamp(u,0.,.99999)*res);same=same&&floor(texelFetch(gNear,k,0).y)==id;bent=min(bent,max(byColour,1.-dot(N0,texelFetch(gNor,k,0).xyz)));e[j]=y-luma(textureLod(ldr,u,log2(max(1.,widthPx*.25))).rgb);}
   if(same&&id>.5){bent=smoothstep(.0015,.012,bent);up=max(up,bent*min(e.x,e.y));down=max(down,bent*min(-e.x,-e.y));}}   // it must turn away on both sides
  // Only where light changes gently: a sharp change is a pattern, not form.
  lay=accent*(up>down?smoothstep(.02,.08,up)*(1.-smoothstep(.16,.26,up)):-.7*smoothstep(.05,.13,down)*(1.-smoothstep(.2,.3,down)))*(1.-quiet);}
 vec4 T=VP*vec4(c.xyz,0.);vec2 t=(T.xy-(q.xy*2.-1.)*T.w)*res;t=dot(t,t)>1e-12?normalize(t):vec2(1.,0.);   // its direction, as seen from here
 float k=SIZES[L];float mk=floor(c.w*4.);c.w=fract(c.w*4.);vec4 r=h42(vec2(b.w*913.,c.w*719.));
 float W=widthPx*k*(.75+.5*r.x)*.5,Ln=lengthPx*k*(.7+.6*r.y)*.5;
 float reach=max(Ln,W*1.1);   // how far off its surface it may paint: not further for a big stroke, or it spills onto what lies close by
 W*=mk==1.?1.25:mk==2.?.8:mk==3.?1.3:1.;Ln*=mk==1.?.75:mk==2.?1.35:mk==3.?.8:1.;   // about the same area each
 float g=exp2((c.w*2.-1.)*1.57*variety);W*=g;Ln*=g;
 if(inked)W*=.65;   // a line, not a dab
 // Calm strokes are broader, but not where they would reach across a change of color, such as the edge of a shadow.
 float wide=quiet;if(wide>0.){float off=0.;for(int i=0;i<4;i++){vec2 u=q.xy+(i<2?t*Ln*1.5:vec2(-t.y,t.x)*W*1.5)*(i%2==0?1.:-1.)/res;off=max(off,distance(textureLod(ldr,u,2.).rgb,b.rgb));}wide*=1.-smoothstep(.05,.14,off);}
 W*=(1.+.7*wide)*(1.+.5*abs(lay));Ln*=(1.+.7*wide)*(1.+.7*abs(lay));
 bool thin=L==3&&mk==1.;if(thin){W=max(W,1.2);Ln*=2.;}   // laid on a line or a dot of the picture
 Ln=max(Ln,W*1.1);
 float an=thin?0.:(r.z-.5)*.45*vary;t=mat2(cos(an),sin(an),-sin(an),cos(an))*t;
 // Stop at a sharp change of color on the same surface, such as the edge of a shadow. A slow change, as on a wall lit from one side,
 // does not count: that takes a jump between two neighbors out of the places looked at.
 vec4 own=vec4(0.);bool held=false;if(hold>0.&&L<3&&!inked){float jump=0.;vec3 mid=textureLod(ldr,q.xy,1.).rgb;
  for(int i=0;i<4;i++){vec2 o=(i<2?t*Ln:vec2(-t.y,t.x)*W)*(i%2==0?1.:-1.)/res;vec3 was=mid;
   for(int j=1;j<4;j++){vec3 e=textureLod(ldr,q.xy+o*float(j)/3.,1.).rgb;jump=max(jump,distance(e,was));was=e;}}
  float sure=hold*smoothstep(.08,.16,jump);if(sure>0.){held=true;own=vec4(mid,mix(1.,max(.05,.3*jump),sure));b.rgb=mix(b.rgb,mid,sure);}}   // the pool's color is a blur of both sides
 // How thick its paint is, then where its picture is on the brush texture: which column, which row, whether it is flipped, whether it
 // is laid on something thin, and whether it goes on last.
 float thick=mk==1.?.9:mk==2.?.55:mk==3.?1.3:1.,place=floor(r.w*4.)+4.*mk+(r.z>.5?0.:16.)+(thin?32.:0.)+(inked||lay!=0.?64.:0.)+(held?128.:0.);
 float neat=L==3?.5:1.,spill=loose*neat;   // the finest brush keeps to its shape and colour
 uint base=byColour>0.?packed(textureLod(ldr,q.xy,max(0.,log2(widthPx*k)-2.2)).rgb):0u;   // a drawn line is not the color of what it lies on
 vec3 seen=b.rgb;
 float light=smoothstep(.15,.8,luma(seen));
 spill+=lost*widthPx*k*1.5*(1.-smoothstep(.05,.2,distance(textureLod(ldr,q.xy,log2(max(2.,widthPx*1.2))).rgb,seen)));
 thick*=mix(1.,.3+1.1*light,max(body,impasto))*(1.-.6*quiet)*(1.+.8*abs(lay));
 b.rgb=mixed(seen,(h42(vec2(b.w*631.,c.w*241.))-.5)*(1.-.6*quiet));
 if(lay!=0.)b.rgb=clamp(lay>0.?mix(b.rgb,b.rgb*1.15+vec3(.17,.15,.11),lay):b.rgb*(1.+.45*lay),0.,1.);
 // The finest brush draws lines and dots, so its strokes keep off places of another color.
 if(L==3&&!inked){own.rgb=textureLod(ldr,q.xy,0.).rgb;if(thin)own.rgb=seen;own.w=max(.12,.5*distance(own.rgb,textureLod(ldr,q.xy,3.).rgb));}
 neat*=1.-.6*quiet;
 vec3 col=b.rgb;float y=luma(col),most=max(col.r,max(col.g,col.b)),least=min(col.r,min(col.g,col.b));r=h42(vec2(c.w*511.,b.w*377.))-.5;
 // Muted colors take smaller shifts of hue. On gray stone or water, full ones look like orange and blue confetti.
 float hue=mix(.3,1.,smoothstep(.15,.5,(most-least)/max(most,.04)));
 // The second color on the brush: what lies at the end of its way, and a warmer or cooler, lighter or darker mix of its own.
 vec3 two=col;if(streak>0.&&!inked){vec3 there=mixed(textureLod(ldr,q.xy+t*Ln*1.3/res,max(0.,log2(widthPx*k)-1.5)).rgb,(h42(vec2(b.w*631.,c.w*241.))-.5)*(1.-.6*quiet)),off=there-col;
  off*=held?0.:1.-smoothstep(.12,.3,length(off));float warm=r.w>0.?1.:-1.;
  two=col+streak*(off+(neat*(.12+.88*y)*(1.-.6*smoothstep(.75,1.,y))*(hue*warm*vec3(.17,.02,-.18)+(r.x>0.?.13:-.13))));neat*=1.-.35*streak;}
 col+=vary*neat*(r.x*.16*(.35+y)+hue*(vec3(r.y,-.25*r.y,-r.y)*.14*(.4+y)+vec3(.3*r.z,-r.z,.6*r.z)*.05));
 // Its direction before it bends, size, how far it may spill past an edge and reach off its surface, thickness and place.
 o0=uvec4(packSnorm2x16(t),packHalf2x16(vec2(W,Ln)),packHalf2x16(vec2(spill,min(Ln,reach))),packHalf2x16(vec2(thick,place)));
 o1=uvec4(packed(col),bytes(own),packed(two),base);}`,
    {
      ...surf(),
      rows: new THREE.Vector4(),
      s0: t,
      s1: t,
      s2: t,
      ldr: t,
      flow: t,
      gNear: t,
      byColour: 0,
      widthPx: 1,
      lengthPx: 1,
      vary: 1,
      variety: 0,
      loose: 4,
      mass: 0,
      lift: 0,
      tint: 0,
      lights: new THREE.Color(),
      shades: new THREE.Color(),
      broken: 0,
      mute: 0,
      lost: 0,
      body: 0,
      calm: 0,
      streak: 0,
      impasto: 0,
      accent: 0,
      hold: 0,
      tones: t,
      colors: Array.from({ length: COLORS }, () => new THREE.Vector4()),
      toMean: new V3(),
      toSpread: new THREE.Vector4(),
      toRange: new V2(),
      follow: 0,
      mottled: 0,
    },
    0,
  );
  return {
    mNear,
    mLook,
    mResolve,
    mTensor,
    mBlur,
    mFlow,
    mFocus,
    mTones,
    mUpdate,
    mMove,
    mKeep,
    mUnder,
    mBrush,
    mMarks,
    mWash,
    mKuw,
    mPost,
    mFinish,
    mPaper,
    mCopy,
  };
}

/** A pixel's place is the eye plus its distance times (across, up, 1) through this matrix. */
function raysOf(frame: Frame): THREE.Matrix3 {
  const back = frame.viewProjection.clone().invert(),
    ray = (x: number, y: number) => {
      const P = new V3(x, y, 0.5).applyMatrix4(back),
        far = new THREE.Vector4(P.x, P.y, P.z, 1).applyMatrix4(frame.viewProjection).w;
      return P.sub(frame.eye).divideScalar(far);
    },
    mid = ray(0, 0);
  return new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeBasis(ray(1, 0).sub(mid), ray(0, 1).sub(mid), mid));
}

function makeStrokes() {
  const mk = (
    geo: THREE.BufferGeometry,
    vs: string,
    fs: string,
    u: Values,
    blending: THREE.ShaderMaterialParameters,
    points: boolean,
  ): [THREE.Scene, THREE.RawShaderMaterial] => {
    const m = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: vs,
      fragmentShader: fs,
      uniforms: uniformsOf(u),
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      transparent: true,
      ...blending,
    });
    const o = points ? new THREE.Points(geo, m) : new THREE.Mesh(geo, m);
    o.frustumCulled = false;
    const s = new THREE.Scene();
    s.add(o);
    return [s, m];
  };
  const surf = {
    gPos: null,
    gNor: null,
    gDis: null,
    VP: new THREE.Matrix4(),
    rays: new THREE.Matrix3(),
    cam: new V3(),
    skyR: 1,
    back: 0,
    pxW: 1,
    res: new V2(),
  };
  // Each instance is a whole row of the pool, because GPUs waste much of their time on instances of only a few corners.
  // `resizePool` sets how many rows.
  const pts = new THREE.InstancedBufferGeometry(); // one point per stroke; x is its place in the row
  pts.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array(N * 3).map((_, i) => (i % 3 ? 0 : i / 3)), 3),
  );
  const [sCount, mCount] = mk(
    pts,
    HEAD +
      SURF +
      CELL +
      LAYER +
      `in vec3 position;uniform sampler2D s0,gNear;
void main(){ivec2 ij=ivec2(int(position.x),gl_InstanceID);vec4 a=texelFetch(s0,ij,0);int L=layerOf(ij.y);vec3 q=proj(a.xyz);gl_PointSize=1.;
 if(a.w<=0.||q.z<=0.||any(lessThan(q.xy,vec2(0.)))||any(greaterThanEqual(q.xy,vec2(1.)))){gl_Position=vec4(9.,9.,9.,1.);return;}
 // Paint that something has just passed in front of does not fill the place for what is there now. Most
 // strokes are not covered, and one small read shows that. The rest is only worked out for the others.
 vec2 there=texelFetch(gNear,ivec2(clamp(q.xy,0.,.99999)*vec2(textureSize(gNear,0))),0).xy;
 if(there.y>.5&&q.z>there.x+pxW*q.z*5.99){S s=surf(q.xy);if(q.z>proj(s.P).z+2.*length(s.D)+pxW*q.z*6./max(.2,dot(s.N,normalize(cam-s.P)))){gl_Position=vec4(9.,9.,9.,1.);return;}}
 gl_Position=vec4((vec2(cellTexel(q.xy,L))+.5)/vec2(2048.,512.)*2.-1.,0.,1.);}`,
    `precision highp float;out vec4 o;void main(){o=vec4(1.);}`,
    {
      ...surf,
      res: new V2(),
      VP: new THREE.Matrix4(),
      rays: new THREE.Matrix3(),
      cam: new V3(),
      s0: null,
      gNear: null,
      rows: new THREE.Vector4(),
      spacing: new THREE.Vector4(),
      coverage: 1,
      sparse: 0,
    },
    {
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      blendEquation: THREE.AddEquation,
    },
    true,
  );

  // Ribbons that bend along the flow, one per brush (z), each holding a version for every entry in `SEGMENTS`. `bend`
  // picks one, because a short stroke cannot show a finer bend. Each version holds a row of strokes; z is also 8 times the
  // place in the row.
  const pos: number[] = [],
    idx: number[] = [];
  for (const seg of SEGMENTS)
    for (let n = 0; n < N; n++) {
      const at = pos.length / 3;
      for (let i = 0; i <= seg; i++) for (const y of [-1, 1]) pos.push((i / seg) * 2 - 1, y, n * 8);
      for (let i = 0; i < seg; i++) {
        const a = at + i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  // The last two hold the outlines, which only the finer brushes draw. Their z is 4 more than their brush's.
  const ribbons = [0, 1, 2, 3, 6, 7].map((layer) => {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(pos.map((x, i) => (i % 3 < 2 ? x : x + layer))), 3),
    );
    g.setIndex(idx);
    return g;
  });
  const [sStroke, mStroke] = mk(
    ribbons[0],
    HEAD +
      SURF +
      LAYER +
      `in vec3 position;uniform sampler2D s0,flow,gNear;uniform highp usampler2D k0,k1;uniform bool reversed;uniform float curl;
// What a stroke hands to its pixels. Laptop and phone GPUs write this to memory for every corner of every stroke, so it is
// packed: colours as whole numbers, small values in pairs.
out vec2 vT;flat out vec4 vPlane;flat out float vId;flat out uvec3 vA;
#ifndef CORE
flat out uvec3 vB;   // its color, the color it must keep to, its second color
#elif defined(HOLD)
flat out uint vOwn;   // the color it must keep to
#endif
#ifdef BY_COLOUR
flat out uint vBase;
#endif
#ifdef WASH
flat out float vSheer;   // how much of what is under it a wash hides
#endif
vec2 dirOf(vec2 d){float t=.5*atan(d.y,d.x);return vec2(cos(t),sin(t));}
void main(){int z8=int(position.z),L=z8&3,first=(L==0?0:rows[L-1])*${N},n=gl_InstanceID*${N}+(z8>>3);
#ifdef CORE
 n=rows[L]*${N}-1-first-n;   // topmost first
#endif
 n+=first;ivec2 ij=ivec2(n%${N},n/${N});gl_Position=vec4(9.,9.,9.,1.);uvec4 how=texelFetch(k0,ij,0);if(how.y==0u)return;   // an empty slot
 int place=int(unpackHalf2x16(how.w).y);bool top=(z8&4)>0,thin=(place&32)>0;if((place&64)>0!=top)return;   // outlines and accents go on last
 vec4 a=texelFetch(s0,ij,0);vec3 q=proj(a.xyz);
 vec2 t=normalize(unpackSnorm2x16(how.x)),size=unpackHalf2x16(how.y),room=unpackHalf2x16(how.z);float W=size.x,Ln=size.y;
 vec2 p=q.xy*res,at=position.xy*(thin?1.:.94);   // the brush texture is clear beyond this
 float sg=sign(at.x);vec2 d=t*(sg==0.?1.:sg);float left=abs(at.x)*Ln,h=Ln*.25;
 for(int i=0;i<4;i++){float s=min(h,left);if(s<=0.)break;p+=d*s;left-=s;vec2 e=dirOf(textureLod(flow,p/res,0.).xy);if(dot(e,d)<0.)e=-e;d=normalize(mix(d,e,.55*(thin?0.:curl)*smoothstep(-.1,.5,dot(e,d))));}
 vec2 f=sg<0.?-d:d;p+=vec2(-f.y,f.x)*W*at.y;
 ivec2 on=ivec2(clamp(q.xy,0.,.99999)*res);vec3 N=texelFetch(gNor,on,0).xyz;   // the surface it lies on
 vT=at*.5+.5;vPlane=vec4(N*rays,dot(cam-a.xyz,N))/(room.y*pxW*q.z);vId=texelFetch(gNear,on,0).y;   // in units of how far it may reach
 vA=uvec3(packUnorm2x16(q.xy*.5+.25),packHalf2x16(vec2(a.w,room.x)),how.w);
#ifndef CORE
 uvec4 paint=texelFetch(k1,ij,0);vB=paint.xyz;
#ifdef BY_COLOUR
 vBase=paint.w;
#endif
#endif
#if defined(CORE) && defined(BY_COLOUR)
 vBase=texelFetch(k1,ij,0).w;
#endif
#if defined(CORE) && defined(HOLD)
 vOwn=texelFetch(k1,ij,0).y;
#endif
#ifdef WASH
 vSheer=L==0?1.:L==1?.1+.5*smoothstep(.35,.9,room.x):.7;   // quiet places are left to the broad washes
#endif
 // Later strokes are nearer. The visible paint sits half a step in front of its own core, so it is never hidden by it.
 float order=float(n)+1.;
#ifndef CORE
 order+=.5;
#endif
 float z=top?-1.:1.-2.*order/float(rows.w*${N}+2);
 gl_Position=vec4(p/res*2.-1.,reversed?.5-.5*z:z,1.);}`,
    `precision highp float;precision highp int;precision highp sampler2D;
in vec2 vT;flat in vec4 vPlane;flat in float vId;flat in uvec3 vA;
#ifndef CORE
flat in uvec3 vB;uniform float streak;
#elif defined(HOLD)
flat in uint vOwn;
#endif
vec3 unpacked(uint c){return vec3(c&2047u,c>>11&2047u,c>>22)/vec3(2047.,2047.,1023.);}
vec4 unbytes(uint c){return vec4(c&255u,c>>8&255u,c>>16&255u,c>>24)/255.;}
uniform sampler2D brush,gNear,ldr;uniform vec2 res;uniform float vary;
#ifdef BY_COLOUR
uniform float byColour,colourLod;flat in uint vBase;
#endif
#ifdef WASH
flat in float vSheer;
#endif
layout(location=0) out vec4 o0;layout(location=1) out vec4 o1;
void main(){vec2 middle=(unpackUnorm2x16(vA.x)*2.-.5)*res,now=unpackHalf2x16(vA.y),paint=unpackHalf2x16(vA.z);float life=now.x,spill=now.y;int place=int(paint.y);bool thin=(place&32)>0,held=place>127;place&=31;
 float up=clamp(vT.y,.01,.99);if(place>15)up=1.-up;
 vec4 b=texture(brush,.25*vec2(float(place&3)+clamp(vT.x,.004,.996),float(place>>2&3)+up),-.25);float a=smoothstep(.15,.6,b.a);
 float grown=clamp(abs(life),0.,1.);if(life>0.)a*=1.-smoothstep(grown*1.25-.2,grown*1.25,vT.x+.1*(b.r-.5));   // laid down from one end
 if(life<0.)a*=smoothstep(0.,.25,grown*1.25-b.r);                                                              // lifts off bristle by bristle
 if(a<.01)discard;
 vec2 to=middle-gl_FragCoord.xy;float D=length(to);vec2 at=(gl_FragCoord.xy+to/max(D,1.)*min(spill*(.4+1.2*b.r),D))/res;     // may spill this far past an edge
 if(!thin){vec2 s=texelFetch(gNear,ivec2(clamp(at,0.,.99999)*res),0).xy;if((s.y<.5)!=(vId<.5))discard;   // distance and object there
 if(vId>.5){float off=abs(s.x*dot(vPlane.xyz,vec3(at*2.-1.,1.))+vPlane.w),tol=(abs(s.y-vId)<.5?1.1:.22);a*=1.-smoothstep(tol*.8,tol*1.2,off);if(a<.01)discard;}
 a*=1.-smoothstep(.06,.12,abs(fract(s.y)-fract(vId)));if(a<.01)discard;}   // stops at the rim of a glass. A thin line is held by its color alone
#if defined(CORE) && defined(HOLD)
 vec4 own=unbytes(vOwn);
#elif !defined(CORE)
 vec4 own=unbytes(vB.y);
#endif
#if !defined(CORE) || defined(HOLD)
 if(own.w>0.){a*=1.-smoothstep(own.w,own.w*2.,distance(textureLod(ldr,held?at:gl_FragCoord.xy/res,0.).rgb,own.rgb));if(a<.01)discard;}
#endif
#ifdef BY_COLOUR
 a*=1.-smoothstep(.16,.34,distance(textureLod(ldr,at,colourLod).rgb,unpacked(vBase)))*byColour;if(a<.01)discard;
#endif
#ifdef CORE
 if(a<.995)discard;   // only solid paint can hide what is under it
#endif
#ifdef CORE
 o0=o1=vec4(0.);
#else
 vec3 c=unpacked(vB.x);
 if(streak>0.)c=mix(c,unpacked(vB.z),b.b);
#ifdef WASH
 a*=abs(vSheer);float height=mix(.5,b.g,min(paint.x*1.5,1.)*(vSheer<1.?.5:1.));   // how much pigment, not how thick it is
#else
 c*=(1.+(b.r-.5)*(.16+.2*vary));float height=b.g*paint.x;
#endif
 o0=vec4(c*a,a);o1=vec4(height*a,0.,0.,a);
#endif
}`,
    {
      ...surf,
      res: new V2(),
      VP: new THREE.Matrix4(),
      rays: new THREE.Matrix3(),
      cam: new V3(),
      s0: null,
      k0: null,
      k1: null,
      rows: new THREE.Vector4(),
      gNear: null,
      reversed: false,
      flow: null,
      brush: null,
      ldr: null,
      byColour: 0,
      colourLod: 0,
      curl: 1,
      vary: 1,
      streak: 0,
    },
    {
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendEquation: THREE.AddEquation,
    },
    false,
  );
  mStroke.depthTest = true; // against the solid paint that `mCore` finds
  // Most paint ends up buried under later strokes. Before any of it is drawn, `mCore` marks how high the solid parts of
  // the broader brushes reach, so that the GPU can skip everything below. The picture is the same either way.
  const mCore = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: mStroke.vertexShader,
    fragmentShader: mStroke.fragmentShader,
    uniforms: mStroke.uniforms,
    defines: { CORE: '' },
    side: THREE.DoubleSide,
    transparent: true,
    blending: THREE.NoBlending,
    colorWrite: false,
  });
  sStroke.clear();
  const add = (ribbon: number, mat: THREE.Material, order: number) => {
    const o = new THREE.Mesh(ribbons[ribbon], mat);
    o.frustumCulled = false;
    o.renderOrder = order;
    sStroke.add(o);
    return o;
  };
  const cores = SIZES.map((_, layer) => add(layer, mCore, -1 - layer)); // topmost first, so they hide each other too
  SIZES.forEach((_, layer) => add(layer, mStroke, layer));
  const lines = [4, 5].map((ribbon) => add(ribbon, mStroke, ribbon));
  return { sCount, mCount, sStroke, mStroke, mCore, ribbons, cores, lines };
}

export class Painter {
  /** Live settings. */
  readonly p: PaintSettings;
  /** Rough size of the scene in world units; sets the scale of the Swirl flow. 0 = judge it from the first frame after `repaint`. */
  scale = 0;
  /** Take the colors as the canvas would show them: the renderer's tone mapping and color space, and shaders that ignore both.
   *  Otherwise the painter does its own tone mapping. */
  followTone = false;
  /** The most pixels to paint at full quality. A larger picture is painted at this size and finished at its own. */
  maxPixels = Infinity;
  /** Most strokes the painter may keep. Where a small brush would need more, it paints with a slightly larger one. */
  maxStrokes = 262144;
  /** Edge smoothing (MSAA) for the picture under the paint. Takes effect at the next `setSize`. `Quality` can lower it. */
  samples = 4;
  /** Which objects to leave as the scene shows them, with all that is in them. Null paints everything. */
  set sharp(test: ((o: THREE.Object3D) => boolean) | null) {
    this.surfaces.sharp = test;
  }
  get sharp(): ((o: THREE.Object3D) => boolean) | null {
    return this.surfaces.sharp;
  }
  /** Set this to time each part of a frame on the GPU. */
  timer: PassTimer | null = null;
  /** Changes what the painter knows about a scene before it paints it. For testing how little it can work from. */
  filter: ((frame: Frame) => Frame) | null = null;
  /** Paint in the colors of a painting that `study` looked at. */
  palette: Palette | null = null;
  /** How far the painting has come: 0 is a sketch on bare canvas and 1 is finished. It may go up and down, at any speed. */
  progress = 1;
  /** Size of the painting in pixels, with its margin. Smaller than the visible picture when the quality is lowered. */
  w = 0;
  h = 0;
  frame = 0;
  private quality = FULL_QUALITY;
  /** What `setSize` was given, and the same with the margin. */
  private seen = [0, 0];
  private full = [0, 0];
  /** Where the brush is on its way to `quality`, and the seconds left until it gets there. */
  private broader = 1;
  private thinner = 1;
  private settle = 0;
  /** Drop the rows of the pool that the new quality has no use for, once it has settled. */
  private trim = false;
  private sinceReset = 0;
  /** What `scale` was judged to be, or 0 until something can be seen. */
  private judged = 0;
  /** The `dry`, `square` and `real` that the brush texture was made with. */
  private brushed = [NaN, NaN, NaN];
  /** Scans of real brush marks, once they are decoded. Until then strokes use made-up ones. */
  private marks: THREE.Texture | null = null;
  /** Settles when the scans are ready. */
  readonly ready: Promise<void>;
  private gone = false;
  private wipe = true;
  /** The last frame's `viewProjection`. */
  private before = new THREE.Matrix4();
  /** The page behind the canvas shows where the scene is empty. */
  private see = false;
  /** The page's own picture, at full size, while `paintOver` runs. */
  private page: THREE.Texture | null = null;
  private readonly r: THREE.WebGLRenderer;
  private readonly cam1 = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: THREE.Mesh;
  private readonly qs = new THREE.Scene();
  private readonly surfaces: Surfaces;
  private readonly f = (type: THREE.TextureDataType, o: THREE.RenderTargetOptions = {}): THREE.RenderTargetOptions => ({
    type,
    format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: false,
    ...o,
  });
  /** The row where each brush begins, then the end. */
  private rows = [0, 0, 0, 0, 0];
  private state!: [Target, Target];
  /** What `mLook` works out for each of its strokes. */
  private dressed!: Target;
  private readonly count: Target;
  private readonly brush: Target;
  private rts: Target[] = [];
  private sceneRT!: Target;
  private gRT!: Target;
  private ldr!: Target;
  private tenA!: Target;
  private tenB!: Target;
  private ten!: Target;
  private flow!: Target;
  private readonly focus: Target;
  private readonly tones: Target;
  private near!: Target;
  private paint!: Target;
  private kuw!: Target;
  private postRT!: Target;
  private readonly m: ReturnType<typeof makeMaterials>;
  /** How many brushes, from the broadest, may hide the paint under them so that it is skipped. 0 draws everything. It changes
   *  the speed, not the picture: each brush added skips more pixels, but its strokes are worked out twice. */
  skipHidden = 2;
  private readonly sCount: THREE.Scene;
  private readonly mCount: THREE.RawShaderMaterial;
  private readonly sStroke: THREE.Scene;
  private readonly mStroke: THREE.RawShaderMaterial;
  private readonly mCore: THREE.RawShaderMaterial;
  private readonly ribbons: THREE.InstancedBufferGeometry[];
  private readonly cores: THREE.Mesh[];
  private readonly lines: THREE.Mesh[];

  constructor(renderer: THREE.WebGLRenderer) {
    this.r = renderer;
    this.surfaces = new Surfaces(renderer);
    if (!renderer.extensions.has('EXT_color_buffer_float'))
      throw new Error('This device cannot render to float textures, which the brushstrokes need.');
    renderer.extensions.has('EXT_float_blend');
    this.p = { ...STYLES.Dabs, repaint: 0, warm: 0.5, canvas: 0.5 };
    this.quad = new THREE.Mesh(
      new THREE.BufferGeometry().setAttribute(
        'position',
        new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
      ),
    );
    this.quad.frustumCulled = false;
    this.qs.add(this.quad);
    const f = this.f;
    this.focus = new THREE.WebGLRenderTarget(1, 1, f(THREE.HalfFloatType));
    this.tones = new THREE.WebGLRenderTarget(3, 1, f(THREE.HalfFloatType));
    this.count = new THREE.WebGLRenderTarget(2048, 512, f(THREE.HalfFloatType));
    // Each brush gets twice as many pixels along as across, about the shape of a stroke, so that the GPU needs fewer reads.
    this.brush = new THREE.WebGLRenderTarget(
      2048,
      1024,
      f(THREE.UnsignedByteType, {
        minFilter: THREE.LinearMipmapLinearFilter,
        magFilter: THREE.LinearFilter,
        generateMipmaps: true,
        anisotropy: 4,
      }),
    );
    this.ready = loadMarks().then(
      (marks) => {
        if (this.gone) marks.dispose();
        else this.marks = marks;
      },
      () => {}, // strokes keep their made-up marks
    );
    this.m = makeMaterials();
    ({
      sCount: this.sCount,
      mCount: this.mCount,
      sStroke: this.sStroke,
      mStroke: this.mStroke,
      mCore: this.mCore,
      ribbons: this.ribbons,
      cores: this.cores,
      lines: this.lines,
    } = makeStrokes());
    this.resizePool(SIZES.map(() => 1));
    this.setSize(1280, 720);
    renderer.domElement.addEventListener('webglcontextrestored', this.restored);
  }

  /** Free everything the painter keeps on the GPU. Do not use it afterwards. The renderer and the scenes are not touched. */
  dispose(): void {
    this.gone = true;
    this.marks?.dispose();
    this.r.domElement.removeEventListener('webglcontextrestored', this.restored);
    for (const t of [...this.rts, ...this.state, this.dressed, this.count, this.focus, this.tones, this.brush]) t.dispose();
    this.surfaces.dispose();
    for (const m of [...Object.values(this.m), this.mCount, this.mStroke, this.mCore]) m.dispose();
    const points = this.sCount.children[0] as THREE.Points;
    for (const g of [this.quad.geometry, points.geometry, ...this.ribbons]) g.dispose();
  }
  /** The browser took the GPU away for a while. three.js makes the textures again, but empty. */
  private readonly restored = (): void => {
    this.brushed = [NaN, NaN, NaN];
    this.repaint();
  };

  /** Change how much work goes into each frame. The strokes stay, and ease over to their new size and number. */
  setQuality(quality: Quality): void {
    if (quality === this.quality) return;
    this.quality = quality;
    if (quality.broader !== this.broader || quality.coverage !== this.thinner) {
      this.settle = SETTLE;
      this.trim = true;
    }
    this.setSize(this.seen[0], this.seen[1]);
  }
  /** True while a change of quality is still on its way, so frame times do not yet show what it saves. */
  get settling(): boolean {
    return this.settle > 0;
  }

  /** Size of the visible picture, in pixels. */
  setSize(w: number, h: number): void {
    const big = (n: number, k: number) => Math.max(16, Math.round(n * k * OVER)),
      k = Math.sqrt(this.quality.pixels * Math.min(1, this.maxPixels / (w * h))),
      samples = Math.min(this.samples, this.quality.samples);
    this.seen = [w, h];
    this.full = [big(w, 1), big(h, 1)];
    w = big(w, k);
    h = big(h, k);
    if (this.w === w && this.h === h && this.sceneRT.samples === samples) return;
    this.w = w;
    this.h = h;
    const old = this.rts,
      was = this.paint as Target | undefined;
    const f = this.f,
      H = THREE.HalfFloatType,
      lin = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    const mip = { minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true };
    const rt = (W: number, HH: number, o: THREE.RenderTargetOptions) => new THREE.WebGLRenderTarget(W, HH, o),
      hw = w >> 1,
      hh = h >> 1,
      stencilBuffer = !!this.r.getContextAttributes()?.stencil;
    this.sceneRT = rt(w, h, f(H, { ...lin, depthBuffer: true, stencilBuffer, samples }));
    this.gRT = rt(w, h, f(THREE.FloatType, { count: 3, depthBuffer: true, stencilBuffer }));
    // Only position needs full precision. This makes the target a third smaller.
    this.gRT.textures[1].type = this.gRT.textures[2].type = H;
    this.ldr = rt(w, h, f(THREE.UnsignedByteType, mip));
    this.tenA = rt(hw, hh, f(H, lin));
    this.tenB = rt(hw, hh, f(H, lin));
    this.ten = rt(hw, hh, f(H, mip));
    this.flow = rt(hw, hh, f(H, lin));
    this.near = rt(w, h, f(THREE.FloatType, { format: THREE.RGFormat }));
    this.paint = rt(w, h, f(H, { ...lin, count: 2, depthBuffer: true }));
    this.paint.textures[1].format = THREE.RedFormat; // paint height; blending uses the alpha the shader writes
    this.kuw = rt(w, h, f(H, lin));
    this.postRT = rt(w, h, f(H, { ...lin, count: 2 }));
    this.rts = [
      this.sceneRT,
      this.gRT,
      this.ldr,
      this.tenA,
      this.tenB,
      this.ten,
      this.flow,
      this.near,
      this.paint,
      this.kuw,
      this.postRT,
    ];
    // Strokes are placed by looking at the last frame's paint. Without it, they would take the whole canvas for bare.
    if (was) {
      const target = this.r.getRenderTarget();
      this.run(this.m.mKeep, this.paint, { col: was.textures[0], hgt: was.textures[1] });
      this.r.setRenderTarget(target);
    }
    for (const t of old) t.dispose();
  }

  /** Give each brush size this many rows of strokes, keeping the strokes already painted. */
  private resizePool(size: number[]): void {
    const rows = [0];
    for (const n of size) rows.push(rows[rows.length - 1] + n);
    const total = rows[rows.length - 1],
      pool = () => new THREE.WebGLRenderTarget(N, total, this.f(THREE.FloatType, { count: 3 })),
      old = this.state as [Target, Target] | undefined;
    this.state = [pool(), pool()];
    if (old) {
      const [s0, s1, s2] = old[0].textures;
      this.run(this.m.mMove, this.state[0], { s0, s1, s2, rows: rows.slice(1), was: this.rows.slice(1) });
      for (const t of old) t.dispose();
    }
    (this.dressed as Target | undefined)?.dispose();
    this.dressed = new THREE.WebGLRenderTarget(
      N,
      total,
      this.f(THREE.UnsignedIntType, { count: 2, format: THREE.RGBAIntegerFormat, internalFormat: 'RGBA32UI' }),
    );
    this.rows = rows;
    const points = this.sCount.children[0] as THREE.Points<THREE.InstancedBufferGeometry>;
    points.geometry.instanceCount = total;
    this.ribbons.forEach((g, i) => (g.instanceCount = size[i < 4 ? i : i - 2]));
  }

  /** Bend each brush in as many pieces as its usual length can show. `length` is the broadest brush's, in 800ths of the height. */
  private bend(length: number): void {
    this.ribbons.forEach((g, i) => {
      const px = (length * SIZES[i < 4 ? i : i - 2]) / SIZES[0],
        k = px > 45 ? 0 : px > 24 ? 1 : px > 12 ? 2 : 3,
        before = SEGMENTS.slice(0, k).reduce((a, b) => a + b, 0);
      g.setDrawRange(before * 6 * N, SEGMENTS[k] * 6 * N);
    });
  }

  /**
   * Make room for the strokes this brush needs. Returns the brush size to use, larger if they would be too many, and how
   * many rows of each brush to keep strokes in.
   */
  private fitPool(size: number, coverage: number, unit: number): { size: number; keep: number[] } {
    const most = Math.floor(this.maxStrokes / N),
      sum = (a: number[]) => a.reduce((x, y) => x + y),
      fit = (size: number, coverage: number) => {
        const want = (s: number) =>
          SPACING.map((d, i) => {
            const share = SHARE[i] * SPARE * coverage * (1 - this.p.sparse * THIN_OUT[i]);
            return Math.ceil((share * this.w * this.h) / (d * s * unit) ** 2 / N);
          });
        let need = want(size);
        if (sum(need) > most) {
          size *= Math.sqrt(sum(need) / (most - SIZES.length)); // the spare rows allow for rounding up
          need = want(size);
        }
        return { size, need };
      },
      roomy = (need: number[]) => {
        const more = need.map((n) => Math.ceil(n * 1.15));
        return sum(more) > most ? need : more;
      },
      now = fit(size, coverage),
      have = SIZES.map((_, i) => this.rows[i + 1] - this.rows[i]);
    let need = now.need,
      keep = have;
    if (this.trim) {
      // On the way to another quality. Make room for the end at once if it needs more, or empty the rows it has no use
      // for and then drop them, because even an empty slot costs time.
      const { broader, coverage: share } = this.quality,
        goal = fit(Math.max(0.6, this.p.size * broader), this.p.coverage * share).need;
      if (this.settle > 0) {
        need = need.map((n, i) => Math.max(n, goal[i]));
        keep = roomy(goal);
      } else {
        this.trim = false;
        if (sum(have) > sum(roomy(goal))) this.resizePool(roomy(goal));
        return { size: now.size, keep: roomy(goal) };
      }
    }
    // Grow a little past the need, and shrink only when far too big, so dragging a slider rarely resizes.
    if (need.some((n, i) => n > have[i]) || sum(have) > sum(need) * 2) this.resizePool(roomy(need));
    else return { size: now.size, keep };
    return { size: now.size, keep: this.trim ? keep : roomy(need) };
  }

  /** Wipe the canvas and paint it again from blank. */
  repaint(): void {
    this.sinceReset = 0;
    this.judged = 0;
    this.wipe = true;
  }

  private run(mat: THREE.RawShaderMaterial, rt: Target | null, set: Values = {}): void {
    this.set(mat, set);
    this.quad.material = mat;
    this.r.setRenderTarget(rt);
    this.r.render(this.qs, this.cam1);
  }
  private set(mat: THREE.RawShaderMaterial, set: Values): void {
    for (const k in set) if (mat.uniforms[k]) mat.uniforms[k].value = set[k];
  }

  /** Rough size of the scene: the middle distance of what the camera sees, from a few rows of the picture. 1 if it sees nothing. */
  private judge(camera: THREE.Camera): number {
    if (this.judged) return this.judged;
    const { w, h } = this,
      eye = new V3().setFromMatrixPosition(camera.matrixWorld),
      row = new Float32Array(w * 4),
      far: number[] = [];
    for (let i = 1; i < 8; i++) {
      this.r.readRenderTargetPixels(this.gRT, 0, Math.floor((h * i) / 8), w, 1, row);
      for (let x = 0; x < w * 4; x += 16)
        if (row[x + 3] > 0.5) far.push(Math.hypot(row[x] - eye.x, row[x + 1] - eye.y, row[x + 2] - eye.z));
    }
    this.judged = far.sort((a, b) => a - b)[far.length >> 1] ?? 0;
    return this.judged || 1;
  }

  /**
   * A camera without perspective, as one with an extremely long lens. Everything after the surface pass can then work in one
   * way. It stands so far back that things land within a small part of a pixel of where they are in the picture.
   */
  private parallel(
    camera: THREE.OrthographicCamera,
  ): Pick<Frame, 'viewProjection' | 'eye' | 'far' | 'pixel' | 'scale' | 'back'> {
    const P = camera.projectionMatrix.elements,
      tall = 2 / Math.abs(P[5]), // the height of the picture in the world
      depth = this.judge(camera) * (this.judged ? 1 : (camera.near + camera.far) / 2), // where the two agree exactly
      D = tall * 1e4,
      toward = new V3().setFromMatrixColumn(camera.matrixWorld, 2).normalize(),
      w = D - depth,
      // prettier-ignore
      M = new THREE.Matrix4().set(
        D * P[0], D * P[4], -P[12], P[12] * w,
        D * P[1], D * P[5], -P[13], P[13] * w,
        0, 0, -1, w - D / 2,
        0, 0, -1, w,
      ); // depth is not used, but this must have an inverse
    return {
      viewProjection: M.multiply(camera.matrixWorldInverse),
      eye: new V3().setFromMatrixPosition(camera.matrixWorld).addScaledVector(toward, w),
      far: Math.max(D * 0.4, (D + camera.far) / 3), // four times this is the sky: near enough to keep its place exactly
      pixel: tall / (D * this.h),
      scale: this.scale || tall * 1.5,
      back: D - tall * 1.5, // compare distances as if seen through an ordinary lens
    };
  }

  /** Let the camera see the margin too. Returns how to undo it. */
  private widen(camera: THREE.PerspectiveCamera | THREE.OrthographicCamera): () => void {
    // three.js turns a camera round on first use when depth is reversed. Do it now, or it would undo the margin below.
    if (
      this.r.capabilities.reversedDepthBuffer &&
      !(camera as unknown as { reversedDepth: boolean }).reversedDepth
    ) {
      (camera as unknown as { _reversedDepth: boolean })._reversedDepth = true;
      camera.updateProjectionMatrix();
    }
    const P = camera.projectionMatrix,
      P0 = P.clone();
    for (const i of [0, 1, 4, 5, 8, 9, 12, 13]) P.elements[i] /= OVER; // all of x and y, as the picture may be off center
    camera.projectionMatrixInverse.copy(P).invert();
    return () => {
      P.copy(P0);
      camera.projectionMatrixInverse.copy(P).invert();
    };
  }

  /** Where the surfaces are and how they moved, for a camera with the margin. `first` is false to add to what is there. */
  private survey(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
    first = true,
  ): Omit<Frame, 'picture'> {
    this.surfaces.draw(scene, camera, this.gRT, first);
    const right = new V3(),
      up = new V3();
    camera.matrixWorld.extractBasis(right, up, new V3());
    const [position, normal, motion] = this.gRT.textures,
      seen = { position, normal, motion, right, up, byColour: 0 };
    return camera instanceof THREE.OrthographicCamera
      ? { ...seen, ...this.parallel(camera) }
      : {
          ...seen,
          viewProjection: new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
          eye: new V3().setFromMatrixPosition(camera.matrixWorld),
          far: Math.min(camera.far, 1e12),
          pixel: 2 / (camera.projectionMatrix.elements[5] * this.h),
          scale: this.scale || this.judge(camera),
        };
  }

  /**
   * Runs `draw`, which draws the scene, without the copies in crowds that lie out of view. The picture stays the same. Returns how
   * many triangles were left out.
   */
  readonly spare = (scene: THREE.Scene, camera: THREE.PerspectiveCamera | THREE.OrthographicCamera, draw: () => void, wide = false): number => {
    const { crowds } = this.surfaces;
    crowds.spared = 0;
    crowds.during(scene, camera, () => (wide ? () => {} : this.widen(camera)), draw);
    return crowds.spared;
  };

  /** The surfaces of a scene that something else draws. Together with its finished picture, `paintOver` can paint it. */
  look(scene: THREE.Scene, camera: THREE.PerspectiveCamera | THREE.OrthographicCamera, first: boolean): Omit<Frame, 'picture'> {
    const r = this.r,
      auto = r.autoClear,
      tm = r.toneMapping,
      restore = this.widen(camera);
    r.autoClear = false;
    r.toneMapping = THREE.NoToneMapping;
    try {
      return this.survey(scene, camera, first);
    } finally {
      restore();
      r.autoClear = auto;
      r.toneMapping = tm;
    }
  }

  /** Paint over a finished picture of the visible size, in display colors. Its margin is mirrored from its edges. */
  paintOver(picture: THREE.Texture, known: Omit<Frame, 'picture'>, dt: number): void {
    this.see = true; // whatever the page's own steps left clear
    this.run(this.m.mResolve, this.ldr, { src: picture, see: true, shown: true, margin: true });
    const frame = { ...known, picture: this.ldr.texture };
    this.page = picture;
    this.paintFrame(this.filter ? this.filter(frame) : frame, dt);
    this.page = null;
  }

  /** Draw one frame. Call this instead of `renderer.render()`. `split` (0 to 1) places the divider in 'compare'. */
  render(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
    dt: number,
    view: View = 'strokes',
    split = 0.5,
    target: Target | null = null,
    exposure = 1,
  ): void {
    const r = this.r,
      auto = r.autoClear,
      tm = r.toneMapping;
    r.autoClear = false;
    if (!this.followTone) r.toneMapping = THREE.NoToneMapping;
    // three.js leaves colors linear in a render target, except in one that it takes for a headset's display. Shaders that write
    // display colors themselves, as many do, would come out too bright.
    (this.sceneRT as { isXRRenderTarget?: boolean }).isXRRenderTarget = this.followTone;
    this.sceneRT.texture.colorSpace = this.followTone ? r.outputColorSpace : THREE.NoColorSpace;
    const narrow = this.widen(camera);
    const restore = () => {
      narrow();
      r.autoClear = auto;
      r.toneMapping = tm;
    };
    this.timer?.mark('Scene');
    this.see = !scene.background && r.getClearAlpha() < 1;
    r.setRenderTarget(this.sceneRT);
    r.clear();
    this.spare(scene, camera, () => r.render(scene, camera), true);
    r.toneMapping = THREE.NoToneMapping;
    this.run(this.m.mResolve, this.ldr, {
      src: this.sceneRT.texture,
      see: this.see,
      shown: this.followTone,
      exposure,
      margin: false,
    });
    if (view === 'scene') {
      this.run(this.m.mCopy, target, { src: this.ldr.texture });
      restore();
      this.timer?.stop();
      return;
    }

    this.timer?.mark('Surfaces');
    const frame: Frame = { ...this.survey(scene, camera), picture: this.ldr.texture };
    this.paintFrame(this.filter ? this.filter(frame) : frame, dt, view, split, target);
    restore();
  }

  /** Paint one frame from what is known about it. The textures must fit the last `setSize`, with its margin. */
  paintFrame(frame: Frame, dt: number, view: View = 'strokes', split = 0.5, target: Target | null = null): void {
    const r = this.r,
      p = this.p,
      unit = this.h / OVER / 800,
      auto = r.autoClear;
    dt = Math.min(dt, 0.1);
    r.autoClear = false;
    this.frame++;
    this.sinceReset += dt;
    const { broader, coverage } = this.quality,
      ease = this.wipe || dt >= this.settle ? 1 : dt / this.settle;
    this.settle = ease === 1 ? 0 : this.settle - dt;
    this.broader = ease === 1 ? broader : this.broader + (broader - this.broader) * ease;
    this.thinner = ease === 1 ? coverage : this.thinner + (coverage - this.thinner) * ease;
    const size = p.size * this.broader;
    const surf = {
      gPos: frame.position,
      gNor: frame.normal,
      gDis: frame.motion,
      VP: frame.viewProjection,
      cam: frame.eye,
      skyR: frame.far * 4, // beyond every surface, even in the corners of a wide picture
      back: frame.back ?? 0,
      rays: raysOf(frame),
      pxW: frame.pixel,
      res: new V2(this.w, this.h),
    };
    const hw = this.ten.width,
      hh = this.ten.height;
    this.timer?.mark('Flow');
    this.run(this.m.mTensor, this.tenA, { ...surf, ldr: frame.picture });
    this.run(this.m.mBlur, this.tenB, { src: this.tenA.texture, dir: new V2(unit / hw, 0) });
    this.run(this.m.mBlur, this.ten, { src: this.tenB.texture, dir: new V2(0, unit / hh) });
    if (p.calm)
      this.run(this.m.mFocus, this.focus, { ...surf, ten: this.ten.texture, ease: this.wipe ? 1 : 1 - Math.exp(-dt * 1.5) });
    if (this.palette) this.run(this.m.mTones, this.tones, { ldr: frame.picture, ease: this.wipe ? 1 : 1 - Math.exp(-dt * 1.5) });
    const steer = (calm: number) =>
      this.run(this.m.mFlow, this.flow, {
      ...surf,
      ten: this.ten.texture,
      ldr: frame.picture,
      thinPx: 5.5 * size * unit,
      swirl: p.swirl,
      worldScale: frame.scale,
      detail: p.detail,
      calm,
      focus: this.focus.texture,
      smallPx: 16 * size * unit, // half the width of the window that looks for small shapes, in this target's pixels
      });
    steer(p.calm);
    const flow = this.flow.texture,
      ldr = frame.picture;

    if (view !== 'post') this.strokes(frame, surf, dt, unit, size);
    if (view !== 'strokes') {
      if (p.calm) steer(0); // the filter needs what `calm` has replaced
      this.timer?.mark('Post filter');
      this.run(this.m.mKuw, this.kuw, {
        ldr,
        flow,
        res: surf.res,
        radius: Math.min(14, Math.max(2.5, 6.5 * size * unit)),
      });
      this.run(this.m.mPost, this.postRT, {
        src: this.kuw.texture,
        flow,
        res: surf.res,
        len: 26 * size * p.length * unit,
        vary: p.vary,
        grain: Math.max(1.2, 2.4 * size * unit),
      });
    }
    const fin = (rt: Target) =>
      this.run(p.wash > 0 ? this.m.mPaper : this.m.mFinish, target, {
        ground: hex(p.ground),
        margin: p.margin,
        col: rt.textures[0],
        hgt: rt.textures[1],
        ldr,
        see: this.see,
        keeps: !!this.surfaces.sharp,
        gPos: frame.position,
        page: this.page,
        paged: !!this.page,
        res: new V2(this.full[0], this.full[1]), // the canvas texture and relief stay sharp at any quality
        relief: p.relief,
        impasto: p.impasto,
        sat: p.sat,
        warm: this.palette ? 0 : p.warm, // the painting's colors are already there
        canvas: p.canvas,
        unit: this.full[1] / OVER / 800,
      });
    this.timer?.mark('Finish');
    if (view === 'compare') {
      fin(this.postRT);
      const s = r.getSize(new V2()),
        x = Math.round(s.x * split);
      r.setScissorTest(true);
      r.setScissor(x, 0, s.x - x, s.y);
      fin(this.paint);
      r.setScissorTest(false);
    } else fin(view === 'post' ? this.postRT : this.paint);
    r.autoClear = auto;
    this.timer?.stop();
  }

  private strokes(frame: Frame, surf: Values, dt: number, unit: number, size: number): void {
    const { picture: ldr, byColour, right, up } = frame,
      flow = this.flow.texture,
      r = this.r,
      p = this.p,
      coverage = p.coverage * this.thinner,
      { size: s, keep } = this.fitPool(Math.max(0.6, size), coverage, unit),
      rows = this.rows.slice(1);
    const real = p.wash > 0 ? 2 : p.real > 0 && this.marks ? 1 : 0;
    if (this.brushed[0] !== p.dry || this.brushed[1] !== p.square || this.brushed[2] !== real) {
      const { dry, square } = p;
      if (real > 1) this.run(this.m.mWash, this.brush);
      else if (real) this.run(this.m.mMarks, this.brush, { marks: this.marks, dry, square });
      else this.run(this.m.mBrush, this.brush, { dry, square });
      this.brushed = [dry, square, real];
    }
    this.timer?.mark('Update strokes');
    const widthPx = 36 * s * unit,
      lengthPx = 92 * s * p.length * unit,
      spacing = new THREE.Vector4(...SPACING).multiplyScalar(s * unit);
    const [cur, nxt] = this.state;
    this.run(this.m.mNear, this.near, surf);
    this.set(this.mCount, {
      ...surf,
      s0: cur.textures[0],
      gNear: this.near.texture,
      rows,
      spacing,
      coverage,
      sparse: p.sparse,
    });
    const cc = r.getClearColor(new THREE.Color()),
      ca = r.getClearAlpha();
    r.setClearColor(0, 0);
    r.setRenderTarget(this.count);
    r.clear();
    r.render(this.sCount, this.cam1);
    r.setClearColor(cc, ca);
    const wipe = this.wipe;
    this.wipe = false;
    this.run(this.m.mUpdate, nxt, {
      ...surf,
      spacing,
      coverage,
      sparse: p.sparse,
      s0: cur.textures[0],
      s1: cur.textures[1],
      s2: cur.textures[2],
      ldr,
      flow,
      cnt: this.count.texture,
      painted: this.paint.textures[0], // still the last frame's
      rows,
      keep,
      dt,
      frame: this.frame,
      since: this.sinceReset,
      repaint: p.repaint,
      variety: p.variety,
      widthPx,
      line: p.line,
      thinPx: 5.5 * size * unit,
      linePx: 8 * s * unit,
      byColour,
      reach: 12 * unit,
      calm: p.calm,
      ink: hex(p.ink),
      right,
      up,
      wipe,
      VP0: this.before,
      progress: this.progress,
      worldScale: frame.scale,
    });
    this.before = frame.viewProjection.clone();
    this.state = [nxt, cur];
    const look = {
      ...surf,
      gNear: this.near.texture,
      s0: nxt.textures[0],
      rows,
      flow,
      ldr,
      byColour,
      vary: p.vary,
      streak: p.streak,
    };
    this.run(this.m.mLook, this.dressed, {
      ...look,
      s1: nxt.textures[1],
      s2: nxt.textures[2],
      widthPx,
      lengthPx,
      variety: p.variety,
      loose: p.loose * unit * (1 + 2.5 * (1 - this.progress)), // the first broad blocks need not be neat
      mass: p.mass,
      lift: p.lift,
      tint: p.tint,
      lights: hex(p.lights),
      shades: hex(p.shades),
      broken: p.broken,
      mute: p.mute,
      lost: p.lost,
      body: p.body,
      calm: p.calm,
      impasto: p.impasto,
      accent: p.accent * Math.min(1, Math.max(0, this.progress * 8 - 7)), // the last touches
      hold: p.hold,
      follow: this.palette ? 1 : 0,
      ...(this.palette && {
        tones: this.tones.texture,
        colors: this.palette.colors.map((c) => new THREE.Vector4(...c)),
        toMean: new V3(...this.palette.mean),
        toSpread: new THREE.Vector4(...this.palette.spread),
        toRange: new V2(...this.palette.range),
        mottled: this.palette.mottled,
      }),
    });
    this.timer?.mark('Draw strokes');
    r.setRenderTarget(this.paint);
    r.clear(false, true, false);
    this.run(this.m.mUnder, this.paint, {
      ldr,
      ground: hex(p.ground),
      bare: p.bare,
      wash: p.wash > 0,
      progress: this.progress,
      res: surf.res,
    });
    // Only pictures without object ids need strokes to stop at a change of colour, so scenes do not pay for it.
    // The core has to know what else stops a stroke, but only in styles that hold their edges.
    const given = byColour > 0,
      holds = p.hold > 0,
      washes = p.wash > 0,
      { defines } = this.mStroke;
    if (given !== 'BY_COLOUR' in defines || holds !== 'HOLD' in defines || washes !== 'WASH' in defines) {
      const on = { ...(given && { BY_COLOUR: '' }), ...(holds && { HOLD: '' }), ...(washes && { WASH: '' }) };
      this.mStroke.defines = on;
      this.mCore.defines = { ...on, CORE: '' };
      this.mStroke.needsUpdate = this.mCore.needsUpdate = true;
    }
    this.bend((lengthPx * SIZES[0]) / unit);
    this.lines.forEach((o, i) => (o.visible = p.line > 0 || (p.accent > 0 && i === 0))); // accents are fine strokes
    this.cores.forEach((o, layer) => (o.visible = layer < (washes ? Math.min(1, this.skipHidden) : this.skipHidden)));
    this.set(this.mStroke, {
      ...look,
      k0: this.dressed.textures[0],
      k1: this.dressed.textures[1],
      reversed: r.capabilities.reversedDepthBuffer,
      brush: this.brush.texture,
      colourLod: Math.max(0, Math.log2(3 * unit)),
      curl: p.curl,
    });
    r.render(this.sStroke, this.cam1);
  }
}
