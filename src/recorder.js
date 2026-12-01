/** Screenshot (PNG) and video (WebM / MP4) capture of the canvas. */

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);

/** Must be called right after rendering, in the same task, so the drawing buffer is intact. */
export function saveScreenshot(canvas) {
  canvas.toBlob((blob) => blob && download(blob, `black-hole-${stamp()}.png`), "image/png");
}

export class VideoRecorder {
  constructor(canvas) {
    this.canvas = canvas;
    this.recorder = null;
  }

  static get supported() {
    return typeof MediaRecorder !== "undefined" && "captureStream" in HTMLCanvasElement.prototype;
  }

  get recording() {
    return this.recorder?.state === "recording";
  }

  start() {
    const types = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];
    const mimeType = types.find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
    const stream = this.canvas.captureStream(60);
    const chunks = [];
    this.recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 12_000_000 });
    this.recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    this.recorder.onstop = () => {
      const type = this.recorder.mimeType || "video/webm";
      const ext = type.includes("mp4") ? "mp4" : "webm";
      download(new Blob(chunks, { type }), `black-hole-${stamp()}.${ext}`);
      stream.getTracks().forEach((t) => t.stop());
    };
    this.recorder.start(250);
  }

  stop() {
    if (this.recording) this.recorder.stop();
  }
}
