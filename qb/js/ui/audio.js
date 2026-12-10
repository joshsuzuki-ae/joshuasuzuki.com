// All sound is synthesized: a crowd bed, ball pops, the whistle, and the QB's
// cadence through speech synthesis. No audio files.
export function createAudio() {
  let ctx = null;
  let master = null;
  let crowd = null;
  let enabled = true;
  let crowdLevel = 0.05;

  function ensure() {
    if (ctx || !enabled) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.8;
    master.connect(ctx.destination);
    startCrowd();
    return ctx;
  }

  function noiseBuffer(seconds, brown) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) {
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      } else d[i] = w;
    }
    return buf;
  }

  function startCrowd() {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(4, true);
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 700;
    const bp = ctx.createBiquadFilter();
    bp.type = "peaking";
    bp.frequency.value = 350;
    bp.gain.value = 6;
    crowd = ctx.createGain();
    crowd.gain.value = crowdLevel;
    src.connect(lp).connect(bp).connect(crowd).connect(master);
    src.start();
  }

  function setCrowd(level, ramp = 0.8) {
    crowdLevel = level;
    if (!ctx || !crowd) return;
    crowd.gain.cancelScheduledValues(ctx.currentTime);
    crowd.gain.setTargetAtTime(level, ctx.currentTime, ramp / 3);
  }

  function burst({ freq = 2000, q = 1.5, dur = 0.05, gain = 0.4, type = "bandpass" }) {
    if (!ensure()) return;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(dur + 0.02, false);
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    src.connect(f).connect(g).connect(master);
    src.start();
  }

  function tone(freq, dur, gain = 0.15, type = "sine") {
    if (!ensure()) return;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(gain, ctx.currentTime + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    o.connect(g).connect(master);
    o.start();
    o.stop(ctx.currentTime + dur + 0.02);
  }

  function say(text, { rate = 1.25, pitch = 0.8 } = {}) {
    if (!enabled || !("speechSynthesis" in window)) return;
    const u = new SpeechSynthesisUtterance(text);
    u.rate = rate;
    u.pitch = pitch;
    u.volume = 0.9;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  }

  return {
    unlock() {
      ensure();
      if (ctx && ctx.state === "suspended") ctx.resume();
    },
    get enabled() {
      return enabled;
    },
    setEnabled(on) {
      enabled = on;
      if (!on) {
        if (ctx) ctx.suspend();
        if ("speechSynthesis" in window) window.speechSynthesis.cancel();
      } else {
        ensure();
        if (ctx) ctx.resume();
      }
    },
    situation(down, bigMoment) {
      setCrowd(down === 3 || bigMoment ? 0.11 : 0.05);
    },
    hush() {
      setCrowd(0.025, 0.3);
    },
    roar(amount = 1) {
      setCrowd(0.12 + 0.1 * amount, 0.2);
      setTimeout(() => setCrowd(0.05, 2.5), 1400);
    },
    groan() {
      setCrowd(0.09, 0.2);
      setTimeout(() => setCrowd(0.04, 1.5), 700);
    },
    snap() {
      burst({ freq: 300, q: 0.8, dur: 0.08, gain: 0.35 });
    },
    pop() {
      burst({ freq: 1800, q: 2.5, dur: 0.04, gain: 0.5 });
    },
    catchThud() {
      burst({ freq: 450, q: 1.2, dur: 0.07, gain: 0.45 });
    },
    hit() {
      burst({ freq: 160, q: 0.7, dur: 0.16, gain: 0.7, type: "lowpass" });
    },
    whistle() {
      tone(2900, 0.32, 0.08, "triangle");
      tone(3150, 0.32, 0.05, "sine");
    },
    tick() {
      tone(900, 0.05, 0.05, "square");
    },
    say,
  };
}
