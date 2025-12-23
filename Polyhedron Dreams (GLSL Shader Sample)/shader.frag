#version 120

// Define the maximum number of pyramids (must match C++ constant)
#define MAX_CIRCLES 25
#define PI 3.14159265359
#define MAX_STEPS 45
#define MIN_DIST 0.0015
#define MAX_DIST 20.0

// Basic uniforms
uniform float u_time;       // Time in seconds
uniform vec2 u_resolution;  // Resolution of the viewport
uniform vec2 u_mouse;       // Mouse position (0-1)

// Shader control uniforms
uniform float u_param1;     // Edge glow intensity (0-1)
uniform float u_param2;     // Lifetime duration multiplier (0.5-5.0x)
uniform float u_param3;     // Shape complexity (0=simple/fast, 1=complex/detailed)
uniform float u_timeSpeed;  // Already applied to u_time
uniform vec3 u_colorInput;  // Base color tint
uniform int u_mode;         // Color mode selector
uniform float u_scale;      // From Scale slider (unused - legacy)
uniform float u_scatter;    // From Scatter slider
uniform float u_scaleBoost; // From Scale Boost slider (UI control)

// Uniforms for multiple crystals
uniform int u_active_circles;           // Number of crystals currently active
uniform vec2 u_circle_centers[MAX_CIRCLES]; // Center positions (0-1)
uniform float u_circle_notes[MAX_CIRCLES];  // Note values (0-1, for size/variety)
uniform float u_circle_ages[MAX_CIRCLES];   // Normalized age (0-1, for lifecycle)
uniform float u_circle_ids[MAX_CIRCLES];    // Unique IDs for stable shape generation

// Rotation matrix
mat2 rot2D(float a) {
    float s = sin(a);
    float c = cos(a);
    return mat2(c, -s, s, c);
}

// Smooth noise function for organic shapes
float noise3D(vec3 p) {
    return sin(p.x * 2.1) * sin(p.y * 2.3) * sin(p.z * 2.0);
}

// Smooth minimum for shape blending
float smin(float a, float b, float k) {
    float h = clamp(0.5 + 0.5*(b-a)/k, 0.0, 1.0);
    return mix(b, a, h) - k*h*(1.0-h);
}

// Box SDF
float sdBox(vec3 p, vec3 b) {
    vec3 q = abs(p) - b;
    return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
}

// Sphere SDF
float sdSphere(vec3 p, float r) {
    return length(p) - r;
}

// Plane SDF
float sdPlane(vec3 p, vec3 n, float h) {
    return dot(p, n) + h;
}

// Octahedron SDF (8 flat triangular faces)
float sdOctahedron(vec3 p, float s) {
    p = abs(p);
    return (p.x + p.y + p.z - s) * 0.57735027;
}

// Tetrahedron SDF (4 flat triangular faces)
float sdTetrahedron(vec3 p, float s) {
    float a = (p.x + p.y - p.z);
    float b = (p.x - p.y + p.z);
    float c = (-p.x + p.y + p.z);
    float d = (p.x + p.y + p.z);
    return (max(max(max(a, b), c), -d) - s) * 0.57735027;
}

// Hexagonal prism approximation
float sdHexPrism(vec3 p, float r, float h) {
    const vec3 k = vec3(-0.866025, 0.5, 0.577350);
    p = abs(p);
    p.xy -= 2.0 * min(dot(k.xy, p.xy), 0.0) * k.xy;
    vec2 d = vec2(
        length(p.xy - vec2(clamp(p.x, -k.z * r, k.z * r), r)) * sign(p.y - r),
        p.z - h
    );
    return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));
}

