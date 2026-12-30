// FrameReader: works out what the painter needs to know from a finished picture, without the 3D scene behind it.
//
// The painter's strokes live at points in space and ride on a motion value for each pixel. A picture has neither, so:
//   motion   comes from comparing each picture with the last one (optical flow), unless the game supplies it;
//   depth    is a flat sheet facing the camera, unless the game supplies it.
// Both are given in the camera's own space, so nothing about the camera needs to be known.
import * as THREE from 'three';
import type { PassTimer } from './gpu-timer.js';
import { OVER, pass, type Frame } from './painter.js';

type Target = THREE.WebGLRenderTarget;

/** One finished picture, and whatever else the game can hand over. */
export interface Capture {
  /** Display colours, as they would appear on screen. */
  picture: THREE.Texture;
  /** True if `picture` already has the painter's margin round it. Otherwise the edges are mirrored to fill it. */
  margin?: boolean;
  /** What shows through a see-through picture, in display colors. Its own colors must then be multiplied by its alpha. */
  under?: THREE.Vector3;
  /** False if this is the same picture as last time, so nothing has moved. */
  fresh?: boolean;
  /** Distance in front of the camera, in the red channel. */
  depth?: THREE.Texture;
  /** How far each pixel's surface moved since the last frame, in pixels of the painter's canvas (red and green). */
  motion?: THREE.Texture;
  /** Half the camera's vertical field of view, as a tangent. Only matters with `depth`, and need not be exact. */
  tanHalf?: number;
}

const FAR = 1e4;
const BLACK = new THREE.Vector3();
const SEARCHED = 170; // how many pixels high the finest level of the motion search is. At 145, fast turns come out worse

// The move of the view as a whole. Eight numbers describe how any flat surface moves as the camera turns and
// travels, and how everything moves when it only turns. Plain walls, floors and sky show no move of their own, so there
// this fills in. `whole` is the move at a place, in pixels of the painter's canvas.
const WHOLE = `uniform sampler2D view;
vec2 spot(vec2 q){return (q-.5)*2.*vec2(res.x/res.y,1.);}
vec2 whole(vec2 q){vec4 a=texelFetch(view,ivec2(0),0),b=texelFetch(view,ivec2(1,0),0);vec2 p=spot(q);
 return vec2(a.x+a.y*p.x+a.z*p.y,a.w+b.x*p.x+b.y*p.y)+p*dot(b.zw,p);}
`;
// Adds up what `KEPT` found, below: misfit, places compared, places that stayed put, places seen.
const TOTAL = `uniform sampler2D kept;vec4 total(){vec4 t=vec4(0.);for(int i=0;i<24;i++)t+=texelFetch(kept,ivec2(i,0),0);return t;}
float fit(vec4 t){return t.y<.4*(t.w-t.z)||t.y<8.?1.:t.x/t.y;}
`;
const FIT_ROWS = 18; // each adds up two rows of 64 places, so that no pixel has too much to do
// Adds up the equations for those eight numbers: 36 for the matrix and 8 for the right-hand side, four to a pixel.
// Matches count by how firmly the picture fixes them, and less the further they are from the last answer, so that
// things moving on their own drop out. Matches that stayed put, unless most did, must agree far more closely: they are
// often a score bar.
const ADD_UP = `uniform sampler2D firm,move;uniform vec2 res;uniform float near;
${WHOLE}
${TOTAL}
void main(){vec4 t=total();bool most=t.z>.5*t.w;int first=int(gl_FragCoord.x)*4,at[4],to[4];
 for(int k=0;k<4;k++){int n=first+k,i=0;if(n>35){at[k]=n-36;to[k]=-1;continue;}for(;n>=8-i;i++)n-=8-i;at[k]=i;to[k]=i+n;}
 vec4 sum=vec4(0.);
 for(int y=0;y<2;y++)for(int x=0;x<64;x++){vec2 q=vec2(float(x)+.5,floor(gl_FragCoord.y)*2.+float(y)+.5)/vec2(64.,${FIT_ROWS * 2}.);
  q=(q-.5)/float(${OVER})+.5;        // the margin may be a mirror image, which moves the wrong way
  vec3 h=textureLod(firm,q,0.).xyz;float g=h.x+h.y;if(g<1e-5)continue;
  vec2 d=textureLod(move,q,0.).xy,p=spot(q),e=d-whole(q);
  float off=(most||dot(d,d)>.06?1.:100.)*(h.x*e.x*e.x+2.*h.z*e.x*e.y+h.y*e.y*e.y)/g/(near*near);h*=1./((g+.03)*(1.+off)*(1.+off));
  float u[8]=float[8](1.,p.x,p.y,0.,0.,0.,p.x*p.x,p.x*p.y),v[8]=float[8](0.,0.,0.,1.,p.x,p.y,p.x*p.y,p.y*p.y);
  vec2 hd=vec2(h.x*d.x+h.z*d.y,h.z*d.x+h.y*d.y);
  for(int k=0;k<4;k++){int i=at[k],j=to[k];
   sum[k]+=j<0?u[i]*hd.x+v[i]*hd.y:u[i]*(h.x*u[j]+h.z*v[j])+v[i]*(h.z*u[j]+h.y*v[j]);}}
 o0=sum;}`;
