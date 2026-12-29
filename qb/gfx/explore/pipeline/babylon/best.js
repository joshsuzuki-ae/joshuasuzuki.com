// Best mode: the same scene through Babylon's own stock effects.
import { CascadedShadowGenerator, ShadowGenerator, SSAO2RenderingPipeline, TAARenderingPipeline, DefaultRenderingPipeline, MotionBlurPostProcess, ImageProcessingConfiguration, BoundingInfo, Vector3, ShaderStore } from "./vendor/babylon.js";
import { CENTER_X, MID_Y } from "../../../render/shared.js";
import { until } from "./engine.js";

export const BEST = {
  taa: true, taaFactor: 0.1,
  ao: true, aoRadius: 1.2, aoStrength: 1.1, aoRes: 0.75,
  cascades: 2, soft: true, softSize: 0.03, shadowFar: 90, softBaked: true,
  blur: 0.4,
  tone: "aces", exposure: 1.45, contrast: 1.12, bloom: 0.18, sharp: 0.35, vignette: 0.8,
};

// Contact-hardening stadium shade: the penumbra widens with the distance to
// the blocker, and per-frame noise lets the temporal filter smooth it.
const SOFT_BAKED = `
float gxBaked(vec3 w, vec3 n) {
  vec3 c = (uBakedM * vec4(w + n * 0.12, 1.0)).xyz;
  if (c.x <= 0.0 || c.x >= 1.0 || c.y <= 0.0 || c.y >= 1.0 || c.z >= 1.0) return 1.0;
  float ph = 6.2831853 * gxNoise();
  float gap = 3.0 - texture(uBaked, vec3(c.xy, c.z - 4.0 / 600.0)) - texture(uBaked, vec3(c.xy, c.z - 10.0 / 600.0)) - texture(uBaked, vec3(c.xy, c.z - 25.0 / 600.0));
  float r = (0.16 + gap * 0.22) / 300.0, s = 0.0;
  for (int i = 0; i < 8; i++) {
    float a = ph + float(i) * 2.39996;
    s += texture(uBaked, vec3(c.xy + vec2(cos(a), sin(a)) * r * sqrt((float(i) + 0.5) / 8.0), c.z));
  }
  return s / 8.0;
}`;

// Stock object motion blur and stock TAA each ask for their own encoding of
// the motion vectors, and a material writes only one of the two. This points
// the blur at the linear vectors TAA reads.
async function shareMotion(blur, scene) {
  const w = blur._effectWrapper;
  await Promise.all(w._importPromises);
  const store = ShaderStore.GetShadersStore(w.options.shaderLanguage);
  store.gxBlurPixelShader = store.motionBlurPixelShader
    .replace(/velocityColor\.rg=[\s\S]*?\*signs\*velocityColor\.a;/, "vec2 velocity=-velocityColor.rg*velocityColor.a;")
    .replace(/velocityColor=[\s\S]*?\*signs\*velocityColor\.a;/, "var velocity: vec2f=-velocityColor.rg*velocityColor.a;");
  w._shaderPath.fragment = "gxBlur";
  blur._prePassEffectConfiguration.texturesRequired[0] = 11;
  blur.onApply = (e) => {
    const pre = scene.prePassRenderer;
    w.textureWidth = blur.width; w.textureHeight = blur.height;
    e.setTexture("velocitySampler", pre.getRenderTarget().textures[pre.getIndex(11)]);
  };
  w._updateEffect();
  scene.prePassRenderer.markAsDirty();
}

