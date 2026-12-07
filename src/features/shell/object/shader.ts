// Original Here circle. Soft diffuse color, with no texture or glossy highlight.
export const objectShader = `
uniform float2 size;
uniform float2 offset;
uniform float radius;
uniform float scale;
uniform float2 pull;
uniform float time;
uniform float held;
uniform float pulse;
uniform float reduced;
uniform float2 blur;

float4 circle(float2 pixel) {
  float breath=reduced>.5 ? 0.0 : sin(time*1.35)*.012;
  float r=radius*scale*(1.0+breath+.025*pulse);
  float2 uv=(pixel-size*.5-offset)/r;
  // Keep the leading edge at the dragged point. Displace the trailing edge
  // along the spring extension and narrow the perpendicular axis to conserve area.
  float strain=length(pull);
  float2 axis=pull/max(strain,.00001);
  uv+=pull;
  float2 axial=axis*dot(uv,axis);
  uv=axial/(1.0+strain)+(uv-axial)*(1.0+strain);
  float d=length(uv);
  float edge=1.2/r;
  float coverage=1.0-smoothstep(1.0-edge,1.0+edge,d);
  // Broad, quiet lighting keeps the object a simple blue circle at every angle.
  float shade=clamp(.5+uv.y*.25+uv.x*.08,0.0,1.0);
  float3 color=mix(float3(.36,.73,.84),float3(.25,.58,.74),shade);
  color+=held*.025+pulse*.035;
  float halo=exp(-max(0.0,d-1.0)*14.0)*.035;
  float alpha=coverage+halo*(1.0-coverage);
  return float4(color*coverage+float3(.23,.54,.7)*halo*(1.0-coverage),alpha);
}
half4 main(float2 pixel) {
  float extent=radius*scale*(1.65+2.0*length(pull))+length(blur);
  if(length(pixel-size*.5-offset)>extent) return half4(0.0);
  if(length(blur)<.7) return half4(circle(pixel));
  // Short directional shutter blur, only while the circle is moving.
  float4 sum=float4(0.0);
  for(int i=0;i<9;i++) {
    float t=float(i)/8.0-.5;
    sum+=circle(pixel+blur*t);
  }
  return half4(sum/9.0);
}`;