// Solves them. With little to go on, the answer stays near a plain shift.
const SOLVE = `uniform sampler2D sums;
void main(){float n[44];for(int c=0;c<11;c++){vec4 s=vec4(0.);for(int y=0;y<${FIT_ROWS};y++)s+=texelFetch(sums,ivec2(c,y),0);for(int k=0;k<4;k++)n[c*4+k]=s[k];}
 float L[64],b[8];int k=0;
 for(int i=0;i<8;i++){b[i]=n[36+i];for(int j=i;j<8;j++)L[j*8+i]=n[k++];
  L[i*9]+=i==0||i==3?.001:i<6?.05:.2;}
 for(int j=0;j<8;j++){for(int m=0;m<j;m++)L[j*9]-=L[j*8+m]*L[j*8+m];L[j*9]=sqrt(max(L[j*9],1e-6));
  for(int i=j+1;i<8;i++){for(int m=0;m<j;m++)L[i*8+j]-=L[i*8+m]*L[j*8+m];L[i*8+j]/=L[j*9];}}
 for(int i=0;i<8;i++){for(int m=0;m<i;m++)b[i]-=L[i*8+m]*b[m];b[i]/=L[i*9];}
 for(int i=7;i>=0;i--){for(int m=i+1;m<8;m++)b[i]-=L[m*8+i]*b[m];b[i]/=L[i*9];}
 o0=gl_FragCoord.x<1.?vec4(b[0],b[1],b[2],b[3]):vec4(b[4],b[5],b[6],b[7]);}`;

// After a sudden turn the last frame's answer is no help, and the search below can lose its way. So first try shifting
// the whole picture by many steps, and note how badly each fits. That is a lot of work, so it is left out while the last answer still
// fits. Things fixed to the screen, such as a score bar, would always vote for no move, so they are left out and counted.
const SHIFTS = [16, 8] as const; // steps to each side, across and up
const STEP = 1 / 60; // of the picture's height
const BEND = 1 / 3; // a turning camera moves the sides more than the middle. This suits a view about 60 degrees high
const misfit = (from: string, rows: string) => `float s=0.,W=0.,held=0.,seen=0.;
 for(int y=${rows})for(int x=0;x<42;x++){vec2 q=((vec2(x,y)+.5)/vec2(42.,24.)-.5)/float(${OVER})+.5,p=spot(q),b=q-(${from})/res;
  vec3 c=textureLod(now,q,lod).rgb,g=abs(c-textureLod(now,q+vec2(lap,0.)/res,lod).rgb)+abs(c-textureLod(now,q+vec2(0.,lap)/res,lod).rgb),a=abs(c-textureLod(was,q,lod).rgb);
  float shows=g.r+g.g+g.b;if(shows<.03)continue;                       // a plain place fits every shift
  seen++;if(a.r+a.g+a.b<.1*shows){held++;continue;}
  if(b!=clamp(b,0.,1.))continue;vec3 e=c-textureLod(was,b,lod).rgb;s+=min(sqrt(dot(e,e)),.15);W++;}`;
