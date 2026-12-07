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
    float extension=strain*exp(-contactFalloff*side*side);
    // Displace the touched strip most at the leading rim. Solve the monotone
    // warp analytically so the pinch stays rounded even during a fast flick.
    float along=dot(uv,axis)+strain;
    float chord=sqrt(max(0.0,1.0-across*across));
    float span=max(.08,2.0*chord);
    float reach=extension*(.58+.42*chord)*smoothstep(0.0,.35,chord);
    along-=reach*clamp((along+chord)/(span+reach),0.0,1.0);
    uv=axis*along+normal*across;
  }
  float d=length(uv);
  // Project shutter displacement onto the silhouette normal instead of
  // evaluating the entire deformation for each blur sample.
  float2 outward=uv/max(d,.001);
  float edge=(1.2+.5*abs(dot(blur,outward)))/r;
  float coverage=1.0-smoothstep(1.0-edge,1.0+edge,d);
  // Broad, quiet lighting keeps the object a simple blue circle at every angle.
  float2 lighting=float2(.08*cos(roll)-.25*sin(roll),.25*cos(roll)+.08*sin(roll));
  float shade=clamp(.5+dot(uv,lighting),0.0,1.0);
  float3 color=mix(float3(.36,.73,.84),float3(.25,.58,.74),shade);
  color+=held*.025+pulse*.035;
  float halo=exp(-max(0.0,d-1.0)*14.0)*.035;
  float alpha=coverage+halo*(1.0-coverage);
  return half4(color*coverage+float3(.23,.54,.7)*halo*(1.0-coverage),alpha);
}`;
