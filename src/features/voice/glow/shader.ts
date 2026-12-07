// Adapted from VoiceGlowKit's MIT layer shader and mobile band geometry.
// Upstream attribution and pinned revision: ./vendor/NOTICE.md.
export const glowShader = `
uniform float2 size;
uniform float level;
uniform float time;
uniform float flow;
uniform float reduced;
float4 over(float4 a, float4 b) { return a + b*(1.0-a.a); }
float mask(float d, float mid) {
  if (d >= 1.0) return 0.0;
  return d < mid ? mix(1.0,0.5,d/mid) : mix(0.5,0.0,(d-mid)/(1.0-mid));
}
float3 color(int i) {
  if(i==0) return float3(255,138,64)/255.0;
  if(i==1) return float3(255,177,91)/255.0;
  if(i==2) return float3(244,89,50)/255.0;
  if(i==3) return float3(255,206,136)/255.0;
  if(i==4) return float3(255,151,62)/255.0;
  if(i==5) return float3(236,100,48)/255.0;
  return float3(255,188,105)/255.0;
}
float3 tune(float3 c) {
  float y = dot(c,float3(.213,.715,.072));
  return clamp(mix(float3(y),c,1.5)*1.2,0.0,1.0);
}
float4 lobes(float2 p, float w, float h, float sw, float sh, float opacity) {
  float4 outColor = float4(0);
  for(int i=6;i>=0;i--) {
    float x = i==0 ? 0.0 : ((i==1 || i==3 || i==5) ? -1.0 : 1.0)*float((i+1)/2)*36.0;
    float lw = i==0 ? 74.0 : (i<3 ? 54.0 : (i<5 ? 48.0 : 42.0));
    float lh = i==0 ? 46.0 : (i<3 ? 40.0 : (i<5 ? 32.0 : 26.0));
    float span=252.0*1.35;
    x=mod(x*1.35+flow+span*.5,span)-span*.5;
    float envelope=max(0.0,1.0-pow(x/(span*.5+4.0),2.0));
    float band=.6+.7*level*(.85+.15*sin(time*1.3+float(i)));
    float2 center=float2(size.x*.5+x*w,size.y);
    float2 radius=float2(lw*sw*w,max(.1,lh*sh*h*band*envelope));
    float a=opacity*max(0.0,1.0-length((p-center)/radius)/.77);
    outColor=over(float4(tune(color(i))*a,a),outColor);
  }
  return outColor;
}
float bell(float t) {
  float tail=exp(-pow(1.0/.9,1.55));
  return max(0.0,(exp(-pow(abs(t)/.9,1.55))-tail)/(1.0-tail));
}
float ridge(float d,float width) { return exp(-.5*pow(d/max(1.0,width),2.0)); }
half4 main(float2 p) {
  float breath=reduced>.5 ? .5 : .5+.5*sin(time*6.283185/5.2);
  float e=level+(1.0-level)*.18*breath;
  float w=(.85+.45*e)*1.25;
  float h=(.5+3.0*e)*1.25;
  float lift=70.0*e;
  float base=.15+.85*e;
  float2 from=p-float2(size.x*.5,size.y);
  float bloomMask=mask(length(from/float2(200.0*1.25*w,130.0*1.2*h+lift)),.35);
  // Smooth radial bloom on the GPU; no platform-specific visual view.
  float4 bloom=bloomMask>0.0 ? lobes(p,w,h,1.15*1.15,2.1*1.5,.9) : float4(0);
  bloom*=bloomMask*base*.89;
  float edgeMask=mask(length(from/float2(170.0*1.25*w,64.0*1.2*h+lift)),.45);
  float edgeDistance=min(min(p.x,size.x-p.x),size.y-p.y);
  float4 edge=edgeDistance<1.5 && edgeMask>0.0 ? lobes(p,w,h,1.15,2.1,1.0) : float4(0);
  edge*=edgeMask*base*(1.0-smoothstep(.5,1.5,edgeDistance))*1.16;
  float4 outColor=over(edge,bloom);
  float halfWidth=170.0*1.25*w;
  float apex=min(size.y*.82,(64.0*1.2*h+lift));
  float dist=abs(p.x-size.x*.5), side=size.x*.5+22.0*1.25;
  float tail=.62*pow(clamp((dist-side*.42)/(side*.58),0.0,1.0),2.7);
  float y=size.y+50.0*1.25-apex*(bell(clamp(from.x/halfWidth,-1.0,1.0))+tail);
  float dy=p.y-y, split=(4.0+12.0*(.35+.65*e))*1.25;
  float thickness=2.4*(1.0+.35*e)*3.0;
  float alpha=min(1.0,.6*1.8*e)*.42;
  float4 band=float4(0);
  float a=ridge(dy+split,thickness)*alpha*.7;
  band=over(float4(float3(1,.43,.15)*a,a),band);
  a=ridge(dy-split,thickness)*alpha*.7;
  band=over(float4(float3(1,.75,.46)*a,a),band);
  a=ridge(dy,thickness*.65)*alpha*.9;
  band=over(float4(float3(1,.89,.72)*a,a),band);
  return half4(over(band,outColor));
}`;