// How badly the last answer fits, one row of places to a pixel.
const KEPT = `uniform sampler2D now,was;uniform vec2 res;uniform float lod;
${WHOLE}
void main(){float lap=exp2(lod);int row=int(gl_FragCoord.x);${misfit('whole(q)', 'row;y<=row;y++')}
 o0=vec4(s,W,held,seen);}`;
const SHIFT = `uniform sampler2D now,was;uniform vec2 res;uniform float lod;
${WHOLE}
${TOTAL}
void main(){vec4 t=total();o0=vec4(1.);if(t.z>.5*t.w||fit(t)<.03)return;
 float lap=exp2(lod);vec2 d=(floor(gl_FragCoord.xy)-vec2(${SHIFTS}.))*res.y*${STEP};${misfit(`d+p*dot(d,p)*${BEND.toFixed(4)}`, '0;y<24;y++')}
 o0.r=fit(vec4(s,W,held,seen));}`;
const PICK = `uniform sampler2D fits,view;uniform vec2 res;
${TOTAL}
void main(){vec4 t=total();ivec2 n=ivec2(${SHIFTS}),at=n;float best=1.,held=t.z/max(t.w,1.),last=fit(t);
 if(held>.5){o0=vec4(0.);return;}if(last<.03){o0=texelFetch(view,ivec2(gl_FragCoord.xy),0);return;}
 for(int y=0;y<=2*n.y;y++)for(int x=0;x<=2*n.x;x++){float c=texelFetch(fits,ivec2(x,y),0).r;if(c<best){best=c;at=ivec2(x,y);}}
 vec2 d=vec2(at-n)*res.y*${STEP};
 o0=last<best*1.1+.001?texelFetch(view,ivec2(gl_FragCoord.xy),0):gl_FragCoord.x<1.?vec4(d.x,0.,0.,d.y):vec4(0.,0.,d*${BEND.toFixed(4)});}`;

// One level of the search. For each pixel, start from the move its coarser neighbours agreed on, try a few others, then
// sharpen the best. Where the picture is flat nothing pulls it away from the coarser move.
// Most of the time goes on the finest level (`fine`), so it tries fewer moves and passes over flat places.
// Besides the move (o1) it keeps how firmly the picture fixes it, and in which direction (o0, a 2 x 2 matrix).
const MATCH = `uniform sampler2D now,was,coarse,last;uniform vec2 res;uniform float lod;uniform bool first,fine;
${WHOLE}
vec3 C[49];vec2 px,near;
float inside(vec2 q){return q.x>0.&&q.y>0.&&q.x<1.&&q.y<1.?1.:0.;}          // past the edge there is nothing to compare
float cost(vec2 d){float s=0.,W=0.;for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){vec2 q=uv+vec2(x,y)*px;
  float w=inside(q)*inside(q-d*px)/(1.+.5*float(x*x+y*y));vec3 e=C[(y+3)*7+x+3]-textureLod(was,q-d*px,lod).rgb;s+=w*sqrt(dot(e,e)+1e-6);W+=w;}return W<2.?9.:s/W+(first?.02:.004)*length(d-near);}
vec2 best;float e;
void tryOut(vec2 d){if(fine&&length(d-best)<.25)return;float c=cost(d);if(c<e){e=c;best=d;}}
void main(){float k=exp2(lod);px=k/res;
 for(int y=-3;y<=3;y++)for(int x=-3;x<=3;x++)C[(y+3)*7+x+3]=textureLod(now,uv+vec2(x,y)*px,lod).rgb;
 near=first?whole(uv)/k:textureLod(coarse,uv,0.).xy/k;
 vec3 H=vec3(0.);
 for(int y=1;y<6;y++)for(int x=1;x<6;x++){vec3 gx=(C[y*7+x+1]-C[y*7+x-1])*.5,gy=(C[y*7+x+7]-C[y*7+x-7])*.5;H+=inside(uv+vec2(x-3,y-3)*px)*vec3(dot(gx,gx),dot(gy,gy),dot(gx,gy));}
 best=near;e=cost(best);
 if(fine&&H.x+H.y<.0002&&e<.01){o0=vec4(H,1.);o1=vec4(near*k,0.,1.);return;} // nothing here fixes the move
 if(first){for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){vec2 d=vec2(x,y);float c=cost(d);if(c<e){e=c;best=d;}}}
 else{vec2 cp=1./vec2(textureSize(coarse,0));
  if(!fine)for(int i=0;i<4;i++)tryOut(textureLod(coarse,uv+vec2(i<2?-1.:1.,(i&1)==0?-1.:1.)*cp,0.).xy/k);
  tryOut(vec2(0.));}
 tryOut(whole(uv)/k);tryOut(textureLod(last,uv,0.).xy/k);
 float PULL=.004+.12*(H.x+H.y),det=(H.x+PULL)*(H.y+PULL)-H.z*H.z;
 int turns=fine?1:3;
 for(int i=0;i<turns;i++){vec2 b=-PULL*(best-near);
  for(int y=1;y<6;y++)for(int x=1;x<6;x++){vec3 gx=(C[y*7+x+1]-C[y*7+x-1])*.5,gy=(C[y*7+x+7]-C[y*7+x-7])*.5,
    r=C[y*7+x]-textureLod(was,uv+(vec2(x-3,y-3)-best)*px,lod).rgb;r*=inside(uv+vec2(x-3,y-3)*px)*inside(uv+(vec2(x-3,y-3)-best)*px);b-=vec2(dot(gx,r),dot(gy,r));}
  vec2 st=vec2((H.y+PULL)*b.x-H.z*b.y,(H.x+PULL)*b.y-H.z*b.x)/det;st*=min(1.,1.5/max(length(st),1e-6));
  float c=cost(best+st);if(c>=e)break;e=c;best+=st;}
 o0=vec4(H*exp(-e*12.),1.);o1=vec4(best*k,0.,1.);}`;

