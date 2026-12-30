// The surface pass: for every pixel, which point of the scene is seen there, which way its surface faces, and how far it
// moved since the last frame. Brushstrokes need this to stay on what they paint.
//
// Ordinary meshes are drawn with one plain material, which knows every way that three.js itself moves a vertex. Anything
// that moves its vertices or cuts its outline in its own way (custom shaders, displacement maps, sprites, points) is drawn
// with its own shaders instead, and only its output is replaced. So paint lands where the scene really is.
import * as THREE from 'three';
import { Crowds } from './crowds.js';

type Target = THREE.WebGLRenderTarget;
interface Previous {
  m: THREE.Matrix4;
  s: THREE.Matrix4 | null;
  /** Strengths of the shape keys, and of the shape they start from. */
  morph: number[] | null;
  base: number;
  /** The frame that all this is from. */
  frame: number;
}
/** A copy of some numbers as they were in the last frame, kept only once they have changed. */
interface Kept {
  version: number;
  copy: THREE.DataTexture | null;
}
/** The parts of three.js used here that its types leave out. */
interface Program {
  program: WebGLProgram;
  vertexShader: WebGLShader;
  fragmentShader: WebGLShader;
  /** Only there if it did not compile. */
  diagnostics?: { runnable: boolean };
}
interface MaterialState {
  uniforms?: Record<string, THREE.IUniform>;
  currentProgram?: Program;
  programs?: Map<string, Program>;
}
/** `mat` is null if the shaders could not be used. `from`: the uniforms they share. */
type Borrowed = Map<Program, { mat: THREE.RawShaderMaterial | null; from: object; pairs: Pair[] }>;
/** One of a material's own values, and a copy of it from the last frame. */
interface Pair {
  now: THREE.IUniform;
  was: THREE.IUniform;
}
type Batched = THREE.BatchedMesh & { _matricesTexture: THREE.DataTexture };
type Drawn = THREE.Mesh | THREE.Points | THREE.Sprite;

const { ShaderChunk } = THREE;

// Where a vertex was in the last frame, for everything that three.js moves by itself.
const PAST = `uniform highp sampler2D uPrevBones,uPrevPlaces,uPrevShape;uniform bool uMoved,uShaped,uMorphed;
mat4 was4(highp sampler2D t,float i){int s=textureSize(t,0).x,j=int(i)*4,x=j%s,y=j/s;
 return mat4(texelFetch(t,ivec2(x,y),0),texelFetch(t,ivec2(x+1,y),0),texelFetch(t,ivec2(x+2,y),0),texelFetch(t,ivec2(x+3,y),0));}
vec3 was3(int i){int s=textureSize(uPrevShape,0).x,x=i*3%s,y=i*3/s;
 return vec3(texelFetch(uPrevShape,ivec2(x,y),0).r,texelFetch(uPrevShape,ivec2(x+1,y),0).r,texelFetch(uPrevShape,ivec2(x+2,y),0).r);}
`;

function makePlain(): { plain: THREE.ShaderMaterial; sorted: THREE.ShaderMaterial; clear: THREE.ShaderMaterial } {
  const plain = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.DoubleSide,
    blending: THREE.NoBlending,
    clipping: true,
    uniforms: {
      uPrev: { value: new THREE.Matrix4() },
      uPrevSkin: { value: new THREE.Matrix4() },
      uPrevBones: { value: null },
      uPrevPlaces: { value: null },
      uPrevShape: { value: null },
      uPrevMorph: { value: [0] },
      uPrevBase: { value: 1 },
      uMoved: { value: false },
      uShaped: { value: false },
      uMorphed: { value: false },
      uId: { value: 1 },
      uSide: { value: 0 },
      uFlat: { value: false },
      uMap: { value: null },
      uMapAt: { value: new THREE.Matrix3() },
      uAlphaMap: { value: null },
      uAlphaMapAt: { value: new THREE.Matrix3() },
      uHas: { value: new THREE.Vector3() },
      uSolid: { value: 1 },
      uCut: { value: 0 },
      uClear: { value: false },
    },
    vertexShader: `
#include <common>
#include <batching_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
in vec4 color; out vec3 vW,vD,vN; out vec2 vU; out float vA; uniform mat4 uPrev,uPrevSkin;
#if defined(USE_MORPHTARGETS)&&!defined(USE_INSTANCING_MORPH)
uniform float uPrevMorph[MORPHTARGETS_COUNT],uPrevBase;
#endif
${PAST}void main(){
#include <batching_vertex>
#include <beginnormal_vertex>
#include <morphinstance_vertex>
#include <morphnormal_vertex>
#include <skinbase_vertex>
#include <skinnormal_vertex>
#include <begin_vertex>
#include <morphtarget_vertex>
 vec3 rest=transformed; vU=uv; vA=color.a;
 if(uShaped)rest+=was3(gl_VertexID)-position;
#if defined(USE_MORPHTARGETS)&&!defined(USE_INSTANCING_MORPH)
 if(uMorphed){rest=position*uPrevBase;for(int i=0;i<MORPHTARGETS_COUNT;i++)if(uPrevMorph[i]!=0.)rest+=getMorph(gl_VertexID,i,0).xyz*uPrevMorph[i];}
#endif
#include <skinning_vertex>
 vec4 q=vec4(transformed,1.),o=vec4(rest,1.); vec3 n=objectNormal;
#ifdef USE_BATCHING
 float place=getIndirectIndex(gl_DrawID); q=batchingMatrix*q; o=(uMoved?was4(uPrevPlaces,place):batchingMatrix)*o; n=mat3(batchingMatrix)*n;
#endif
#ifdef USE_INSTANCING
 q=instanceMatrix*q; o=(uMoved?was4(uPrevPlaces,float(gl_InstanceID)):instanceMatrix)*o; n=mat3(instanceMatrix)*n;
#endif
 vec4 w=modelMatrix*q; vec3 was=(uPrev*o).xyz;
#ifdef USE_SKINNING
 vec4 b=bindMatrix*vec4(rest,1.);
 was=(uPrevSkin*(was4(uPrevBones,skinIndex.x)*b*skinWeight.x+was4(uPrevBones,skinIndex.y)*b*skinWeight.y+was4(uPrevBones,skinIndex.z)*b*skinWeight.z+was4(uPrevBones,skinIndex.w)*b*skinWeight.w)).xyz;
#endif
 vW=w.xyz; vD=w.xyz-was; vN=transpose(inverse(mat3(modelMatrix)))*n; vec4 mvPosition=viewMatrix*w; gl_Position=projectionMatrix*viewMatrix*w;
#include <logdepthbuf_vertex>
#include <clipping_planes_vertex>
}`,
    fragmentShader: `layout(location=0) out vec4 o0; layout(location=1) out vec4 o1; layout(location=2) out vec4 o2;
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
in vec3 vW,vD,vN; in vec2 vU; in float vA; uniform float uId,uSolid,uCut; uniform vec3 uHas; uniform bool uClear,uFlat; uniform int uSide;
uniform sampler2D uMap,uAlphaMap; uniform mat3 uMapAt,uAlphaMapAt;
void main(){
#include <clipping_planes_fragment>
#include <logdepthbuf_fragment>
 if((uSide==0&&!gl_FrontFacing)||(uSide==1&&gl_FrontFacing))discard;
 // How solid it is here. Where most of what is seen lies behind it, the paint belongs to what is behind.
 float solid=uSolid; if(uHas.x>0.)solid*=texture(uMap,(uMapAt*vec3(vU,1.)).xy).a; if(uHas.y>0.)solid*=texture(uAlphaMap,(uAlphaMapAt*vec3(vU,1.)).xy).g;
 if(uHas.z>0.)solid*=vA; if(solid<uCut!=uClear)discard;
 vec3 ex=dFdx(vW),ey=dFdy(vW),g=cross(ex,ey),eye=isOrthographic?vec3(viewMatrix[0].z,viewMatrix[1].z,viewMatrix[2].z):cameraPosition-vW;
 vec3 n=uFlat?normalize(g/max(length(g),1e-30)+1e-9):normalize(vN+1e-9); if(dot(n,eye)<0.)n=-n;
 // Only leave a trace of its form, strongest at the rim, as glass looks.
 if(uClear){o0=o2=vec4(0.);o1=vec4(0.,0.,0.,gl_FrontFacing?1.-.7*dot(n,normalize(eye)):0.);return;}
 // Half the curl of the motion along the surface is how far it turned about its normal. Both slopes come from this
 // triangle alone, so they hold at edges and for bending skin.
 float turn=.5*(dot(dFdx(vD),ey)-dot(dFdy(vD),ex))/max(length(g),1e-20)*(dot(g,n)<0.?-1.:1.);
 o0=vec4(vW,uId); o1=vec4(n,0.); o2=vec4(vD,asin(clamp(turn,-1.,1.))); }`,
  });
  // The same for things that three.js must draw from back to front.
  const sorted = plain.clone();
  Object.assign(sorted, { uniforms: plain.uniforms, transparent: true, forceSinglePass: true });
  // And for see-through things, which add to what is behind them.
  const clear = plain.clone();
  Object.assign(clear, {
    uniforms: plain.uniforms,
    depthWrite: false,
    transparent: true,
    forceSinglePass: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
  });
  return { plain, sorted, clear };
}