// Polyhedron with variable shape diversity and surface count
float sdOrigamiShape(vec3 p, float size, float complexity, float uniqueOffset, float time) {
    // Seed calculations for variety
    float seed1 = sin(uniqueOffset * 12.9) * 0.5 + 0.5;
    float seed2 = sin(uniqueOffset * 17.3) * 0.5 + 0.5;
    float seed3 = sin(uniqueOffset * 23.7) * 0.5 + 0.5;
    float seed4 = sin(uniqueOffset * 31.1) * 0.5 + 0.5;
    float seed5 = sin(uniqueOffset * 47.5) * 0.5 + 0.5;

    // Single rotation for variety
    float angle = seed1 * 6.28318;
    p.xz *= rot2D(angle);

    // Choose base shape based on complexity and seed
    float baseSize = size * (0.9 + seed2 * 0.2);
    float d;

    // Low complexity (0-0.33): Only octahedrons (fastest)
    if(complexity < 0.33) {
        d = sdOctahedron(p, baseSize); // 8 faces - simplest, fastest
    }
    // Medium complexity (0.33-0.66): Add boxes for more variety
    else if(complexity < 0.66) {
        if(seed5 < 0.33) {
            d = sdOctahedron(p, baseSize); // 8 faces
        } else if(seed5 < 0.66) {
            d = sdTetrahedron(p, baseSize * 1.2); // 4 faces
        } else {
            d = sdBox(p, vec3(baseSize * 0.8)); // 6 faces (cube)
        }
    }
    // High complexity (0.66+): All shape types including hex prisms
    else {
        if(seed5 < 0.25) {
            d = sdOctahedron(p, baseSize); // 8 faces
        } else if(seed5 < 0.5) {
            d = sdTetrahedron(p, baseSize * 1.2); // 4 faces
        } else if(seed5 < 0.75) {
            d = sdBox(p, vec3(baseSize * 0.8)); // 6 faces (cube)
        } else {
            d = sdHexPrism(p, baseSize * 0.6, baseSize * 0.5); // 8 faces (hex prism)
        }
    }

    // Add plane cuts based on complexity parameter
    // complexity 0-0.33: 0 cuts (pure shapes for max performance)
    // complexity 0.33-0.66: 1-2 cuts, 0.66+: 2-3 cuts

    // First cut (only when complexity > 0.33)
    if(complexity > 0.33) {
        float angle2 = seed3 * 6.28318;
        vec3 planeNormal1 = vec3(sin(angle2), 0.7, cos(angle2));
        float planeCut1 = sdPlane(p, planeNormal1, -size * (0.4 + seed2 * 0.2));
        d = max(d, planeCut1);
    }

    // Second cut (complexity > 0.5)
    if(complexity > 0.5) {
        float angle3 = seed4 * 6.28318;
        vec3 planeNormal2 = vec3(cos(angle3), sin(angle3) * 0.6, 0.8);
        float planeCut2 = sdPlane(p, planeNormal2, -size * (0.35 + seed3 * 0.25));
        d = max(d, planeCut2);
    }

    // Third cut (complexity > 0.66)
    if(complexity > 0.66) {
        float angle4 = seed2 * 6.28318 + 3.14;
        vec3 planeNormal3 = vec3(0.6, cos(angle4), sin(angle4) * 0.8);
        float planeCut3 = sdPlane(p, planeNormal3, -size * (0.3 + seed4 * 0.3));
        d = max(d, planeCut3);
    }

    return d;
}

// Scene SDF - returns distance and material info
vec2 map(vec3 p) {
    float minDist = MAX_DIST;
    float materialId = -1.0;

    // Check each active pyramid
    for(int i = 0; i < u_active_circles; i++) {
        if(i >= MAX_CIRCLES) break;

        vec2 center = u_circle_centers[i];
        float noteValue = u_circle_notes[i];
        float age = u_circle_ages[i];

        // Convert 2D position to 3D - reduced scatter to ~90% to prevent edge clipping
        vec3 pyramidPos = vec3(
            (center.x - 0.5) * 3.6,
            (center.y - 0.5) * 3.6,
            0.0
        );

        // Size based on lifecycle - shrink in last 20% regardless of total time
        // Fade always starts at 80% of total lifetime
        float lifeFade = 1.0 - smoothstep(0.8, 1.0, age);

        // Size controlled by Scale Boost slider
        // Remap 0-5 range to 0.05-3.0 (0=nearly invisible, 5=moderate size)
        float scaleFactor = 0.05 + u_scaleBoost * 0.59;
        float size = (0.3 + noteValue * 0.5) * scaleFactor * lifeFade;

        // Spatial culling: skip if too far away (cheap sphere check)
        float roughDist = length(p - pyramidPos);
        float maxPossibleSize = size * 2.5; // Conservative estimate
        if(roughDist > maxPossibleSize + minDist) {
            continue; // Skip expensive SDF calculation
        }

        // Stable unique parameters per pyramid - use unique ID instead of array index
        float uniqueId = u_circle_ids[i];
        float uniqueOffset = noteValue * 23.7 + uniqueId * 19.3; // Stable across array changes

        // Calculate distance to pyramid
        vec3 localP = p - pyramidPos;

        // Smooth, stable rotation animation
        float rotSpeed = 0.15 + noteValue * 0.25;
        float stableTime = u_time + uniqueOffset; // Add offset to time for variation
        localP.xy *= rot2D(stableTime * rotSpeed);
        localP.xz *= rot2D(stableTime * rotSpeed * 0.7);

        float d = sdOrigamiShape(localP, size, u_param3, uniqueOffset, u_time);
        
        if(d < minDist) {
            minDist = d;
            materialId = float(i);
        }
    }
    
    return vec2(minDist, materialId);
}