// Neighbours of similar colour settle on one move together. An edge only fixes the move across itself, so adding up
// the matrices lets edges in different directions complete each other. Flat areas lean on the move of the whole view.
const SPREAD = `uniform sampler2D firm,move,now;uniform vec2 res;uniform float lod,strict;uniform int reach;
${WHOLE}
void main(){vec2 px=exp2(lod)/res;vec3 c=textureLod(now,uv,lod).rgb,H=vec3(0.);vec2 b=vec2(0.),mean=vec2(0.);float W=0.;
 for(int y=-reach;y<=reach;y++)for(int x=-reach;x<=reach;x++){vec2 q=uv+vec2(x,y)*px;vec3 h=textureLod(firm,q,0.).xyz,e=textureLod(now,q,lod).rgb-c;
  vec2 d=textureLod(move,q,0.).xy;if(q!=clamp(q,0.,1.))continue;float w=exp(-float(x*x+y*y)/7.-dot(e,e)*strict);
  H+=w*h;b+=w*vec2(h.x*d.x+h.z*d.y,h.z*d.x+h.y*d.y);mean+=w*d;W+=w;}
 float T=H.x+H.y,pull=.0006*W+mix(.15,.01,4.*(H.x*H.y-H.z*H.z)/(T*T+1e-9))*T; // nearly parallel edges do not fix the move along themselves
 H.xy+=pull;b+=pull*mix(whole(uv),mean/W,.75);
 o0=vec4(vec2(H.y*b.x-H.z*b.y,H.x*b.y-H.z*b.x)/(H.x*H.y-H.z*H.z),0.,1.);}`;

// Where the overall move explains the picture as well as the local one does, take the overall one: it is far steadier.
const CHOOSE = `uniform sampler2D now,was,move;uniform vec2 res;uniform float lod;
${WHOLE}
void main(){vec2 px=exp2(lod)/res,a=textureLod(move,uv,0.).xy,b=whole(uv);float A=0.,B=0.,W=0.;if(length(a-b)<.05){o0=o1=vec4(b,0.,1.);return;}
 for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){vec2 q=uv+vec2(x,y)*px*1.5;if(q!=clamp(q,0.,1.))continue;vec3 c=textureLod(now,q,lod).rgb;
  A+=min(length(c-textureLod(was,q-a/res,lod).rgb),.2);B+=min(length(c-textureLod(was,q-b/res,lod).rgb),.2);W++;}
 A/=W;B/=W;o0=vec4(mix(b,a,smoothstep(0.,.002,B-A*.9)),0.,1.);o1=o0;}`;

