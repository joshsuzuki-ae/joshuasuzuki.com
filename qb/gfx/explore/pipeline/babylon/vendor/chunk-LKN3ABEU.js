import{a as o}from"./chunk-KW7SQOYV.js";import{a as i,b as f}from"./chunk-ATXQLUDH.js";import{a as e}from"./chunk-L5WUWJUF.js";var a="depthPixelShader",l=`#ifdef ALPHATEST
varying vec2 vUV;uniform sampler2D diffuseSampler;uniform float alphaCutOff;uniform float alphaTestFactor;
#endif
#include<clipPlaneFragmentDeclaration>
varying float vDepthMetric;
#ifdef PACKED
#include<packingFunctions>
#endif
#ifdef STORE_CAMERASPACE_Z
varying vec4 vViewPos;
#endif
#define CUSTOM_FRAGMENT_DEFINITIONS
void main(void)
{
#include<clipPlaneFragment>
#ifdef ALPHATEST
#ifdef ALPHAFROMRED
if (texture2D(diffuseSampler,vUV).r*alphaTestFactor<alphaCutOff)
discard;
#else
if (texture2D(diffuseSampler,vUV).a*alphaTestFactor<alphaCutOff)
discard;
#endif
#endif
#ifdef STORE_CAMERASPACE_Z
#ifdef PACKED
gl_FragColor=pack(vViewPos.z);
#else
gl_FragColor=vec4(vViewPos.z,0.0,0.0,1.0);
#endif
#else
#ifdef NONLINEARDEPTH
#ifdef PACKED
gl_FragColor=pack(gl_FragCoord.z);
#else
gl_FragColor=vec4(gl_FragCoord.z,0.0,0.0,0.0);
#endif
#else
#ifdef PACKED
gl_FragColor=pack(vDepthMetric);
#else
gl_FragColor=vec4(vDepthMetric,0.0,0.0,1.0);
#endif
#endif
#endif
}`;e.ShadersStore[a]||(e.ShadersStore[a]=l);var d=[i,o,f];for(let r of d)e.IncludesShadersStore[r.name]||(e.IncludesShadersStore[r.name]=r.shader);var p={name:a,shader:l};export{p as depthPixelShader};