// Calculate normal (tetrahedron method - only 4 samples instead of 6)
vec3 calcNormal(vec3 p) {
    const float h = 0.001;
    const vec2 k = vec2(1, -1);
    return normalize(
        k.xyy * map(p + k.xyy * h).x +
        k.yyx * map(p + k.yyx * h).x +
        k.yxy * map(p + k.yxy * h).x +
        k.xxx * map(p + k.xxx * h).x
    );
}

// Ray marching optimized for performance
vec2 rayMarch(vec3 ro, vec3 rd) {
    float t = 0.0;
    float materialId = -1.0;

    for(int i = 0; i < MAX_STEPS; i++) {
        vec3 p = ro + rd * t;
        vec2 res = map(p);

        if(res.x < MIN_DIST) {
            materialId = res.y;
            break;
        }

        if(t > MAX_DIST) break;

        // Slightly more aggressive stepping for better performance
        t += res.x * 0.85;
    }

    return vec2(t, materialId);
}

// Get pyramid color based on mode and parameters
vec3 getPyramidColor(float pyramidId, vec3 normal, vec3 viewDir) {
    int id = int(pyramidId);
    if(id < 0 || id >= MAX_CIRCLES) return vec3(0.0);
    
    float noteValue = u_circle_notes[id];
    
    // Mode-based color system - VERY dramatic differences
    vec3 glassColor = vec3(0.98, 0.98, 0.99); // Base clear glass

    if(u_mode == 0) {
        // Mode 0: Random color per instance (default)
        float uniqueId = u_circle_ids[id];
        float uniqueOffset = noteValue * 23.7 + uniqueId * 19.3;

        float hue = fract(sin(uniqueOffset * 43.758) * 127.1) * 6.28318;
        vec3 randomColor = vec3(
            0.5 + sin(hue) * 0.5,
            0.5 + sin(hue + 2.094) * 0.5, // 120 degrees
            0.5 + sin(hue + 4.188) * 0.5  // 240 degrees
        );
        glassColor = clamp(randomColor, 0.0, 1.0);
    } else if(u_mode == 1) {
        // Mode 1: INTENSE single color - almost opaque tint
        glassColor = mix(vec3(0.3), u_colorInput, 0.95);
    } else if(u_mode == 2) {
        // Mode 2: DRAMATIC dual color contrast
        vec3 baseColor = u_colorInput;
        vec3 complementary = vec3(1.0 - baseColor.r, 1.0 - baseColor.g, 1.0 - baseColor.b);
        vec3 color1 = mix(vec3(0.2), baseColor, 0.9);
        vec3 color2 = mix(vec3(0.2), complementary, 0.9);
        glassColor = mix(color1, color2, noteValue);
    } else if(u_mode == 3) {
        // Mode 3: Ultra-clear glass
        glassColor = vec3(0.99, 0.98, 0.99);
    } else if(u_mode == 4) {
        // Mode 4: EXTREME thermal - ice blue to fire red
        vec3 coolColor = vec3(0.2, 0.4, 1.0);   // Intense blue
        vec3 warmColor = vec3(1.0, 0.2, 0.0);   // Intense red
        glassColor = mix(coolColor, warmColor, noteValue);
    } else if(u_mode == 5) {
        // Mode 5: WILD mode - psychedelic glass with extreme effects
        float wildTime = u_time * 3.0; // Faster animation
        float hue1 = noteValue * 12.56636 + wildTime; // Double rainbow speed
        float hue2 = noteValue * 8.28318 - wildTime * 0.7;
        vec3 wildColor = vec3(
            0.5 + sin(hue1) * 0.5 + sin(hue2 * 2.0) * 0.3,
            0.5 + sin(hue1 + 2.094) * 0.5 + cos(hue2 * 1.5) * 0.3,
            0.5 + sin(hue1 + 4.188) * 0.5 + sin(hue2 * 3.0) * 0.3
        );
        // Pulsing intensity based on time
        float pulse = 0.7 + sin(wildTime * 2.0) * 0.3;
        glassColor = clamp(wildColor * pulse, 0.0, 1.0);
    }
    
    return glassColor;
}