// Turns depth and motion into the points, directions and moves the painter reads.
const LIFT = `uniform sampler2D now,move,depth,depthWas;uniform vec2 res,tanHalf;uniform float lod;uniform bool hasDepth,hasMotion,still;
float zAt(sampler2D t,vec2 q){return clamp(texelFetch(t,ivec2(clamp(q,0.,.99999)*vec2(textureSize(t,0))),0).r,1e-3,${(FAR / 2).toFixed(1)});}
vec3 at(vec2 q,float z){return vec3((q*2.-1.)*tanHalf*z,-z);}
vec2 moved(){if(still)return vec2(0.);if(hasMotion)return textureLod(move,uv,0.).xy;
 vec2 n=vec2(textureSize(move,0)),b=floor(uv*n-.5)+.5,d=vec2(0.);vec3 c=textureLod(now,uv,1.).rgb;float W=0.;
 for(int i=0;i<4;i++){vec2 q=(b+vec2(i&1,i>>1))/n,f=1.-abs(uv*n-q*n);vec3 e=textureLod(now,q,lod).rgb-c;   // keep a mover's motion off what is behind it
  float w=(f.x*f.y+.01)*exp(-dot(e,e)*160.)+1e-6;d+=w*textureLod(move,q,0.).xy;W+=w;}return d/W;}
// How far the picture turned here, in radians: half the curl of the motion. Where a neighbour moves too differently to
// be the same thing turning, it is another object and says nothing. Guessed motion is too rough: using it made strokes
// slip more, not less.
float turned(vec2 m){if(still||!hasMotion)return 0.;float r=2.,s=0.,n=0.;
 for(int i=0;i<4;i++){vec2 o=i==0?vec2(r,0.):i==1?vec2(-r,0.):i==2?vec2(0.,r):vec2(0.,-r);vec2 d=textureLod(move,uv+o/res,0.).xy-m;
  if(length(d)<.35*r){s+=(o.x*d.y-o.y*d.x)/(r*r);n++;}}
 return n<3.?0.:s/n;}
void main(){vec2 m=moved(),q=uv-m/res;float spin=turned(m);
 if(!hasDepth){vec3 P=at(uv,1.);o0=vec4(P,1.);o1=vec4(0.,0.,1.,0.);o2=vec4(P-at(q,1.),spin);return;}
 float z=zAt(depth,uv),z0=still?z:zAt(depthWas,q);if(abs(z0-z)>.08*z)z0=z;            // the last frame shows something else there
 vec3 P=at(uv,z);vec2 e=1./res;
 vec2 l=uv-vec2(e.x,0.),r=uv+vec2(e.x,0.),d=uv-vec2(0.,e.y),u=uv+vec2(0.,e.y);
 float zl=zAt(depth,l),zr=zAt(depth,r),zd=zAt(depth,d),zu=zAt(depth,u);                  // the nearer neighbour is on the same surface
 vec3 X=abs(zl-z)<abs(zr-z)?P-at(l,zl):at(r,zr)-P,Y=abs(zd-z)<abs(zu-z)?P-at(d,zd):at(u,zu)-P,n=normalize(cross(X,Y));
 if(dot(n,P)>0.)n=-n;o0=vec4(P,1.);o1=vec4(n,0.);o2=vec4(P-at(q,z0),spin);}`;

const TAKE = `uniform sampler2D src;uniform bool margin;uniform vec3 under;
void main(){vec2 q=margin?uv:(uv-.5)*float(${OVER})+.5;q=1.-abs(1.-abs(q));vec4 c=texture(src,q);o0=vec4(c.rgb+under*(1.-c.a),1.);}`;
const KEEP = `uniform sampler2D src;void main(){o0=vec4(texture(src,uv).r);}`;