/** How solid a material is, so that paint sits on what is really seen: on a leaf card, but behind glass, smoke and flames. */
function solidity(m: THREE.Material) {
  const {
      map = null,
      alphaMap = null,
      transmission = 0,
      transmissionMap = null,
      roughness = 1,
    } = m as THREE.MeshPhysicalMaterial,
    // Light that only adds to or multiplies the picture has no surface of its own. Nor has a see-through effect drawn by
    // its own shader, if it leaves no depth, or a plane that only shows shadows.
    effect =
      m.blending === THREE.AdditiveBlending ||
      m.blending === THREE.SubtractiveBlending ||
      m.blending === THREE.MultiplyBlending ||
      m instanceof THREE.ShadowMaterial ||
      (m instanceof THREE.ShaderMaterial && m.transparent && !m.depthWrite),
    soft = m.transparent || m.alphaHash,
    uses = soft || m.alphaTest > 0,
    through = transmissionMap ? 0 : transmission * (1 - roughness),
    most = effect ? 0 : (uses ? m.opacity : 1) * (1 - through),
    cut = effect || soft || through ? Math.max(0.5, m.alphaTest) : m.alphaTest;
  for (const t of [map, alphaMap]) if (t?.matrixAutoUpdate) t.updateMatrix();
  return {
    /** How solid it can be at most, 0 to 1. */
    most,
    /** Places less solid than this are left out. */
    cut,
    map: uses ? map : null,
    alphaMap: uses ? alphaMap : null,
    vertexAlpha: uses && m.vertexColors,
    /** Shows its form, though what is behind it is seen: glass and water, but not smoke, whose edge is in its picture. */
    clear: !effect && most < cut && most > 0.02 && !map && !alphaMap,
  };
}
type Look = ReturnType<typeof solidity>;

const whole = (glsl: string): string =>
  glsl.replace(/^[ \t]*#include +<([\w./]+)>/gm, (_, name: string) =>
    whole((ShaderChunk as Record<string, string>)[name] ?? ''),
  );
