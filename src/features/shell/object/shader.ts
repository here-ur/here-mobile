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

half4 main(float2 pixel) {
  float extent=radius*scale*(1.65+2.0*length(pull))+length(blur);
  if(length(pixel-size*.5-offset)>extent) return half4(0.0);
  float breath=reduced>.5 ? 0.0 : sin(time*1.35)*.012;
  float r=radius*scale*(1.0+breath+.025*pulse);
  float2 uv=(pixel-size*.5-offset)/(r*wallScale);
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
  float feather=clamp(r*.094,2.4,8.7)/r;
  float edge=sqrt(feather*feather+shutter*shutter);
  float core=1.0-smoothstep(1.0-edge,1.0+edge,d);
  float scatter=1.0-smoothstep(.755-edge,1.245+edge,d);
  float coverage=mix(core,scatter,.30);

  float2 light=float2(-.20*cos(roll)+.29*sin(roll),-.29*cos(roll)-.20*sin(roll));
  float diffuse=1.0-smoothstep(.06,1.58,length(uv-light));
  float3 color=mix(float3(.25,.55,.71),float3(.40,.75,.84),diffuse);
  color+=held*.025+pulse*.035;
  return half4(color*coverage,coverage);
}`;
