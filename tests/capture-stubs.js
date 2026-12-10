/* Dobles de prueba para la captura (se inyectan con page.addInitScript).
   Simulan el reproductor de YouTube y getDisplayMedia con un lienzo animado + un tono, de modo que
   MediaRecorder, la carga del archivo y la exportación se prueban de verdad.
   NO prueban la captura real de pestaña, el audio de pestaña ni Region Capture: eso solo se puede ver en un Chrome/Edge de escritorio. */
module.exports = function installStubs(opts) {
  const S = (window.__stub = { opts, gdmCalls: [], players: [], cropEl: null, cropped: false, stream: null, vt: null });

  class Player {
    constructor(el, o) {
      this.o = o; this.state = -1; this.t = (o.playerVars && o.playerVars.start) || 0; this.dur = 120;
      const f = document.createElement("div"); f.className = "fake-yt"; f.style.cssText = "position:absolute;inset:0;background:#1d3a66;color:#fff;display:grid;place-items:center";
      f.textContent = "YT " + o.videoId; el.replaceWith(f); this.el = f; S.players.push(this);
      setTimeout(() => (opts.ytError ? o.events.onError({ data: opts.ytError }) : o.events.onReady({ target: this })), 30);
      this.iv = setInterval(() => { if (this.state === 1) { this.t += 0.1; if (this.t >= this.dur) this.state = 0; } }, 100);
    }
    playVideo() { clearTimeout(this.pt); this.pt = setTimeout(() => (this.state = 1), 400); } // el estado PLAYING llega con retraso, como en el real
    pauseVideo() { clearTimeout(this.pt); if (this.state === 1) this.state = 2; }
    seekTo(t) { this.t = t; }
    getCurrentTime() { return this.t; }
    getDuration() { return this.dur; }
    getPlayerState() { return this.state; }
    destroy() { clearInterval(this.iv); clearTimeout(this.pt); this.el.remove(); this.destroyed = true; }
  }
  if (!opts.noYT) window.YT = { Player, PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 } };

  if (opts.mp4only) { const was = MediaRecorder.isTypeSupported.bind(MediaRecorder); MediaRecorder.isTypeSupported = (m) => !/webm/.test(m) && was(m); } // como Safari: solo MP4
  if (opts.garbage) { // el navegador entrega datos que no son un video
    const Orig = MediaRecorder, ok = Orig.isTypeSupported.bind(Orig);
    window.MediaRecorder = class extends Orig { set ondataavailable(f) { super.ondataavailable = () => f({ data: new Blob([new Uint8Array(6000).fill(7)]) }); } };
    window.MediaRecorder.isTypeSupported = ok;
  }

  if (opts.noGDM) { Object.defineProperty(navigator.mediaDevices, "getDisplayMedia", { value: undefined, configurable: true }); return; }
  navigator.mediaDevices.getDisplayMedia = async (c) => {
    S.gdmCalls.push(JSON.parse(JSON.stringify(c)));
    if (opts.gdm === "deny") throw new DOMException("Permission denied", "NotAllowedError");
    const cv = document.createElement("canvas"); cv.width = 480; cv.height = 270;
    const g = cv.getContext("2d"); let n = 0;
    const draw = () => { n++; g.fillStyle = `hsl(${(n * 5) % 360} 80% 50%)`; g.fillRect(0, 0, 480, 270); g.fillStyle = "#fff"; g.font = "48px sans-serif"; g.fillText("frame " + n, 40, 150); };
    draw(); const iv = setInterval(draw, 33);
    const stream = cv.captureStream(30);
    if (opts.audio !== false) {
      const ac = new AudioContext(), dst = ac.createMediaStreamDestination(), osc = ac.createOscillator();
      osc.frequency.value = 440; osc.connect(dst); osc.start(); stream.addTrack(dst.stream.getAudioTracks()[0]);
    }
    const vt = stream.getVideoTracks()[0], stop = vt.stop.bind(vt);
    vt.stop = () => { clearInterval(iv); stop(); };
    S.stream = stream; S.vt = vt;
    return stream;
  };
  window.CropTarget = { fromElement: async (el) => ({ el }) };
  MediaStreamTrack.prototype.cropTo = async function (t) {
    if (opts.crop === "fail") throw new DOMException("la pestaña elegida no es esta", "InvalidStateError");
    S.cropEl = t.el.className; S.cropW = t.el.clientWidth; S.cropH = t.el.clientHeight; S.cropped = true;
  };
};
