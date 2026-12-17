import {
  Output,
  Mp4OutputFormat,
  WebMOutputFormat,
  CanvasSource,
  BufferTarget,
  canEncodeVideo,
} from "mediabunny";
import { createReplayCanvas } from "./replayCanvas";
import type { ReplayPlan } from "./replayPlan";

const fps = 24,
  bitrate = 6_000_000;
type Scene = Awaited<ReturnType<typeof createReplayCanvas>>;
type Progress = (percent: number, format: string) => void;

// 旧版 WebView 可能只有 MediaRecorder。用实际时间驱动画面，并在取消时停止所有轨道。
async function record(scene: Scene, seconds: number, mime: string, signal: AbortSignal, progress: Progress) {
  const { canvas, paint } = scene;
  const stream = canvas.captureStream(fps);
  const chunks: Blob[] = [];
  try {
    const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate });
    const format = mime.startsWith("video/mp4") ? "MP4" : "WebM";
    await new Promise<void>((resolve, reject) => {
      let timer = 0;
      const stop = () => {
        clearTimeout(timer);
        if (recorder.state !== "inactive") recorder.stop();
      };
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      recorder.onstop = () => {
        signal.removeEventListener("abort", stop);
        clearTimeout(timer);
        resolve();
      };
      recorder.onerror = () => {
        stop();
        reject(new Error("视频录制失败，请缩短时长后重试"));
      };
      paint(0);
      recorder.start();
      signal.addEventListener("abort", stop, { once: true });
      const start = performance.now();
      const tick = () => {
        const time = (performance.now() - start) / 1000;
        try {
          paint(time);
          progress(Math.min(99, Math.floor((100 * time) / seconds)), format);
          if (time >= seconds) stop();
          else timer = window.setTimeout(tick, 1000 / fps);
        } catch (e) {
          stop();
          reject(e);
        }
      };
      tick();
    });
    signal.throwIfAborted();
    if (!chunks.length) throw new Error("未生成视频，请更换系统浏览器内核后重试");
    return new Blob(chunks, { type: mime.split(";")[0] });
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}

export async function renderReplay(
  plan: ReplayPlan,
  portrait: boolean,
  signal: AbortSignal,
  progress: Progress,
) {
  signal.throwIfAborted();
  const scene = await createReplayCanvas(plan, portrait);
  const { canvas, paint } = scene;
  const options = { width: canvas.width, height: canvas.height, bitrate, frameRate: fps };
  const supports = async (codec: "avc" | "vp9" | "vp8") =>
    typeof VideoEncoder !== "undefined" && (await canEncodeVideo(codec, options).catch(() => false));
  const format =
    typeof MediaRecorder !== "undefined" && typeof canvas.captureStream === "function"
      ? ["video/mp4;codecs=avc1.42E028", "video/mp4", "video/webm;codecs=vp9", "video/webm"].find((t) =>
          MediaRecorder.isTypeSupported(t),
        )
      : undefined;
  const avc = await supports("avc");
  signal.throwIfAborted();
  if (!avc && format?.startsWith("video/mp4")) return record(scene, plan.seconds, format, signal, progress);
  const codec = avc ? "avc" : (await supports("vp9")) ? "vp9" : (await supports("vp8")) ? "vp8" : undefined;
  signal.throwIfAborted();
  if (!codec) {
    if (format) return record(scene, plan.seconds, format, signal, progress);
    throw new Error("当前环境不支持视频编码。请更新系统 WebView 后重试，或切换到图片分享。");
  }
  const target = new BufferTarget();
  const output = new Output({
    format: avc ? new Mp4OutputFormat({ fastStart: "in-memory" }) : new WebMOutputFormat(),
    target,
  });
  const source = new CanvasSource(canvas, { codec, bitrate, keyFrameInterval: 1 });
  output.addVideoTrack(source, { frameRate: fps });
  const total = plan.seconds * fps;
  try {
    await output.start();
    for (let i = 0; i < total; i++) {
      signal.throwIfAborted();
      paint(i / fps);
      await source.add(i / fps, 1 / fps);
      if (i % 6 === 0) {
        progress(Math.floor((100 * i) / total), avc ? "MP4" : "WebM");
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    signal.throwIfAborted();
    await output.finalize();
    signal.throwIfAborted();
    if (!target.buffer?.byteLength) throw new Error("没有生成视频内容");
    return new Blob([target.buffer], { type: avc ? "video/mp4" : "video/webm" });
  } finally {
    if (output.state === "started") await output.cancel();
  }
}
