
      uniform float uT;
      uniform float uSky;
      uniform sampler2D uSkyMap;
      uniform mat3 uDirToSky;
      uniform vec3 uHot, uWarm, uCool;
      uniform float uBright;
      varying vec3 vLocal;
      varying vec3 vCam;
      const float RIN = 2.60;
      const float ROUT = 12.00;
      const float RB = 16.00;
      const float PI = 3.14159265;

      float hash13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
      float vnoise(vec3 p) {
        vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(hash13(i), hash13(i + vec3(1,0,0)), f.x), mix(hash13(i + vec3(0,1,0)), hash13(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(hash13(i + vec3(0,0,1)), hash13(i + vec3(1,0,1)), f.x), mix(hash13(i + vec3(0,1,1)), hash13(i + vec3(1,1,1)), f.x), f.y), f.z);
      }
      // Streaky gas: fine in radius, stretched along the orbit.
      float streaks(float r, float phi) {
        vec3 q = vec3(cos(phi) * 1.6, sin(phi) * 1.6, r * 2.2);
        float n = vnoise(q * vec3(1.0, 1.0, 3.0)) * 0.5 + vnoise(q * vec3(2.1, 2.1, 9.0)) * 0.3 + vnoise(q * vec3(4.3, 4.3, 23.0)) * 0.2;
        n = n * 0.88 + vnoise(q * vec3(8.7, 8.7, 61.0)) * 0.12 + vnoise(q * vec3(17.0, 17.0, 140.0)) * 0.06 - 0.03;
        // Larger clumps of brighter and darker gas.
        float clump = vnoise(q * vec3(0.9, 0.9, 0.7) + 11.0);
        return n * (0.55 + 0.9 * clump);
      }
      // Keplerian shear, cross-faded between two phases so the streaks never wind up forever.
      float diskTexture(float r, float phi) {
        float omega = 2.2 * pow(r, -1.5);
        float T = 30.0;
        float t1 = mod(uT, T), t2 = mod(uT + T * 0.5, T);
        // Each phase restarts from zero shear when its timer wraps, so it must be
        // fully faded out at that moment: weight 0 at t = 0 and T, 1 at T/2.
        float w = abs(t1 / T * 2.0 - 1.0);   // = weight of the second phase
        return mix(streaks(r, phi - omega * t1), streaks(r + 7.0, phi - omega * t2), w);
      }

      vec4 diskColour(vec3 q, vec3 dir) {
        float r = length(q.xz);
        float x = (r - RIN) / (ROUT - RIN);
        float phi = atan(q.z, q.x);
        float n = diskTexture(r, phi);
        // Novikov-Thorne-like temperature profile.
        float temp = pow(RIN / r, 0.75) * pow(max(1.0 - sqrt(RIN * 0.92 / r), 0.0), 0.25) * 2.2;
        // Mild Doppler beaming (Interstellar's Gargantua left it out; a hint keeps it physical).
        vec3 vel = normalize(vec3(-q.z, 0.0, q.x));
        float beta = sqrt(0.5 / max(r - 1.0, 0.6));
        float g = sqrt(1.0 - beta * beta) / (1.0 - beta * dot(vel, -dir));
        float beam = mix(1.0, pow(g, 3.0), 0.3);
        float grav = sqrt(max(1.0 - 1.0 / r, 0.0));
        float I = temp * beam * grav * (0.45 + 1.1 * n * n);
        float edge = smoothstep(0.0, 0.035, x) * smoothstep(1.0, 0.55, x);
        vec3 hot = uHot, warm = uWarm, cool = uCool;
        vec3 col = mix(cool, warm, smoothstep(0.08, 0.5, I));
        col = mix(col, hot, smoothstep(0.35, 1.0, I));
        float a = clamp(edge * (0.55 + 0.6 * n) * smoothstep(0.0, 0.25, I) * 1.4, 0.0, 1.0);
        return vec4(col * I * uBright * edge, a);
      }

      vec3 skyColour(vec3 d) {
        vec3 s = normalize(uDirToSky * d);
        float theta = acos(clamp(s.y, -1.0, 1.0));
        float phi = atan(s.z, -s.x);
        vec2 uv = vec2(fract(phi / (2.0 * PI)), 1.0 - theta / PI);
        return texture2D(uSkyMap, uv).rgb * vec3(0.565, 0.596, 0.659);
      }

      // Trace one ray; returns premultiplied colour and coverage (a < 0: missed the volume).
      vec4 trace(vec3 ro, vec3 rd) {
        // Enter the traced sphere (or start at the eye if you are inside it).
        float b = dot(ro, rd);
        float c = dot(ro, ro) - RB * RB;
        float disc = b * b - c;
        if (disc < 0.0) return vec4(0.0, 0.0, 0.0, -1.0);
        float tEnter = max(-b - sqrt(disc), 0.0);
        vec3 p = ro + rd * tEnter;
        vec3 v = rd;
        vec3 L = cross(p, v);
        float h2 = dot(L, L);
        float impact = sqrt(h2);

        vec3 col = vec3(0.0);
        float alpha = 0.0;
        bool captured = false;

        // Rays that pass far outside the disk barely bend: skip the march.
        if (impact < ROUT + 1.5) {
          for (int i = 0; i < 420; i++) {
            float r = length(p);
            if (r < 1.0) { captured = true; break; }
            float dt = clamp(0.04 * r * r / (r + 1.5), 0.012, 0.9);
            float r2 = r * r;
            vec3 a0 = -1.5 * h2 * p / (r2 * r2 * r);
            vec3 pn = p + v * dt + 0.5 * a0 * dt * dt;
            float rn = length(pn);
            float rn2 = rn * rn;
            vec3 a1 = -1.5 * h2 * pn / (rn2 * rn2 * rn);
            v += 0.5 * (a0 + a1) * dt;
            // Crossing the disk plane?
            if (p.y * pn.y <= 0.0 && p.y != pn.y) {
              vec3 q = mix(p, pn, p.y / (p.y - pn.y));
              float rq = length(q.xz);
              if (rq > RIN && rq < ROUT) {
                vec4 dc = diskColour(q, normalize(v));
                col += (1.0 - alpha) * dc.rgb;
                alpha += (1.0 - alpha) * dc.a;
                if (alpha > 0.985) break;
              }
            }
            p = pn;
            if (rn > RB && dot(p, v) > 0.0) break;
          }
        } else {
          // Weak-field deflection towards the hole: 2 r_s / b.
          vec3 toward = normalize(-(p - dot(p, v) * v));
          v = normalize(v + toward * (2.0 / impact));
        }

        if (captured) {
          alpha = 1.0;
        } else if (uSky > 0.5) {
          // Full-space mode: show the lensed sky, faded out where the traced
          // volume ends so it joins the real (unlensed) sky behind.
          float fade = 1.0 - smoothstep(0.55, 0.95, impact / RB);
          col += (1.0 - alpha) * skyColour(normalize(v)) * fade;
          alpha += (1.0 - alpha) * fade;
        }
        return vec4(col, alpha);
      }

      void main() {
        vec3 ro = vCam;
        
        // 4 rays per pixel on a rotated grid: a crisp photon ring and no
        // shimmer in the fine streaks.
        vec3 dx = dFdx(vLocal), dy = dFdy(vLocal);
        vec4 acc = vec4(0.0); float hits = 0.0;
        for (int s = 0; s < 4; s++) {
          vec2 o = s == 0 ? vec2(0.125, 0.375) : s == 1 ? vec2(-0.375, 0.125) : s == 2 ? vec2(0.375, -0.125) : vec2(-0.125, -0.375);
          vec4 t = trace(ro, normalize(vLocal + dx * o.x + dy * o.y - ro));
          if (t.a >= 0.0) { acc += t; hits += 1.0; }
        }
        if (hits == 0.0) discard;
        gl_FragColor = acc * 0.25;
      }