void main() {
    vec2 uv = gl_TexCoord[0].st;
    vec2 fragCoord = uv * u_resolution;
    
    // Normalized coordinates (-1 to 1)
    vec2 p = (fragCoord - 0.5 * u_resolution) / u_resolution.y;
    
    // Camera setup
    vec3 ro = vec3(0.0, 0.0, -5.0); // Camera position
    vec3 rd = normalize(vec3(p.x, p.y, 1.5)); // Ray direction
    
    // Initial color (background)
    vec3 color = vec3(0.0);
    float alpha = 0.0;
    
    // Ray march
    vec2 res = rayMarch(ro, rd);
    
    if(res.y >= 0.0 && res.x < MAX_DIST) {
        // Hit a pyramid
        vec3 pos = ro + rd * res.x;
        vec3 normal = calcNormal(pos);

        // Get pyramid properties
        int pyramidId = int(res.y);
        vec3 glassColor = getPyramidColor(res.y, normal, -rd);

        // Get note value for this pyramid
        float noteValue = 0.5; // Default fallback
        if(pyramidId >= 0 && pyramidId < MAX_CIRCLES) {
            noteValue = u_circle_notes[pyramidId];
        }
        
        // Fresnel effect for glass - extreme for mode 5
        float fresnelPower = (u_mode == 5) ? 0.5 : 2.0; // Mode 5: extreme fresnel
        float fresnel = pow(1.0 - dot(normal, -rd), fresnelPower);
        
        // Refraction - using fixed IOR for clear glass look
        float ior = 1.45; // Glass-like index of refraction
        vec3 refractDir = refract(rd, normal, 1.0/ior);
        
        // Simplified glass refraction (removed chromatic aberration)
        vec3 internalColor = vec3(0.0);
        if(length(refractDir) > 0.0) {
            // Simple internal pattern
            float pattern = 0.98 + sin(pos.x * 2.0) * 0.02;
            internalColor = vec3(pattern) * glassColor;
        }
        
        // Reflection
        vec3 reflectDir = reflect(rd, normal);
        vec3 reflectionColor = glassColor * 0.5;

        // Edge glow intensity controlled by param1 (0.3x to 30.3x)
        float edgeGlow = 0.3 + u_param1 * 30.0;

        // Enhanced glass coloring - mode-specific effects
        if(u_mode == 0) {
            // Mode 0: Random colors per instance (default)
            color = mix(internalColor * 0.25, reflectionColor * 0.4, fresnel);

            // Use the random color assigned to this pyramid
            color *= glassColor * 1.0;

            // Single specular
            vec3 lightDir = normalize(vec3(0.5, 0.5, -1.0));
            float spec = pow(max(dot(reflectDir, lightDir), 0.0), 32.0);
            color += glassColor * spec * 0.6;

            // Rim light
            float rimLight = pow(1.0 - abs(dot(normal, -rd)), 2.0);
            color += glassColor * rimLight * 0.35 * edgeGlow;
        } else if(u_mode == 1) {
            // Mode 1: Simplified color tint
            color = mix(internalColor * 0.2, reflectionColor * 0.35, fresnel);

            // Specular highlights
            vec3 lightDir = normalize(vec3(0.5, 0.5, -1.0));
            float spec = pow(max(dot(reflectDir, lightDir), 0.0), 128.0);
            color += vec3(1.0) * spec * 0.3;

            // Rim light
            float rimLight = pow(1.0 - abs(dot(normal, -rd)), 4.0);
            color += glassColor * rimLight * 0.12 * edgeGlow;
        } else if(u_mode == 2) {
            // Mode 2: Simplified dual color
            color = mix(internalColor * 0.3, reflectionColor * 0.4, fresnel);

            // Simplified color mixing
            vec3 baseColor = u_colorInput;
            vec3 complementary = vec3(1.0 - baseColor.r, 1.0 - baseColor.g, 1.0 - baseColor.b);
            vec3 mixedColor = mix(baseColor, complementary, noteValue);
            color *= mixedColor * 0.9;

            // Single specular
            vec3 lightDir = normalize(vec3(0.5, 0.5, -1.0));
            float spec = pow(max(dot(reflectDir, lightDir), 0.0), 64.0);
            color += vec3(1.0) * spec * 0.5;

            // Rim light
            float rimLight = pow(1.0 - abs(dot(normal, -rd)), 2.0);
            color += mixedColor * rimLight * 0.2 * edgeGlow;
        } else if(u_mode == 3) {
            // Mode 3: Clear glass with strong highlights
            color = mix(internalColor * 0.15, reflectionColor * 0.3, fresnel);

            // Strong specular highlights
            vec3 lightDir = normalize(vec3(0.5, 0.5, -1.0));
            float spec = pow(max(dot(reflectDir, lightDir), 0.0), 64.0); // Wider, brighter
            color += vec3(1.0) * spec * 0.6; // Bright highlight

            // Enhanced rim light for definition
            float rimLight = pow(1.0 - abs(dot(normal, -rd)), 3.0);
            color += glassColor * rimLight * 0.15 * edgeGlow;
        } else if(u_mode == 4) {
            // Mode 4: Simplified thermal
            color = mix(internalColor * 0.25, reflectionColor * 0.4, fresnel);

            // Simplified thermal gradient (3 colors instead of 5)
            float heat = noteValue;
            vec3 coldColor = vec3(0.1, 0.5, 1.0);
            vec3 warmColor = vec3(1.0, 0.7, 0.0);
            vec3 hotColor = vec3(1.0, 0.2, 0.0);

            vec3 thermalColor;
            if(heat < 0.5) {
                thermalColor = mix(coldColor, warmColor, heat * 2.0);
            } else {
                thermalColor = mix(warmColor, hotColor, (heat - 0.5) * 2.0);
            }

            color *= thermalColor * 0.9;

            // Specular
            vec3 lightDir = normalize(vec3(0.5, 0.5, -1.0));
            float spec = pow(max(dot(reflectDir, lightDir), 0.0), 32.0);
            color += thermalColor * spec * 0.5;

            // Rim light
            float rimLight = pow(1.0 - abs(dot(normal, -rd)), 2.0);
            color += thermalColor * rimLight * 0.3 * edgeGlow;
        } else if(u_mode == 5) {
            // Mode 5: Simplified WILD mode
            color = mix(internalColor * 0.5, reflectionColor * 0.7, fresnel);

            // Bright specular
            vec3 lightDir = normalize(vec3(0.5, 0.5, -1.0));
            float spec = pow(max(dot(reflectDir, lightDir), 0.0), 24.0);
            color += vec3(1.0) * spec * 0.8;

            // Animated rim color (simplified)
            float rimLight = pow(1.0 - abs(dot(normal, -rd)), 2.0);
            float hue = u_time * 2.0;
            vec3 rimColor = vec3(
                sin(hue) * 0.5 + 0.5,
                sin(hue + 2.094) * 0.5 + 0.5,
                sin(hue + 4.188) * 0.5 + 0.5
            );
            color += rimColor * rimLight * 0.5 * edgeGlow;
        } else {
            // Normal modes
            color = mix(internalColor * 0.2, reflectionColor * 0.35, fresnel);

            // Subtle specular highlights
            vec3 lightDir = normalize(vec3(0.5, 0.5, -1.0));
            float spec = pow(max(dot(reflectDir, lightDir), 0.0), 128.0);
            color += vec3(1.0) * spec * 0.25;

            // Very subtle rim light
            float rimLight = pow(1.0 - abs(dot(normal, -rd)), 4.0);
            color += glassColor * rimLight * 0.08 * edgeGlow;
        }
        
        // Age-based fading - consistent fade in last 20% of lifetime
        float age = u_circle_ages[pyramidId];
        float fade = 1.0 - pow(smoothstep(0.8, 1.0, age), 2.0);
        
        // Glass-like transparency - very low alpha for maximum transparency
        float baseAlpha;
        if(u_mode == 0) {
            baseAlpha = 0.04 + fresnel * 0.16; // 0.04-0.2 range (more transparent)
        } else if(u_mode == 5) {
            baseAlpha = 0.25 + fresnel * 0.30; // 0.25-0.55 range
        } else {
            baseAlpha = 0.06 + fresnel * 0.20; // 0.06-0.26 range (more transparent)
        }
        alpha = baseAlpha * fade;
    }
    
    gl_FragColor = vec4(color, alpha);
}