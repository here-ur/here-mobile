import { armShoulder, shoulderWidth, wristWidth, palmWidth, elbowBow, extendedArmMargin } from './arms.ts';

export const glowRadius = 2.75;

// Original Here circle. Soft diffuse color, with no texture or glossy highlight.
export const objectShader = `
uniform float2 size;
uniform float2 offset;
uniform float radius;
uniform float scale;
uniform float2 pull;
uniform float2 wallScale;
uniform float2 contact;
uniform float contactFalloff;
uniform float time;
uniform float roll;
uniform float held;
uniform float pulse;
uniform float reduced;
uniform float2 blur;
uniform float arms;
uniform float4 armTips;

// A bowed upper arm, a narrower wrist and a rounded palm, in body radii.
float2 armDistances(float2 p, float2 tip) {
  float2 shoulder=float2(${armShoulder.x},${armShoulder.y});
  float2 span=tip-shoulder;
  float2 bend=${elbowBow}*float2(span.y,-span.x);
  float2 a=shoulder;
  float distanceToArm=8.;
  for (int i=1; i<=5; ++i) {
    float t=float(i)*.2;
    float2 b=shoulder+t*span+(2.*t*(1.-t))*bend;
    float2 segment=b-a;
    float u=clamp(dot(p-a,segment)/max(dot(segment,segment),.00001),0.,1.);
    float along=(float(i)-1.+u)*.2;
    float palm=along*along;
    float width=${wristWidth}+(${shoulderWidth}-${wristWidth})*(1.-along)*(1.-along)
                             +(${palmWidth}-${wristWidth})*palm*palm;
    distanceToArm=min(distanceToArm,length(p-a-u*segment)-width);
    a=b;
  }
  // A small thumb breaks the circular outline of the palm.
  float2 tangent=normalize(span-bend+float2(.0001));
  float2 inward=float2(-tangent.y,tangent.x);
  float thumb=length(p-tip-.07*tangent-.24*inward)-.16;
  float joint=max(.085-abs(thumb-distanceToArm),0.);
  float hand=min(length(p-tip)-${palmWidth},thumb);
  return float2(min(thumb,distanceToArm)-joint*joint/.34,hand);
}

half4 main(float2 pixel) {
  float2 local=pixel-size*.5-offset;
  float baseRadius=radius*scale;
  float distanceFromCenter=length(local);
  float glowReach=baseRadius*${glowRadius};
  float extent=baseRadius*(1.65+${extendedArmMargin}*arms+2.0*length(pull))+length(blur);
  if(distanceFromCenter>max(glowReach,extent)) return half4(0.0);
  float falloff=max(0.,1.-dot(local,local)/(glowReach*glowReach));
  float glowAlpha=.46*falloff*falloff;
  float warmth=smoothstep(.46,.92,falloff);
  float3 glowColor=mix(float3(1.,.57,.18),float3(1.,.72,.32),warmth);
  half4 glow=half4(glowColor*glowAlpha,glowAlpha);
  if(distanceFromCenter>extent) return glow;
  float breath=reduced>.5 ? 0.0 : sin(time*1.35)*.012;
  float r=baseRadius*(1.0+breath+.025*pulse);
  float2 uv=local/(r*wallScale);
  float strain=length(pull);
  if(strain>.00001) {
    float2 axis=pull/strain;
    float2 normal=float2(-axis.y,axis.x);
    float across=dot(uv,normal);
    float side=across-dot(contact,normal)*.8;
    float extension=strain*(.45+.55*exp(-contactFalloff*side*side));
    // Each parallel slice stretches around its rear pole. The inverse stays
    // smooth through the shoulders and outside the rim used for feathering.
    float halfReach=.5*extension;
    float along=(dot(uv,axis)+strain-halfReach)/(1.0+halfReach);
    uv=axis*along+normal*across;
  }
  float d=length(uv);
  // Project shutter displacement onto the silhouette normal instead of
  // evaluating the entire deformation for each blur sample.
  float2 outward=uv/max(d,.001);
  float shutter=.5*abs(dot(blur,outward))/r;
  // A soft rim is visible at rest. Directional shutter blur widens it during a flick.
  float feather=clamp(r*.023,.75,2.1)/r;
  float edge=sqrt(feather*feather+shutter*shutter);
  float coverage=1.0-smoothstep(1.0-edge,1.0+edge,d);

  float2 light=float2(-.20*cos(roll)+.29*sin(roll),-.29*cos(roll)-.20*sin(roll));
  float diffuse=1.0-smoothstep(.06,1.58,length(uv-light));
  float3 color=mix(float3(.92,.35,.075),float3(1.,.71,.37),diffuse);
  color+=held*.025+pulse*.035;
  half4 objectColor=half4(color*coverage,coverage);
  if (arms>.001 && uv.y>-.25 && d>.42) {
    float2 tip=uv.x<0. ? armTips.xy : armTips.zw;
    float2 distances=armDistances(float2(abs(uv.x),uv.y),tip);
    float arm=distances.x;
    float softness=.82*edge;
    float behind=(1.-coverage)*(1.-smoothstep(-softness,softness,arm))*smoothstep(.02,.36,arms);
    float depth=smoothstep(.22,1.75,uv.y);
    float rounded=1.-smoothstep(-.29,.075,arm);
    float3 armColor=mix(float3(.92,.34,.07),float3(1.,.62,.26),.22+.66*rounded-.16*depth);
    // As the raised hand folds inward, the palm passes in front of the body.
    float fold=(1.-smoothstep(.68,1.22,tip.y))*smoothstep(.72,.96,arms);
    float palm=fold*coverage*(1.-smoothstep(-softness,softness,distances.y));
    objectColor=half4(color*(coverage-palm)+armColor*(behind+palm),coverage+behind);
  }
  return objectColor+glow*(1.-objectColor.a);
}`;