/** The part of a ready-made vertex shader that decides where the vertex goes, without spaces and comments. */
const placing = (glsl: string): string => {
  const s = glsl.replace(/\/\/.*|\/\*[^]*?\*\//g, '').replace(/\s+/g, ''),
    from = s.indexOf('vec3transformed='),
    to = s.indexOf('gl_Position=', from);
  return from < 0 || to < 0 ? '' : s.slice(from, to);
};
let usual: Set<string> | null = null;
/** Does this shader place its vertices as three.js does, whatever else was changed in it? */
const usualPlacing = (glsl: string): boolean =>
  (usual ??= new Set(Object.values(THREE.ShaderLib).map((s) => placing(whole(s.vertexShader))))).has(placing(glsl));

// What older shaders call things by another name, as three.js itself does for them.
const OLD_VERTEX = `#define attribute in
#define varying out
#define texture2D texture
`;
const OLD_FRAGMENT = `#define varying in
#define gl_FragColor paint_color
#define gl_FragDepthEXT gl_FragDepth
#define texture2D texture
#define textureCube texture
#define texture2DProj textureProj
#define texture2DLodEXT textureLod
#define texture2DProjLodEXT textureProjLod
#define textureCubeLodEXT textureLod
#define texture2DGradEXT textureGrad
layout(location=0) out highp vec4 paint_color;
`;
/** Leaves out the lighting, which three.js's own fragment shaders begin once they know how solid a pixel is. */
function unlit(glsl: string, color: string): string {
  const main = glsl.search(MAIN),
    from = glsl.indexOf('float faceDirection =', main);
  if (main < 0 || from < 0 || !color || !/\bvec4 diffuseColor\b/.test(glsl.slice(main, from))) return glsl;
  let deep = 1,
    to = from;
  for (; to < glsl.length && deep; to++) deep += glsl[to] === '{' ? 1 : glsl[to] === '}' ? -1 : 0;
  return deep ? glsl : glsl.slice(0, from) + color + ' = diffuseColor;\n}' + glsl.slice(to);
}
const MAIN = /\bvoid\s+main\s*\(\s*(?:void)?\s*\)/;

// What three.js itself gives a shader for each object, and where it was in the last frame.
const PER_OBJECT = ['modelMatrix', 'modelViewMatrix'];
const TWICE = `bool paint_then=false;uniform bool paint_twice,paint_placed;uniform highp sampler2D paint_places;
highp mat4 paint_place(highp mat4 now){if(!paint_then||!paint_placed)return now;int s=textureSize(paint_places,0).x,j=gl_InstanceID*4,x=j%s,y=j/s;
 return mat4(texelFetch(paint_places,ivec2(x,y),0),texelFetch(paint_places,ivec2(x+1,y),0),texelFetch(paint_places,ivec2(x+2,y),0),texelFetch(paint_places,ivec2(x+3,y),0));}
`,
  SHAPE = `uniform highp sampler2D paint_shape;uniform bool paint_shaped;
highp vec3 paint_corner(){int s=textureSize(paint_shape,0).x,x=gl_VertexID*3%s,y=gl_VertexID*3/s;
 return vec3(texelFetch(paint_shape,ivec2(x,y),0).r,texelFetch(paint_shape,ivec2(x+1,y),0).r,texelFetch(paint_shape,ivec2(x+2,y),0).r);}
`;

/**
 * Lets a vertex shader run as it did in the last frame. While `paint_then` is true, each of the values in `known` gives way to
 * its copy from then, `paint_was_...`. So whatever moves with a clock or with positions kept in a texture tells how far it moved.
 * `names`: the values that have a copy.
 */
function rewind(vertex: string, known: (name: string) => boolean, raw: boolean): { vertex: string; names: string[] } {
  const names: string[] = [],
    samplers: string[] = [],
    declared: string[] = [];
  vertex = vertex.replace(/\/\/.*|\/\*[^]*?\*\//g, '');
  // Set declarations aside, so that only uses change.
  vertex = vertex.replace(
    /\bstruct\s+\w+\s*\{[^}]*\}\s*;|^[ \t]*(?:layout\s*\([^)]*\)\s*)?(uniform|attribute|in|varying|out|flat)\b[^;(){}]*;|^[ \t]*#[ \t]*(?:if|ifdef|ifndef|elif|undef|extension)\b.*$/gm,
    (text, kind?: string) => {
      const m = kind === 'uniform' && /uniform\s+((?:(?:highp|mediump|lowp)\s+)?(\w+))\s+([^;]*);/.exec(text);
      if (m)
        for (const part of m[3].split(',')) {
          const name = /\w+/.exec(part)?.[0] ?? '';
          if (!known(name) || (m[2].includes('sampler') && part.includes('['))) continue;
          text += `uniform ${m[1]} paint_was_${part.trim()};`;
          (m[2].includes('sampler') ? samplers : names).push(name);
        }
      return `\u0001${declared.push(text) - 1}\u0001`;
    },
  );
  const past = [...new Set([...names, ...samplers])],
    end = (at: number) => {
      const [open, close] = vertex[at] === '(' ? '()' : '[]';
      let deep = 0;
      for (let i = at; i < vertex.length; i++) {
        if (vertex[i] === open) deep++;
        if (vertex[i] === close && !--deep) return i + 1;
      }
      return at;
    },
    uses = (name: string) => [...vertex.matchAll(new RegExp(`(?<![\\w.])${name}\\b`, 'g'))].map((m) => m.index).reverse(),
    choose = (from: number, to: number, then: string) =>
      (vertex = `${vertex.slice(0, from)}(paint_then?${then}:${vertex.slice(from, to)})${vertex.slice(to)}`);
  // GLSL cannot choose between two pictures, only between what is read from them.
  for (const name of new Set(samplers))
    for (const at of uses(name)) {
      let from = at - 1;
      for (let deep = 0; from >= 0 && (deep || vertex[from] !== '('); from--) deep += vertex[from] === ')' ? 1 : vertex[from] === '(' ? -1 : 0;
      const to = end(from);
      while (from > 0 && /[\w\s]/.test(vertex[from - 1])) from--;
      from += /^\s*(?:return\b\s*)?/.exec(vertex.slice(from))![0].length;
      choose(from, to, `${vertex.slice(from, at)}paint_was_${vertex.slice(at, to)}`);
    }
  for (const name of new Set(names))
    for (const at of uses(name)) {
      let to = at + name.length;
      const more = /^\s*\[/.exec(vertex.slice(to));
      if (more) to = end(to + more[0].length - 1);
      choose(at, to, `paint_was_${vertex.slice(at, to)}`);
    }
  for (const at of uses('instanceMatrix')) vertex = `${vertex.slice(0, at)}paint_place(instanceMatrix)${vertex.slice(at + 14)}`;
  if (!raw)
    for (const at of uses('position'))
      vertex = `${vertex.slice(0, at)}(paint_then&&paint_shaped?paint_corner():position)${vertex.slice(at + 8)}`;
  vertex = vertex.replace(/\u0001(\d+)\u0001/g, (_, i: string) => declared[+i]);
  const last = [...vertex.matchAll(/^[ \t]*#extension.*$/gm)].pop(),
    at = last ? last.index + last[0].length : 0;
  return { vertex: `${vertex.slice(0, at)}\n${TWICE}${raw ? '' : SHAPE}${vertex.slice(at)}`, names: past };
}

/** Are these two values of a shader the same? */
const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || ArrayBuffer.isView(a)) {
    const [x, y] = [a, b] as ArrayLike<unknown>[];
    return x.length === y.length && Array.prototype.every.call(x, (v, i) => same(v, y[i]));
  }
  return 'equals' in a && (a as { equals(o: unknown): boolean }).equals(b);
};
/** A copy that stays as it is. Pictures are not copied: only those drawn by the page change places from frame to frame. */
const copyOf = (a: unknown): unknown =>
  Array.isArray(a)
    ? a.map(copyOf)
    : ArrayBuffer.isView(a)
      ? (a as Float32Array).slice()
      : a && typeof a === 'object' && !(a instanceof THREE.Texture) && 'clone' in a
        ? (a as { clone(): unknown }).clone()
        : a;

/**
 * A material's own shaders, with their output replaced by what the surface pass wants. All but the lighting runs, so whatever they do
 * to the vertices or leave out of the picture also holds here.
 */
function borrow(
  vertex: string,
  fragment: string,
  raw: boolean,
  known: ((name: string) => boolean) | null,
): { vertex: string; fragment: string; names: string[] } | null {
  if (!MAIN.test(vertex) || !MAIN.test(fragment)) return null;
  const clean = (s: string) =>
    s
      .replace(/^\s*#version.*$/m, '')
      .replace(/^[ \t]*#define SHADER_(?:TYPE|NAME)\b.*$/gm, '')
      .replace(/^[ \t]*#extension[ \t]+GL_(?:OES|EXT)_.*$/gm, '');
  const modern = (s: string) => /^\s*#version 300 es/.test(s);
  if (!modern(vertex)) vertex = OLD_VERTEX + vertex;
  if (!modern(fragment)) fragment = OLD_FRAGMENT + fragment;
  // Their colour becomes an ordinary variable, because only so many outputs fit.
  let color = '';
  fragment = clean(fragment).replace(
    /^[ \t]*(?:layout\s*\(\s*location\s*=\s*(\d+)\s*\)\s*)?out\s+(?:(?:highp|mediump|lowp)\s+)?(vec[1-4]|float)\s+(\w+)\s*;/gm,
    (_, at: string | undefined, type: string, name: string) => {
      if (type === 'vec4' && (!color || at === '0')) color = name;
      return `highp ${type} ${name};`;
    },
  );
  const lit = fragment;
  fragment = unlit(fragment, color);
  const rename = (s: string) => s.replace(MAIN, 'void paint_theirs()'),
    viewed = !raw && /\bvNormal\b/.test(vertex) && /\bnormalMatrix\b/.test(vertex) && !/#define FLAT_SHADED/.test(vertex),
    standard = viewed && /\btransformedNormal\b/.test(vertex) && /\bnormal\s*=\s*normalize\(\s*vNormal\s*\)/.test(lit);
  // three.js's own normals, turned by the shader, are better than the shape's.
  const shaped = !raw && !standard;
  const again = known ? rewind(clean(vertex), known, raw) : { vertex: clean(vertex), names: [] };
  return {
    names: again.names,
    vertex: `${rename(again.vertex)}
uniform highp vec3 paint_eye;uniform highp mat4 paint_back,paint_since;
out highp vec3 paint_W,paint_D;
#ifdef PAINT_POINTS
flat out highp vec2 paint_zw;
#endif
${raw || known ? '' : SHAPE}${shaped ? 'out highp vec3 paint_N;' : ''}
void main(){
${known ? ' highp vec4 was=vec4(0.);if(paint_twice){paint_then=true;paint_theirs();was=gl_Position;paint_then=false;}' : ''}
 paint_theirs();
 // Back from the screen to the world.
 paint_W=paint_eye+(paint_back*gl_Position).xyz;
${known ? ' paint_D=paint_twice?(paint_back*(gl_Position-was)).xyz:vec3(0.);' : ' paint_D=(paint_since*vec4(paint_W,1.)).xyz;'}
${
  shaped
    ? ` highp mat3 turned=mat3(modelMatrix);
#ifdef USE_INSTANCING
 turned*=mat3(instanceMatrix);
#endif
 paint_N=transpose(inverse(turned))*normal;`
    : ''
}
${raw || known ? '' : ' if(paint_shaped)paint_D+=mat3(modelMatrix)*(position-paint_corner());'}
#ifdef PAINT_POINTS
 paint_zw=gl_Position.zw;if(gl_PointSize<PAINT_POINTS)gl_Position=vec4(9.,9.,9.,1.);
#endif
}`,
    fragment: `${rename(fragment)}
#ifdef PAINT_POINTS
in highp vec3 paint_D;flat in highp vec2 paint_zw;uniform highp mat4 paint_back;uniform highp vec2 paint_size;
#else
in highp vec3 paint_W,paint_D;
#endif
uniform highp vec3 paint_eye,paint_ahead;uniform highp float paint_id,paint_cut;uniform bool paint_card;${shaped ? 'in highp vec3 paint_N;' : ''}
layout(location=0) out highp vec4 paint_0;layout(location=1) out highp vec4 paint_1;layout(location=2) out highp vec4 paint_2;
void main(){
#ifdef PAINT_POINTS
 // A point is one corner, but its strokes need a place for every pixel of it.
 highp vec3 paint_W=paint_eye+(paint_back*vec4((gl_FragCoord.xy/paint_size*2.-1.)*paint_zw.y,paint_zw)).xyz;
#endif
 highp vec3 ex=dFdx(paint_W),ey=dFdy(paint_W),dx=dFdx(paint_D),dy=dFdy(paint_D),g=cross(ex,ey);
 paint_theirs();
${color ? ` if(paint_cut>0.&&${color}.a<paint_cut)discard;` : ''}
 highp vec3 toward=dot(paint_ahead,paint_ahead)>0.?-paint_ahead:paint_eye-paint_W,n=normalize((paint_card?toward:g/max(length(g),1e-30))+1e-9);
${!shaped ? '' : ` // The shape's own normals are smoother than its triangles, but hold only where the shader has not bent it much.
 if(!paint_card&&length(paint_N)>0.&&abs(dot(normalize(paint_N),n))>.8)n=normalize(paint_N);`}
${standard ? ' if(!paint_card)n=normalize((vec4(vNormal,0.)*viewMatrix).xyz+1e-9);' : ''}
 if(dot(n,toward)<0.)n=-n;
 highp float turn=paint_card?0.:.5*(dot(dx,ey)-dot(dy,ex))/max(length(g),1e-20)*(dot(g,n)<0.?-1.:1.);
 // The 4 tells the painter that this may move in ways that paint_D leaves out.
 paint_0=vec4(paint_W,paint_id);paint_1=vec4(n,0.);paint_2=vec4(paint_D,4.+asin(clamp(turn,-1.,1.)));}`,
  };
}

/**
 * Is this a painted sky rather than a thing? Then its strokes should not show the corners of the box or ball that it is on. A
 * backdrop is seen from inside and leaves no depth, or is unlit and goes all round the camera, which stands in its middle.
 */
function backdrop(o: THREE.Object3D, m: THREE.Material, eye: THREE.Vector3): boolean {
  if (!(o instanceof THREE.Mesh) || m.transparent) return false;
  if (!m.depthWrite && m.colorWrite && m.side === THREE.BackSide) return true;
  if (!(m instanceof THREE.MeshBasicMaterial || m instanceof THREE.ShaderMaterial)) return false;
  if (o instanceof THREE.InstancedMesh || o instanceof THREE.SkinnedMesh || o instanceof THREE.BatchedMesh) return false;
  const g = o.geometry as THREE.BufferGeometry;
  if (!g.boundingSphere) g.computeBoundingSphere();
  const { center, radius } = g.boundingSphere!,
    size = radius * o.matrixWorld.getMaxScaleOnAxis();
  return size > 0 && center.clone().applyMatrix4(o.matrixWorld).distanceTo(eye) < size * 0.01;
}

/** Smaller points than this, in pixels, carry no strokes of their own: a stroke cannot sit on a speck. */
const SMALLEST_POINT = 3;

/** Objects with an id above this are shown as the page drew them. The rest get ids below it. Low enough to leave room for the fraction in `mNear`. */
export const SHARP = 131071;

export class Surfaces {
  /** Which objects to leave unpainted, with all that is in them. */
  sharp: ((o: THREE.Object3D) => boolean) | null = null;
  readonly ids = new WeakMap<THREE.Object3D, number>();
  private nextId = 1;
  private readonly mats = makePlain();
  /** Stands in for whatever leaves no surface. */
  private readonly none = new THREE.MeshBasicMaterial({ visible: false });
  private readonly prev = new WeakMap<THREE.Object3D, Previous>();
  /** Bone, instance and vertex positions of the last frame, by the object that owns them. */
  private readonly kept = new WeakMap<object, Kept>();
  private readonly textures = new Set<THREE.DataTexture>();
  /** Borrowed shaders, by material and then by the program they come from. */
  private readonly own = new WeakMap<THREE.Material, Borrowed>();
  /** Which kind of mesh a program is for: whether it draws instances, batches and skins, as three digits. */
  private readonly kinds = new WeakMap<Program, string>();
  private readonly borrowed = new Set<THREE.RawShaderMaterial>();
  /** Programs that did not compile when made to run twice. */
  private readonly once = new WeakSet<Program>();
  /** Whether a borrowed shader's values differ from the last frame's. */
  private readonly changed = new WeakMap<THREE.Material, boolean>();
  /** Counts the frames. What was out of view in the last one has no past: what is known of it is from longer ago. */
  private frame = 0;
  /** The frame in which a borrowed shader was last used. */
  private readonly used = new WeakMap<THREE.Material, number>();
  private readonly shared = {
    paint_eye: { value: new THREE.Vector3() },
    paint_ahead: { value: new THREE.Vector3() },
    paint_back: { value: new THREE.Matrix4() },
    paint_size: { value: new THREE.Vector2() },
  };

  /** Leaves out copies that are not in view. */
  readonly crowds: Crowds;
  /** Programs that ask which copy they draw. The numbers change when some are left out. */
  private readonly counting = new WeakMap<Program, boolean>();

  constructor(private readonly r: THREE.WebGLRenderer) {
    this.crowds = new Crowds(r);
  }

  dispose(): void {
    this.crowds.dispose();
    for (const m of [...Object.values(this.mats), this.none, ...this.borrowed]) m.dispose();
    for (const t of this.textures) t.dispose();
    this.borrowed.clear();
    this.textures.clear();
  }

  /** The numbers as they were in the last frame, or null if they have not changed since. Call `keep` after drawing. */
  private past(owner: object, version: number, after: (() => void)[], now: () => THREE.DataTexture): THREE.DataTexture | null {
    const k = this.kept.get(owner);
    if (!k) {
      this.kept.set(owner, { version, copy: null });
      return null;
    }
    if (k.version === version) return null;
    const was = k.copy;
    after.push(() => {
      k.version = version;
      const fresh = now();
      if (was && was.image.width === fresh.image.width && was.image.height === fresh.image.height) {
        (was.image.data as Float32Array).set(fresh.image.data as Float32Array);
        was.needsUpdate = true;
        fresh.dispose();
      } else {
        this.drop(was);
        this.textures.add((k.copy = fresh));
        fresh.needsUpdate = true;
      }
    });
    return was;
  }
  private drop(t: THREE.DataTexture | null): void {
    if (!t) return;
    t.dispose();
    this.textures.delete(t);
  }
  /** Forget a copy when what it was copied from is disposed of. */
  private follow(owner: object, source: { addEventListener(type: 'dispose', f: () => void): void }): void {
    if (this.kept.has(owner)) return;
    source.addEventListener('dispose', () => {
      this.drop(this.kept.get(owner)?.copy ?? null);
      this.kept.delete(owner);
    });
  }

  /** Vertex positions of the last frame, for shapes that are changed from JavaScript, such as cloth. */
  private shape(g: THREE.BufferGeometry, after: (() => void)[]): THREE.DataTexture | null {
    const a = g.attributes.position as THREE.BufferAttribute | undefined;
    if (!a?.isBufferAttribute || a.itemSize !== 3 || !(a.array instanceof Float32Array)) return null;
    this.follow(a, g);
    return this.past(a, a.version, after, () => {
      const width = 3 * 1024,
        height = Math.ceil(a.array.length / width),
        data = new Float32Array(width * height);
      data.set(a.array);
      return new THREE.DataTexture(data, width, height, THREE.RedFormat, THREE.FloatType);
    });
  }
  /** Where each copy of an `InstancedMesh` or `BatchedMesh` was. */
  private places(o: THREE.Object3D, after: (() => void)[]): THREE.DataTexture | null {
    if (o instanceof THREE.InstancedMesh) {
      const a = o.instanceMatrix;
      this.follow(a, o);
      return this.past(a, a.version, after, () => {
        const width = 1024,
          height = Math.max(1, Math.ceil(a.array.length / 4 / width)),
          data = new Float32Array(width * height * 4);
        data.set(a.array);
        return new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
      });
    }
    if (o instanceof THREE.BatchedMesh) {
      const t = (o as Batched)._matricesTexture;
      this.follow(t, t);
      return this.past(t, t.version, after, () => {
        const { data, width, height } = t.image;
        return new THREE.DataTexture((data as Float32Array).slice(), width, height, THREE.RGBAFormat, THREE.FloatType);
      });
    }
    return null;
  }
  private bones(sk: THREE.Skeleton, after: (() => void)[], done: Set<object>, stale: boolean): THREE.DataTexture {
    if (stale) sk.update(); // or its bones may still be where they were when it was last in view
    const live = sk.boneTexture ?? sk.computeBoneTexture().boneTexture!;
    let k = this.kept.get(sk);
    if (!k?.copy || k.copy.image.data!.length !== sk.boneMatrices.length) {
      if (k) this.drop(k.copy);
      else this.follow(sk, live);
      const { width, height } = live.image,
        copy = new THREE.DataTexture(sk.boneMatrices.slice(), width, height, THREE.RGBAFormat, THREE.FloatType);
      copy.needsUpdate = true;
      this.textures.add(copy);
      this.kept.set(sk, (k = { version: 0, copy }));
    }
    const { copy } = k;
    if (!done.has(sk)) {
      done.add(sk);
      if (stale) {
        (copy!.image.data as Float32Array).set(sk.boneMatrices);
        copy!.needsUpdate = true;
      }
      after.push(() => {
        (copy!.image.data as Float32Array).set(sk.boneMatrices);
        copy!.needsUpdate = true;
      });
    }
    return copy!;
  }

  private counts(m: THREE.Material): boolean {
    const p = (this.r.properties.get(m) as MaterialState).currentProgram;
    if (!p) return true;
    let c = this.counting.get(p);
    if (c === undefined) {
      // three.js itself asks only for shape keys of copies, which `Crowds` leaves alone.
      const v = (this.r.getContext().getShaderSource(p.vertexShader) ?? 'gl_InstanceID').replace(/morphTexture,\s*ivec2\([^)]*\)/g, '');
      this.counting.set(p, (c = v.includes('gl_InstanceID')));
    }
    return c;
  }

  private giveBack(m: THREE.RawShaderMaterial | null): void {
    if (!m) return;
    m.dispose();
    this.borrowed.delete(m);
  }

  /** Is the picture still on the GPU? The page may have thrown away the one of the last frame. */
  private there(t: unknown): boolean {
    return t instanceof THREE.Texture && !!(this.r.properties.get(t) as { __webglTexture?: unknown }).__webglTexture;
  }

  /** The material's own shaders with our output, if they place vertices or cut outlines in a way of their own. */
  private ownShaders(o: Drawn, m: THREE.Material, after: (() => void)[], done: Set<object>): THREE.RawShaderMaterial | null {
    const card = !(o instanceof THREE.Mesh),
      custom = m instanceof THREE.ShaderMaterial,
      displaced = !!(m as THREE.MeshStandardMaterial).displacementMap,
      changed = m.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile;
    if (!card && !custom && !displaced && !changed) return null;
    // It has been drawn already, in the ordinary picture, so three.js has its finished shaders.
    const state = this.r.properties.get(m) as MaterialState,
      gl = this.r.getContext(),
      raw = m instanceof THREE.RawShaderMaterial,
      kind = [THREE.InstancedMesh, THREE.BatchedMesh, THREE.SkinnedMesh].map((c) => +(o instanceof c)).join(''),
      // One material can serve several kinds of mesh, each with a program of its own.
      fits = (p: Program) => {
        let k = this.kinds.get(p);
        if (k === undefined) {
          const v = gl.getShaderSource(p.vertexShader) ?? '';
          k = ['INSTANCING', 'BATCHING', 'SKINNING'].map((x) => +new RegExp(`#define USE_${x}\\b`).test(v)).join('');
          this.kinds.set(p, k);
        }
        return raw || k === kind;
      },
      { currentProgram, uniforms } = state;
    if (!currentProgram || !uniforms) return null;
    const program = fits(currentProgram) ? currentProgram : [...(state.programs?.values() ?? [])].find(fits);
    if (!program) return null;
    let made = this.own.get(m);
    if (!made) {
      const all: Borrowed = (made = new Map());
      this.own.set(m, all);
      m.addEventListener('dispose', () => {
        for (const { mat } of all.values()) this.giveBack(mat);
        this.own.delete(m);
      });
    }
    const found = made.get(program);
    if (found?.from === uniforms) {
      const { mat, pairs } = found;
      if (mat && !done.has(mat)) {
        done.add(mat);
        this.compare(mat, pairs, after);
      }
      return mat;
    }
    this.giveBack(found?.mat ?? null);
    // A material that is changed often leaves programs behind.
    if (made.size > 8) for (const [p, { mat }] of made) (this.giveBack(mat), made.delete(p));
    const known = this.once.has(program)
        ? null
        : (name: string) => PER_OBJECT.includes(name) || (name in uniforms && !(name in THREE.UniformsLib.lights)),
      vertex = gl.getShaderSource(program.vertexShader),
      fragment = gl.getShaderSource(program.fragmentShader),
      glsl =
        vertex && fragment && (card || custom || displaced || !usualPlacing(vertex)) ? borrow(vertex, fragment, raw, known) : null;
    const pairs: Pair[] = [];
    let mat: THREE.RawShaderMaterial | null = null;
    if (glsl) {
      const past: Record<string, THREE.IUniform> = {};
      for (const name of glsl.names) {
        const now = PER_OBJECT.includes(name) ? null : uniforms[name],
          was = (past[`paint_was_${name}`] = { value: now ? copyOf(now.value) : new THREE.Matrix4() });
        if (now) pairs.push({ now, was });
      }
      mat = new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: glsl.vertex,
        fragmentShader: glsl.fragment,
        blending: THREE.NoBlending,
        defines: o instanceof THREE.Points ? { PAINT_POINTS: SMALLEST_POINT.toFixed(1) } : {},
        // Theirs stay live, because these are the same objects.
        uniforms: {
          ...uniforms,
          ...past,
          ...this.shared,
          paint_twice: { value: false },
          paint_placed: { value: false },
          paint_places: { value: null },
          center: { value: new THREE.Vector2(0.5, 0.5) },
          paint_since: { value: new THREE.Matrix4() },
          paint_shape: { value: null },
          paint_shaped: { value: false },
          paint_id: { value: 0 },
          paint_cut: { value: 0 },
          paint_card: { value: card },
        },
      });
      if (!(o instanceof THREE.Sprite) && uniforms.center) mat.uniforms.center = uniforms.center;
      if (custom) mat.uniformsGroups = m.uniformsGroups;
      mat.clipping = !custom || m.clipping;
      if (o instanceof THREE.BatchedMesh) mat.extensions = { ...mat.extensions, multiDraw: true };
      this.borrowed.add(mat);
      // Not every shader survives this. One that does not is left to the plain material from then on.
      const tried = mat,
        entry = made;
      after.push(() => {
        if ((this.r.properties.get(tried) as MaterialState).currentProgram?.diagnostics?.runnable !== false) return;
        this.giveBack(tried);
        // Perhaps it does if it runs only once. Then only the object's own movement is known.
        if (known) {
          this.once.add(program);
          entry.delete(program);
        } else entry.set(program, { mat: null, from: uniforms, pairs: [] });
      });
      done.add(mat);
      this.compare(mat, pairs, after);
    }
    made.set(program, { mat, from: uniforms, pairs });
    return mat;
  }
  /** Did any of its values change since the last frame? Then its shader has to run twice. */
  private compare(mat: THREE.RawShaderMaterial, pairs: Pair[], after: (() => void)[]): void {
    let changed = false;
    if ((this.used.get(mat) ?? 0) < this.frame - 1) for (const { now, was } of pairs) was.value = copyOf(now.value);
    this.used.set(mat, this.frame);
    for (const { now, was } of pairs) {
      const picture = now.value instanceof THREE.Texture;
      // Pictures that the page draws, such as the places of a flock, take turns. The last one still holds the last frame.
      if (picture && !(now.value.isRenderTargetTexture && this.there(was.value))) was.value = now.value;
      if (same(now.value, was.value)) continue;
      changed = true;
    }
    this.changed.set(mat, changed);
    after.push(() => {
      for (const { now, was } of pairs) if (!same(now.value, was.value)) was.value = copyOf(now.value);
    });
  }

  /** Position, normal and motion of every visible surface, into the three textures of `target`. `first` is false for a scene that
   *  joins the one before it. */
  draw(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
    target: Target,
    first = true,
  ): void {
    const r = this.r,
      { mats, none, shared } = this,
      u = mats.plain.uniforms,
      after: (() => void)[] = [],
      undo: (() => void)[] = [],
      done = new Set<object>(),
      looks = new Map<THREE.Material, Look>(),
      clears: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [],
      over = scene.overrideMaterial,
      moves = scene.matrixWorldAutoUpdate,
      stencil = r.getContextAttributes()?.stencil;
    let last: THREE.Material | null = null;
    /** three.js sends a material's values only when it changes to another, so ask again when one draws twice in a row. */
    const resend = (m: THREE.ShaderMaterial) => {
      if (m === last) m.uniformsNeedUpdate = true;
      last = m;
    };
    // From a place on the screen back to the world.
    const P = camera.projectionMatrix.elements,
      { matrixWorld } = camera,
      [right, up, behind] = [0, 1, 2].map(() => new THREE.Vector3());
    matrixWorld.extractBasis(right, up, behind);
    shared.paint_eye.value.setFromMatrixPosition(matrixWorld);
    shared.paint_size.value.set(target.width, target.height);
    shared.paint_ahead.value.set(0, 0, 0);
    if (camera instanceof THREE.OrthographicCamera) shared.paint_ahead.value.copy(behind).negate();
    const flat = camera instanceof THREE.OrthographicCamera,
      // Rows give x, y and z as the camera sees them, from the clip position.
      back = flat
        ? new THREE.Matrix4().set(1 / P[0], 0, 0, -P[12] / P[0], 0, 1 / P[5], 0, -P[13] / P[5], 0, 0, 1 / P[10], -P[14] / P[10], 0, 0, 0, 1)
        : new THREE.Matrix4().set(1 / P[0], 0, 0, P[8] / P[0], 0, 1 / P[5], 0, P[9] / P[5], 0, 0, 0, -1, 0, 0, 0, 1);
    shared.paint_back.value.makeBasis(right, up, behind).multiply(back);

    /** Copy what decides which pixels a material may touch. */
    const mimic = (to: THREE.Material, from: THREE.Material, solid: boolean) => {
      to.depthTest = from.depthTest;
      to.depthWrite = from.depthWrite && solid;
      to.depthFunc = from.depthFunc;
      to.colorWrite = from.colorWrite;
      to.polygonOffset = from.polygonOffset;
      to.polygonOffsetFactor = from.polygonOffsetFactor;
      to.polygonOffsetUnits = from.polygonOffsetUnits;
      to.clippingPlanes = from.clippingPlanes;
      to.clipIntersection = from.clipIntersection;
      if (!stencil) return;
      to.stencilWrite = from.stencilWrite;
      to.stencilWriteMask = from.stencilWriteMask;
      to.stencilFunc = from.stencilFunc;
      to.stencilRef = from.stencilRef;
      to.stencilFuncMask = from.stencilFuncMask;
      to.stencilFail = from.stencilFail;
      to.stencilZFail = from.stencilZFail;
      to.stencilZPass = from.stencilZPass;
    };

    if (first) this.frame++;
    this.crowds.begin(scene, camera);
    // What three.js will leave out needs no preparing. In a large world that is nearly everything.
    const view = new THREE.Frustum().setFromProjectionMatrix(
        new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      ),
      cull = !r.capabilities.reversedDepthBuffer,
      seen = (o: Drawn) =>
        !cull || !o.frustumCulled || (o instanceof THREE.Sprite ? view.intersectsSprite(o) : view.intersectsObject(o));
    const walk = (o: THREE.Object3D, plain: boolean): void => {
      if (!o.visible) return;
      plain ||= !!this.sharp?.(o);
      if (o instanceof THREE.LOD && o.autoUpdate) o.update(camera);
      if (o.layers.test(camera.layers)) prepare(o, plain);
      for (const child of o.children) walk(child, plain);
    };
    const prepare = (o: THREE.Object3D, plain: boolean): void => {
      const mesh = o instanceof THREE.Mesh;
      if (!mesh && !(o instanceof THREE.Points) && !(o instanceof THREE.Sprite)) {
        if (o instanceof THREE.Line) {
          const { mask } = o.layers; // its children may still show
          o.layers.mask = 0;
          undo.push(() => (o.layers.mask = mask));
        }
        return;
      }
      if (!seen(o)) return;
      const own = this.ids.get(o) ?? 1 + (this.nextId++ % (SHARP - 1)),
        id = own + (plain ? SHARP : 0);
      this.ids.set(o, own);
      const real = o.material as THREE.Material | THREE.Material[],
        list = Array.isArray(real) ? real : [real];
      let prev = this.prev.get(o)!;
      const stale = !prev || prev.frame < this.frame - 1;
      if (stale)
        this.prev.set(
          o,
          (prev = {
            m: o.matrixWorld.clone(),
            s: o instanceof THREE.SkinnedMesh ? o.matrixWorld.clone().multiply(o.bindMatrixInverse) : null,
            morph: null,
            base: 1,
            frame: this.frame,
          }),
        );

      // What to draw each of its materials with.
      const clearing = list.map(() => none as THREE.Material);
      let anyClear = false;
      const stand = list.map((m, i): THREE.Material => {
        const mat = over ?? m;
        if (!mat?.visible || (mat as THREE.MeshBasicMaterial).wireframe) return none;
        let look = looks.get(mat);
        if (!look) looks.set(mat, (look = solidity(mat)));
        if (mesh && look.clear) {
          clearing[i] = mats.clear;
          anyClear = true;
        }
        if (look.most < look.cut) return none;
        const own = this.ownShaders(o, mat, after, done);
        if (own) {
          own.side = mat.side;
          own.transparent = mat.transparent;
          own.forceSinglePass = true;
          return own;
        }
        if (!mesh) return none;
        return mat.transparent ? mats.sorted : mats.plain;
      });

      const geometry = o.geometry as THREE.BufferGeometry,
        drawn = !!stand.find((m) => m !== none),
        lastShape = drawn ? this.shape(geometry, after) : null,
        lastPlaces = drawn && mesh ? this.places(o, after) : null,
        shape = stale ? null : lastShape,
        places = stale ? null : lastPlaces,
        bones = o instanceof THREE.SkinnedMesh ? this.bones(o.skeleton, after, done, stale) : null,
        morph = mesh ? o.morphTargetInfluences : undefined,
        // Shape keys start from what is left after all of them, unless they are given as differences.
        base = morph ? (geometry.morphTargetsRelative ? 1 : 1 - morph.reduce((a, b) => a + b, 0)) : 1,
        morphed = !!morph && !!prev.morph && prev.morph.length === morph.length && prev.morph.some((x, i) => x !== morph[i]);
      const hooks = (['onBeforeRender', 'onAfterRender'] as const).map(
        (k) => [k, Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null] as const,
      );
      undo.push(() => {
        for (const [k, f] of hooks)
          if (f) o[k] = f as never;
          else delete (o as Partial<THREE.Object3D>)[k];
        o.material = real as never;
      });
      o.material = (Array.isArray(real) ? stand : stand[0]) as never;
      if (drawn && o instanceof THREE.InstancedMesh && !lastPlaces && !list.some((m) => this.counts(over ?? m))) {
        const part = this.crowds.pick(scene, o, stand.some((m) => m instanceof THREE.RawShaderMaterial), real);
        if (part) undo.push(this.crowds.put(o, part, true));
      }
      if (anyClear) clears.push([o as THREE.Mesh, Array.isArray(real) ? clearing : clearing[0]]);
      o.onAfterRender = () => {};
      o.onBeforeRender = (_r, _s, _c, _g, using, group) => {
        const mat = over ?? list[Array.isArray(real) ? ((group as unknown as { materialIndex?: number })?.materialIndex ?? 0) : 0],
          look = looks.get(mat)!;
        if (using !== mats.clear) mimic(using, mat, true);
        else {
          mimic(using, mat, false);
          using.depthTest = true;
        }
        const as = backdrop(o, mat, shared.paint_eye.value) ? 0 : id;
        if (using instanceof THREE.RawShaderMaterial) {
          const v = using.uniforms;
          v.paint_id.value = as;
          v.paint_cut.value = mat.transparent ? look.cut : 0;
          // How far it moved since the last frame, as a matrix. All 0 when it stood still.
          const since = (v.paint_since.value as THREE.Matrix4).identity(),
            moved = !prev.m.equals(o.matrixWorld) && o.matrixWorld.determinant() !== 0;
          if (moved) since.copy(o.matrixWorld).invert().premultiply(prev.m);
          for (let i = 0; i < 16; i++) since.elements[i] = (i % 5 ? 0 : 1) - since.elements[i];
          if (v.paint_was_modelMatrix) (v.paint_was_modelMatrix.value as THREE.Matrix4).copy(prev.m);
          if (v.paint_was_modelViewMatrix)
            (v.paint_was_modelViewMatrix.value as THREE.Matrix4).multiplyMatrices(camera.matrixWorldInverse, prev.m);
          v.paint_twice.value = moved || !!shape || !!places || !!this.changed.get(using);
          v.paint_places.value = places;
          v.paint_placed.value = !!places;
          v.paint_shape.value = shape;
          v.paint_shaped.value = !!shape;
          if (o instanceof THREE.Sprite) v.center.value.copy(o.center);
          resend(using);
          return;
        }
        u.uPrev.value.copy(prev.m);
        if (prev.s) u.uPrevSkin.value.copy(prev.s);
        u.uPrevBones.value = bones;
        u.uPrevPlaces.value = places;
        u.uPrevShape.value = shape;
        u.uMoved.value = !!places;
        u.uShaped.value = !!shape;
        u.uMorphed.value = morphed;
        if (morphed) {
          u.uPrevMorph.value = prev.morph;
          u.uPrevBase.value = prev.base;
        }
        u.uId.value = as;
        u.uSide.value = mat.side;
        u.uFlat.value = !geometry.attributes.normal || !!(mat as THREE.MeshStandardMaterial).flatShading;
        u.uMap.value = look.map;
        if (look.map) u.uMapAt.value.copy(look.map.matrix);
        u.uAlphaMap.value = look.alphaMap;
        if (look.alphaMap) u.uAlphaMapAt.value.copy(look.alphaMap.matrix);
        u.uHas.value.set(+!!look.map, +!!look.alphaMap, +look.vertexAlpha);
        u.uSolid.value = look.most;
        u.uCut.value = look.cut;
        resend(using as THREE.ShaderMaterial);
      };
      after.push(() => {
        prev.frame = this.frame;
        prev.m.copy(o.matrixWorld);
        if (o instanceof THREE.SkinnedMesh) prev.s!.multiplyMatrices(o.matrixWorld, o.bindMatrixInverse);
        if (morph) {
          prev.morph = morph.slice();
          prev.base = base;
        }
      });
    };
    walk(scene, false);
    this.crowds.send();
    this.crowds.meet();

    const bg = scene.background,
      sh = r.shadowMap.autoUpdate,
      cc = r.getClearColor(new THREE.Color()),
      ca = r.getClearAlpha();
    try {
      scene.background = null;
      scene.overrideMaterial = null;
      scene.matrixWorldAutoUpdate = false; // everything is where the picture just had it
      r.shadowMap.autoUpdate = false;
      r.setRenderTarget(target);
      r.setClearColor(0, 0);
      if (first) r.clear();
      r.render(scene, camera);
      // Glass and the like, over the same depths.
      if (clears.length && r.extensions.has('EXT_float_blend')) {
        const { mask: shown } = camera.layers;
        for (const [o, m] of clears) {
          const { mask } = o.layers;
          undo.push(() => (o.layers.mask = mask));
          o.layers.mask = mask & shown ? 1 << 31 : 0;
          o.material = m;
        }
        undo.push(() => (camera.layers.mask = shown));
        camera.layers.mask = 1 << 31;
        u.uClear.value = true;
        last = null;
        r.render(scene, camera);
      }
    } finally {
      u.uClear.value = false;
      for (const f of undo) f();
      scene.background = bg;
      scene.overrideMaterial = over;
      scene.matrixWorldAutoUpdate = moves;
      r.shadowMap.autoUpdate = sh;
      r.setClearColor(cc, ca);
    }
    for (const f of after) f();
  }
}