export class FrameReader {
  private w = 0;
  private h = 0;
  /** The finest level of the motion search, as a mipmap level of the picture. It can fall between two. */
  private finest = 0;
  private started = false;
  private pictures!: [Target, Target];
  private depths!: [Target, Target];
  /** Finest first. Each has the raw match and the smoothed result. */
  private levels: [Target, Target][] = [];
  private last!: Target;
  /** The eight numbers for the move of the whole view, and the one before. */
  private readonly view: [Target, Target];
  private readonly sums: Target;
  private readonly kept: Target;
  private readonly fits: Target;
  private surface!: Target;
  private readonly quad: THREE.Mesh;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly mTake = pass(TAKE, { src: null, margin: false, under: new THREE.Vector3() });
  private readonly mKeep = pass(KEEP, { src: null });
  private readonly mAddUp = pass(ADD_UP, {
    firm: null,
    move: null,
    kept: null,
    view: null,
    res: new THREE.Vector2(),
    near: 0,
  });
  private readonly mSolve = pass(SOLVE, { sums: null });
  private readonly mKept = pass(KEPT, { now: null, was: null, view: null, res: new THREE.Vector2(), lod: 0 });
  private readonly mShift = pass(SHIFT, {
    now: null,
    was: null,
    kept: null,
    view: null,
    res: new THREE.Vector2(),
    lod: 0,
  });
  private readonly mPick = pass(PICK, { kept: null, fits: null, view: null, res: new THREE.Vector2() });
  private readonly mMatch = pass(
    MATCH,
    {
      now: null,
      was: null,
      coarse: null,
      last: null,
      view: null,
      res: new THREE.Vector2(),
      lod: 0,
      first: false,
      fine: false,
    },
    2,
  );
  private readonly mSpread = pass(SPREAD, {
    firm: null,
    move: null,
    now: null,
    view: null,
    res: new THREE.Vector2(),
    lod: 0,
    reach: 3,
    strict: 0,
  });
  private readonly mChoose = pass(
    CHOOSE,
    { now: null, was: null, move: null, view: null, res: new THREE.Vector2(), lod: 0 },
    2,
  );
  private readonly mLift = pass(
    LIFT,
    {
      now: null,
      move: null,
      depth: null,
      depthWas: null,
      res: new THREE.Vector2(),
      tanHalf: new THREE.Vector2(),
      lod: 0,
      hasDepth: false,
      hasMotion: false,
      still: false,
    },
    3,
  );

  /** Set this to time the motion search on the GPU. */
  timer: PassTimer | null = null;