export function bestSetup(extra) {
  const fx = { ...BEST, ...extra };
  const HALF = 2;
  return {
    fx, msaa: false, uniformBones: !!fx.taa || fx.blur > 0,
    surface: { dither: !!fx.taa, baked: fx.softBaked ? SOFT_BAKED : "" },

    shadows(sun, cam) {
      if (fx.cascades < 2) {
        sun.autoUpdateExtends = false; sun.shadowFrustumSize = 60; sun.shadowMinZ = 40; sun.shadowMaxZ = 200;
        const g = new ShadowGenerator(2048, sun, true, null, true, true);
        g.usePercentageCloserFiltering = true; g.bias = 0.0004; g.normalBias = 0.025;
        return g;
      }
      const g = new CascadedShadowGenerator(2048, sun, true, cam, true);
      g.numCascades = fx.cascades;
      g.shadowMaxZ = fx.shadowFar;
      g.lambda = 0.9;
      g.cascadeBlendPercentage = 0.1;
      g.stabilizeCascades = true;
      // Skinned casters sit in world space, so their own bounds say nothing.
      g.freezeShadowCastersBoundingInfo = true;
      g.shadowCastersBoundingInfo = new BoundingInfo(new Vector3(CENTER_X - 60, MID_Y - 90, -1), new Vector3(CENTER_X + 60, MID_Y + 90, 40));
      g.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
      if (fx.soft) { g.useContactHardeningShadow = true; g.contactHardeningLightSizeUVRatio = fx.softSize; g.penumbraDarkness = 0.8; }
      else g.usePercentageCloserFiltering = true;
      g.bias = fx.bias ?? 0.002; g.normalBias = fx.normalBias ?? 0.02;
      return g;
    },

    pipeline({ env, scene, cam, drawScene }) {
      let H = 1, ao, blur, taa, post, stale = true;
      const settings = { exposure: fx.exposure };
      const build = () => {
        const ip = scene.imageProcessingConfiguration;
        ip.toneMappingEnabled = true;
        ip.toneMappingType = fx.tone === "neutral" ? ImageProcessingConfiguration.TONEMAPPING_KHR_PBR_NEUTRAL : ImageProcessingConfiguration.TONEMAPPING_ACES;
        ip.exposure = fx.exposure; ip.contrast = fx.contrast;
        ip.vignetteEnabled = fx.vignette > 0; ip.vignetteWeight = fx.vignette;
        ip.applyByPostProcess = true;
        if (fx.ao) {
          ao = new SSAO2RenderingPipeline("ao", scene, { ssaoRatio: fx.aoRes, blurRatio: fx.aoRes }, [cam], false, HALF);
          Object.assign(ao, { totalStrength: fx.aoStrength, radius: fx.aoRadius, maxZ: 140, minZAspect: 0.5, samples: 16, expensiveBlur: true, bilateralSamples: 12, epsilon: 0.04 });
        }
        if (fx.blur) {
          // Stock blur multiplies motion by wall-clock frame time; hold it at one 60 Hz step.
          scene.getAnimationRatio = () => 1;
          blur = new MotionBlurPostProcess("blur", scene, 1, cam, 2, env.engine, false, HALF);
          blur.motionStrength = fx.blur; blur.motionBlurSamples = 12;
        }
        post = new DefaultRenderingPipeline("post", true, scene, [cam], false);
        post.bloomEnabled = fx.bloom > 0; post.bloomThreshold = 1.1; post.bloomWeight = fx.bloom; post.bloomKernel = 64; post.bloomScale = 0.5;
        post.sharpenEnabled = fx.sharp > 0;
        post.imageProcessingEnabled = true;
        post.fxaaEnabled = !fx.taa;
        post.prepare();
        if (post.sharpen) post.sharpen.edgeAmount = fx.sharp;
        if (fx.taa) {
          // Stock TAA clamps history to 0..1, so it runs on the mapped picture.
          taa = new TAARenderingPipeline("taa", scene, [cam], HALF);
          taa.reprojectHistory = true; taa.clampHistory = true; taa.disableOnCameraMove = false;
          taa.samples = 16; taa.factor = fx.taaFactor;
        }
      };
            return {
        settings, get height() { return H; },
        resize(w, h) { H = h; if (!post) build(); },
        cut() { stale = true; },
        async prepare() {
          if (taa && blur) await shareMotion(blur, scene);
          await until(() => cam._postProcesses.every((p) => !p || p.isReady()) && (!ao || ao.isReady()), "post processes");
          return null;
        },
        render(camera) {
          if (stale) { cam.resetViewHistory(); if (blur) blur.motionStrength = 0; }
          const r = drawScene(null, camera);
          if (stale) { stale = false; if (blur) blur.motionStrength = fx.blur; }
          return r;
        },
        dispose() { for (const p of [ao, blur, post, taa]) if (p) p.dispose(); },
      };
    },
  };
}
