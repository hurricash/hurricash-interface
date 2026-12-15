#version 300 es
precision highp float;

in vec3 viewPosition;
in vec3 viewNormal;
in vec4 uv;
in float feather;
uniform float time;
uniform float unfold;
out vec4 color;

const vec3 lime = vec3(0.765, 0.965, 0.42);
const vec3 silver = vec3(0.93, 1.0, 0.89);

float band(float x, float width) {
  return exp(-abs(x) / width);
}

// Filter the grooves once their period falls below one pixel.
float lines(float x, float width) {
  float pixels = max(0.001, fwidth(x));
  float d = abs(fract(x + 0.5) - 0.5);
  return (1.0 - smoothstep(width, width + pixels, d)) * (1.0 - smoothstep(0.28, 0.86, pixels));
}

void main() {
  float u = uv.x, v = uv.y, id = uv.z;
  if (id > 3.5) {
    float t = fract(0.18*time + uv.w - 0.8*u);
    float flash = band(t - 0.56, 0.038);
    float opacity = smoothstep(0.0, 0.35, u) * (1.0 - smoothstep(0.77, 0.99, u));
    float strength = 0.05 + 0.2*uv.w + 0.54*flash;
    float alpha = strength * opacity * feather * smoothstep(0.15, 0.95, unfold);
    color = vec4(mix(lime, silver, uv.w), alpha * (1.0-smoothstep(0.0, 0.5, abs(v-0.5))));
    return;
  }
  vec3 V = normalize(vec3(0.0, 0.0, 450.0) - viewPosition);
  vec3 N = normalize(viewNormal);
  if (dot(N, V) < 0.0) N = -N;
  vec3 R = reflect(-V, N);
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  float shade = clamp(0.58 - viewPosition.y * 0.008 + viewPosition.z * 0.003, 0.06, 1.0);
  float key = R.y + 0.32*R.x + 0.09*sin(0.65*time);
  float bounce = R.x - 0.36*R.z;
  float soft = band(key + 0.54, 0.29);
  float strip = band(key + 0.63, 0.064) + 0.68*band(bounce - 0.84, 0.06);
  vec3 light = silver * (0.62*soft + strip) + lime * (0.32*band(bounce + 0.94, 0.13) + rim*0.6);
  vec3 c;
  if (id < 0.5) {
    float edge = min(v, 1.0-v);
    float lacquer = smoothstep(0.06, 0.7, 1.0-v);
    float glint = band(fract(0.097*time - 0.65*u + uv.w/3.0) - 0.5, 0.082);
    c = lime * (0.055 + 0.57*lacquer*lacquer + 0.09*sin(v*6.28 + u*3.0)) * (0.64 + 0.46*shade);
    c += light * (0.23 + 0.38*v);
    c *= 1.0 - 0.22 * lines(47.0*v, 0.038);
    c += lime*0.11*lines(12.0*v - 0.22, 0.04);
    c += mix(silver, lime, v) * (0.68 + 0.68*glint) * band(edge, 0.022);
  } else if (id < 2.5) {
    float inside = id > 1.5 ? 0.34 : 1.0;
    float filament = lines(66.0*u, 0.05);
    float bevel = lines(9.0*u, 0.018);
    float sweep = band(fract(v*1.1 - time*0.18 + 0.22*u + uv.w/3.0) - 0.5, 0.038);
    c = vec3(0.038, 0.073, 0.055) + light * 0.46 + lime*(0.02 + 0.17*filament);
    c += lime * (bevel*0.21 + sweep*(0.07 + 0.9*filament));
    c *= inside * (0.6 + 0.4*shade);
    c += lime*(0.75*band(v, 0.014) + 0.27*band(v-0.037, 0.006));
    c += lime*0.4*band(u, 0.01)*(1.0-v);
  } else {
    float diffuse = max(0.0, dot(N, normalize(vec3(-0.4, -0.7, 0.6))));
    c = vec3(0.025, 0.05, 0.031) + lime * (0.43*diffuse*diffuse + 0.88*rim)
       + 0.63*light + silver*pow(diffuse, 64.0);
  }
  if (id > 0.5 && id < 2.5) {
    float coverage = (1.0 - smoothstep(0.58, 1.0, v)) * smoothstep(0.0, 0.32, unfold);
    c = mix(vec3(0.031, 0.043, 0.039), c, coverage);
  } else {
    c = mix(lime, c, smoothstep(0.0, 0.74, unfold));
  }
  color = vec4(c, 1.0);
}