  constructor(private readonly r: THREE.WebGLRenderer) {
    const triangle = new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3);
    this.quad = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', triangle));
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    const numbers = (w: number, h: number) =>
      new THREE.WebGLRenderTarget(w, h, {
        type: THREE.FloatType,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        depthBuffer: false,
      });
    this.view = [numbers(2, 1), numbers(2, 1)];
    this.sums = numbers(11, FIT_ROWS);
    this.kept = numbers(24, 1);
    this.fits = numbers(2 * SHIFTS[0] + 1, 2 * SHIFTS[1] + 1);
  }

  /** Motion found by the last `read`, in pixels of the painter's canvas. Empty if the game supplied it. */
  get found(): Target {
    return this.levels[0][0];
  }

  /** Forget the last picture, for example when switching to another source. */
  reset(): void {
    this.started = false;
  }

  private free(): void {
    if (this.w)
      for (const t of [...this.pictures, ...this.depths, ...this.levels.flat(), this.last, this.surface]) t.dispose();
  }
  /** Free everything it keeps on the GPU. Do not use it afterwards. */
  dispose(): void {
    this.free();
    this.w = 0;
    for (const t of [...this.view, this.sums, this.kept, this.fits]) t.dispose();
    const { mTake, mKeep, mAddUp, mSolve, mKept, mShift, mPick, mMatch, mSpread, mChoose, mLift } = this;
    for (const m of [mTake, mKeep, mAddUp, mSolve, mKept, mShift, mPick, mMatch, mSpread, mChoose, mLift]) m.dispose();
    this.quad.geometry.dispose();
  }

  private fit(w: number, h: number): void {
    if (this.w === w && this.h === h) return;
    this.free();
    this.w = w;
    this.h = h;
    this.started = false;
    const make = (W: number, H: number, type: THREE.TextureDataType, more: THREE.RenderTargetOptions = {}) =>
      new THREE.WebGLRenderTarget(Math.max(1, W), Math.max(1, H), {
        type,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
        ...more,
      });
    const picture = () =>
        make(w, h, THREE.UnsignedByteType, { minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true }),
      nearest = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter } as const,
      depth = () => make(w, h, THREE.FloatType, { format: THREE.RedFormat, ...nearest });
    this.pictures = [picture(), picture()];
    this.depths = [depth(), depth()];
    this.finest = Math.max(0, Math.log2(h / SEARCHED));
    this.levels = [];
    for (let l = this.finest; h / 2 ** l >= 12 || !this.levels.length; l++) {
      const level = (count: number) => make(Math.round(w / 2 ** l), Math.round(h / 2 ** l), THREE.HalfFloatType, { count });
      this.levels.push([level(2), level(1)]);
    }
    this.last = make(Math.round(w / 2 ** this.finest), Math.round(h / 2 ** this.finest), THREE.HalfFloatType);
    this.surface = make(w, h, THREE.FloatType, { count: 3, ...nearest });
    this.surface.textures[1].type = this.surface.textures[2].type = THREE.HalfFloatType;
  }

  private run(mat: THREE.RawShaderMaterial, to: Target, set: Record<string, unknown>): void {
    for (const k in set) mat.uniforms[k].value = set[k];
    this.quad.material = mat;
    this.r.setRenderTarget(to);
    this.r.render(this.scene, this.camera);
  }

  /** `w` and `h` are the painter's canvas, margin included (`painter.w`, `painter.h`). */
  read(c: Capture, w: number, h: number): Frame {
    this.fit(w, h);
    const res = new THREE.Vector2(w, h),
      still = c.fresh === false || !this.started;
    this.timer?.mark('Read picture');
    if (c.fresh !== false || !this.started) {
      this.pictures.reverse();
      this.run(this.mTake, this.pictures[0], { src: c.picture, margin: !!c.margin, under: c.under ?? BLACK });
      if (c.depth) {
        this.depths.reverse();
        this.run(this.mKeep, this.depths[0], { src: c.depth });
      }
    }
    const now = this.pictures[0].texture;
    if (!still && !c.motion) this.search(now, this.pictures[1].texture, res);
    this.started = true;
    const tan = (c.tanHalf ?? 0.4) * OVER,
      tanHalf = new THREE.Vector2((tan * w) / h, tan);
    this.run(this.mLift, this.surface, {
      now,
      move: c.motion ?? this.found.texture,
      depth: this.depths[0].texture,
      depthWas: this.depths[1].texture,
      res,
      tanHalf,
      lod: Math.round(this.finest), // a whole level is cheaper to read, and this pass is full size
      hasDepth: !!c.depth,
      hasMotion: !!c.motion,
      still,
    });
    const [position, normal, motion] = this.surface.textures,
      n = 0.01;
    return {
      picture: now,
      position,
      normal,
      motion,
      viewProjection: new THREE.Matrix4().makePerspective(
        -tanHalf.x * n,
        tanHalf.x * n,
        tanHalf.y * n,
        -tanHalf.y * n,
        n,
        FAR,
      ),
      eye: new THREE.Vector3(),
      right: new THREE.Vector3(1, 0, 0),
      up: new THREE.Vector3(0, 1, 0),
      far: FAR,
      pixel: (2 * tan) / h,
      scale: c.depth ? 6 : 1,
      byColour: 1,
    };
  }

  /** A first guess at the view's move: the last one, or a shift of the whole picture if that fits better. */
  private shiftView(now: THREE.Texture, was: THREE.Texture, res: THREE.Vector2): void {
    const view = this.view[0].texture,
      lod = Math.max(0, Math.log2(this.h / 60));
    const kept = this.kept.texture;
    this.run(this.mKept, this.kept, { now, was, view, res, lod });
    this.run(this.mShift, this.fits, { now, was, kept, view, res, lod });
    this.run(this.mPick, this.view[1], { kept, fits: this.fits.texture, view, res });
    this.view.reverse();
  }

  /** Improve it from one level's matches. Those further off than about `near` pixels count less. */
  private fitView(raw: Target, res: THREE.Vector2, near: number): void {
    const [firm, move] = raw.textures;
    this.run(this.mAddUp, this.sums, { firm, move, kept: this.kept.texture, view: this.view[0].texture, res, near });
    this.run(this.mSolve, this.view[1], { sums: this.sums.texture });
    this.view.reverse();
  }

  private search(now: THREE.Texture, was: THREE.Texture, res: THREE.Vector2): void {
    const n = this.levels.length;
    this.shiftView(now, was, res);
    for (let i = n - 1; i >= 0; i--) {
      const [raw, smooth] = this.levels[i],
        lod = this.finest + i,
        first = i === n - 1;
      const coarse = first ? null : this.levels[i + 1][1].texture;
      this.run(this.mMatch, raw, {
        now,
        was,
        coarse,
        last: this.last.texture,
        view: this.view[0].texture,
        res,
        lod,
        first,
        fine: i === 0,
      });
      if (i < 3) for (const near of [1.5, 0.5]) this.fitView(raw, res, near * 2 ** lod);
      this.run(this.mSpread, smooth, {
        firm: raw.textures[0],
        move: raw.textures[1],
        now,
        res,
        lod,
        reach: i ? 3 : 2,
        strict: 20 + 140 / (i + 1),
        view: this.view[0].texture,
      });
    }
    const [raw, smooth] = this.levels[0],
      view = this.view[0].texture;
    this.run(this.mChoose, raw, { now, was, move: smooth.texture, view, res, lod: this.finest });
    // Swap, so the next search can start from this result.
    const done = smooth;
    this.levels[0][1] = this.last;
    this.last = done;
  }
}

