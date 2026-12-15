#version 300 es
precision highp float;

layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec4 surface;
uniform vec2 scale;
uniform float lineWidth;
uniform vec3 camera;
uniform float time;
uniform float unfold;
out float feather;
out vec3 viewNormal;
out vec3 viewPosition;
out vec4 uv;

mat2 rotation(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, s, -s, c);
}

void main() {
  vec3 p = position;
  vec3 n = normal;
  float fall = clamp((25.0 - p.z) / 94.0, 0.0, 1.0);
  float yaw = camera.x + unfold * fall * (0.24 * sin(0.8*time - fall*4.0));
  if (surface.z > 3.5) yaw += time * (0.17 + 0.07*surface.w);
  mat2 turn = rotation(yaw);
  mat2 pitch = rotation(camera.y);
  mat2 roll = rotation(camera.z);
  p.xy = turn * p.xy;
  n.xy = turn * n.xy;
  p.x += unfold * (fall * fall * (3.0 + 5.0*sin(0.54*time)) + 9.0*sin(5.6*fall)*fall);
  p.y += unfold * fall * 5.0*cos(0.43*time + fall*5.0);
  p.z *= 0.01 + 0.99*unfold;
  p.yz = pitch * p.yz;
  n.yz = pitch * n.yz;
  p.xy = roll * p.xy;
  n.xy = roll * n.xy;
  p.y += 1.5*sin(0.65*time);
  if (surface.z > 3.5) {
    vec2 tangent = n.xy + n.z * p.xy / (450.0 - p.z);
    vec2 side = vec2(-tangent.y, tangent.x) / max(0.0001, length(tangent));
    p.xy += side * (surface.y - 0.5) * lineWidth;
  }
  viewPosition = p;
  viewNormal = n;
  uv = surface;
  gl_Position = vec4(p.xy * scale, -p.z / 155.0, 1.0 - p.z / 450.0);
  vec2 edge = abs(gl_Position.xy) / gl_Position.w;
  feather = 1.0 - smoothstep(0.77, 0.995, max(edge.x, edge.y));
}
