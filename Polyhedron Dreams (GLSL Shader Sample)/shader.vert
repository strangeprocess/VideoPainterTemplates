#version 120

void main() {
    // Pass through texture coordinates
    gl_TexCoord[0] = gl_MultiTexCoord0;
    
    // Transform vertex position
    gl_Position = ftransform();
}