/** What a painter is told about a scene, from least to most. */
export type Given = 'picture' | 'depth' | 'motion' | 'scene';

/**
 * Cuts a scene's frame down to what a game could hand over: its picture; that and depth; or both and motion.
 * Use as `painter.filter`, to compare them with the full scene.
 */
export class Blinkers {
  private readonly cut = pass(
    `uniform sampler2D gPos,gDis;uniform mat4 VP,VPwas;uniform vec2 res;
void main(){vec4 a=texture(gPos,uv);if(a.w<.5){o0=vec4(${FAR.toFixed(1)});o1=vec4(0.);
  mat4 I=inverse(VP);vec4 f=I*vec4(uv*2.-1.,.999,1.),b=VPwas*vec4(f.xyz/f.w,1.);o1.xy=(uv-(b.xy/b.w*.5+.5))*res;return;}
 vec4 p=VP*vec4(a.xyz,1.),b=VPwas*vec4(a.xyz-texture(gDis,uv).xyz,1.);o0=vec4(p.w);o1=vec4((p.xy/p.w-b.xy/b.w)*.5*res,0.,1.);}`,
    {
      gPos: null,
      gDis: null,
      VP: new THREE.Matrix4(),
      VPwas: new THREE.Matrix4(),
      res: new THREE.Vector2(),
    },
    2,
  );
  private target: Target | null = null;
  private was: THREE.Matrix4 | null = null;
  private readonly quad = new THREE.Mesh(
    new THREE.BufferGeometry().setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
    ),
    this.cut,
  );
  given: Given = 'picture';

  constructor(
    private readonly r: THREE.WebGLRenderer,
    readonly reader: FrameReader,
  ) {
    this.quad.frustumCulled = false;
  }

  /** True motion of each pixel, in pixels of the painter's canvas. */
  get motion(): THREE.Texture | undefined {
    return this.target?.textures[1];
  }

  readonly filter = (f: Frame): Frame => {
    if (this.given === 'scene') return f;
    const { width: w, height: h } = f.picture.image as { width: number; height: number };
    if (this.target?.width !== w || this.target.height !== h) {
      this.target?.dispose();
      this.target = new THREE.WebGLRenderTarget(w, h, {
        type: THREE.FloatType,
        count: 2,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        depthBuffer: false,
      });
    }
    const u = this.cut.uniforms,
      tanHalf = (f.pixel * h) / 2 / OVER;
    u.gPos.value = f.position;
    u.gDis.value = f.motion;
    u.VP.value = f.viewProjection;
    u.VPwas.value = this.was ?? f.viewProjection;
    u.res.value.set(w, h);
    this.was = f.viewProjection;
    this.r.setRenderTarget(this.target);
    this.r.render(this.quad, new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1));
    const [depth, motion] = this.target.textures;
    return this.reader.read(
      {
        picture: f.picture,
        margin: true,
        depth: this.given === 'picture' ? undefined : depth,
        motion: this.given === 'motion' ? motion : undefined,
        tanHalf,
      },
      w,
      h,
    );
  };
}
