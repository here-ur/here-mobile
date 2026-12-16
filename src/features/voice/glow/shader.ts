export const glowShader = `
uniform float2 size;
uniform float level;
uniform float phase;

half4 main(float2 p) {
  // The reference has a 9-pixel pitch on a 3x iPhone display.
  float columns = max(1.0, floor(size.x / 3.0));
  float column = p.x * columns / size.x;
  float x = (floor(column) + .5) / columns;
  float stroke = 1.0 - smoothstep(.16, .32, abs(fract(column) - .5));

  float undulation = .50 + .19*sin(15.0*x + phase)
                         + .15*sin(27.0*x - phase*1.3)
                         + .10*sin(43.0*x + phase*.8);
  float height = level*(14.0 + min(size.y*.12, 95.0)*undulation);
  float fromBase = size.y - p.y;
  float tip = 1.0 - smoothstep(height*.65, height + 2.0, fromBase);
  float alpha = stroke * tip * smoothstep(0.0,.12,level) * (.84 + .16*undulation);
  float3 orange = mix(float3(1.0,.44,.075), float3(1.0,.65,.24), undulation);
  return half4(orange*alpha, alpha);
}`;
