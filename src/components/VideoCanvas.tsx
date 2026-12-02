"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";

import {
  APP,
  FRAME_SAMPLE,
  HELP_TEXT,
  MOCK_SESSION,
  MOCK_VIDEO,
  PLAYBACK,
  SAMPLES,
  STAGE_MAX_HEIGHT_VH,
  WEBCAM_CONSTRAINTS,
  findSample,
  publicAssetPath,
} from "@/lib/config";
import { liveSourceLabel } from "@/lib/evidence";
import { grabFrame, startFrameSampler, type SampledFrame } from "@/lib/frame";
import { isNoPot } from "@/lib/potState";
import { LivePipeline, toLiveLog, activeEmbedding } from "@/lib/livePipeline";
import { analysisToFrames } from "@/lib/liveAnalyzer";
import {
  describeRoi,
  moveRoi,
  rectFromPoints,
  resizeRoi,
  type CornerHandle,
} from "@/lib/roi";
import { clamp, formatClock, formatLatency } from "@/lib/util";
import {
  createLoopClock,
  observeVideoSeconds,
  resetLoopClock,
} from "@/lib/videoClock";
import {
  displayAspect,
  fitVideoBox,
  normalizedFromScreenOffset,
  type Size,
} from "@/lib/videoLayout";
import { useSessionStore } from "@/store/session";

type DragState =
  | { kind: "new"; startX: number; startY: number }
  | { kind: "move"; startX: number; startY: number; originRoi: { x: number; y: number; w: number; h: number } }
  | {
      kind: "resize";
      startX: number;
      startY: number;
      originRoi: { x: number; y: number; w: number; h: number };
      handle: CornerHandle;
    };

interface VideoBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

const CORNER_CLASS: Record<CornerHandle, string> = {
  nw: "-left-1.5 -top-1.5 cursor-nwse-resize",
  ne: "-right-1.5 -top-1.5 cursor-nesw-resize",
  sw: "-left-1.5 -bottom-1.5 cursor-nesw-resize",
  se: "-right-1.5 -bottom-1.5 cursor-nwse-resize",
};

const CORNERS: CornerHandle[] = ["nw", "ne", "sw", "se"];

type WebcamStatus = "idle" | "requesting" | "live" | "error" | "unsupported";

function describeCameraError(error: unknown): string {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "카메라 권한이 거부되었습니다. 주소창의 카메라 아이콘에서 허용으로 바꾸거나, 파일 모드로 영상을 올려 주세요.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "사용 가능한 카메라를 찾지 못했습니다. 파일 모드로 영상을 올려 주세요.";
  }
  return "카메라를 열지 못했습니다. HTTPS 또는 localhost에서 열었는지 확인하고, 파일 모드를 이용해 주세요.";
}

/**
 * play()는 브라우저에 따라 Promise를 돌려주지 않는다(구형 Safari·jsdom). 반환값을 확인해
 * 실패 콜백을 안전하게 붙인다.
 */
function playVideo(video: HTMLVideoElement, onFail?: () => void): Promise<void> | undefined {
  try {
    const result = video.play() as Promise<void> | undefined;
    if (result && typeof result.catch === "function") {
      return result.catch(() => {
        onFail?.();
      });
    }
    return undefined;
  } catch {
    onFail?.();
    return undefined;
  }
}

export function VideoCanvas() {
  const mode = useSessionStore((s) => s.mode);
  const sampleId = useSessionStore((s) => s.sampleId);
  const setSampleId = useSessionStore((s) => s.setSampleId);
  const file = useSessionStore((s) => s.file);
  const setFile = useSessionStore((s) => s.setFile);
  const videoReady = useSessionStore((s) => s.videoReady);
  const setVideoReady = useSessionStore((s) => s.setVideoReady);
  const roi = useSessionStore((s) => s.roi);
  const setRoi = useSessionStore((s) => s.setRoi);
  const resetRoi = useSessionStore((s) => s.resetRoi);
  const setRoiPreview = useSessionStore((s) => s.setRoiPreview);
  const markSampled = useSessionStore((s) => s.markSampled);
  const settings = useSessionStore((s) => s.settings);
  const mockElapsed = useSessionStore((s) => s.mockElapsed);
  const mockPlaying = useSessionStore((s) => s.mockPlaying);
  const mockRate = useSessionStore((s) => s.mockRate);
  const setMockRate = useSessionStore((s) => s.setMockRate);
  const syncMockPosition = useSessionStore((s) => s.syncMockPosition);
  const playMock = useSessionStore((s) => s.playMock);
  const pauseMock = useSessionStore((s) => s.pauseMock);
  const resetMock = useSessionStore((s) => s.resetMock);
  const latestCaption = useSessionStore((s) => s.latestCaption);
  const latest = useSessionStore((s) => s.latest);
  const logs = useSessionStore((s) => s.logs);
  const viewRotation = useSessionStore((s) => s.viewRotation);
  const rotateView = useSessionStore((s) => s.rotateView);
  const resetView = useSessionStore((s) => s.resetView);
  const liveSource = useSessionStore((s) => s.liveSource);
  const vlmError = useSessionStore((s) => s.vlmError);
  const embeddingError = useSessionStore((s) => s.embeddingError);
  const vlm = useSessionStore((s) => s.vlm);
  const sampleLive = useSessionStore((s) => s.sampleLive);
  const setSampleLive = useSessionStore((s) => s.setSampleLive);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  // 프레임 샘플러가 마지막으로 꺼낸 ROI 크롭. 분석 틱이 여기서 최신 장을 집어 간다.
  const latestFrameRef = useRef<SampledFrame | null>(null);
  const liveIdRef = useRef(0);
  // 탐색 바로 위치를 옮겼을 때 분석기 상태를 되돌리기 위해 파이프라인을 들고 있는다.
  const pipelineRef = useRef<LivePipeline | null>(null);
  // 샘플 반복 재생에서도 t축(차트·로그 시간)이 0으로 돌아가지 않도록 누적하는 시계.
  const sampleClockRef = useRef(createLoopClock());

  const [box, setBox] = useState<VideoBox>({ left: 0, top: 0, width: 0, height: 0 });
  // 영상 원본 크기(videoWidth × videoHeight). 회전한 칸의 비율을 이 값에서 계산한다.
  const [intrinsic, setIntrinsic] = useState<Size>({ width: 0, height: 0 });
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const fileUrlRef = useRef<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(PLAYBACK.defaultSpeed);
  const [webcamStatus, setWebcamStatus] = useState<WebcamStatus>("idle");
  const [webcamAttempt, setWebcamAttempt] = useState(0);
  // 파이프라인이 잡은 기준 프레임(조리 시작 정상 상태)의 작은 미리보기. store에는 두지 않는다.
  // 소스(모드·파일·샘플·카메라 시도)가 바뀌면 저절로 사라지도록 키를 함께 보관한다.
  const [baseline, setBaseline] = useState<{ key: string; dataUrl: string | null } | null>(null);
  // 휴대폰에서는 후면 카메라를 기본으로 열고, 필요하면 버튼으로 전면과 바꾼다.
  const [facing, setFacing] = useState<"environment" | "user">("environment");

  const sample = findSample(sampleId);
  const videoSrc =
    mode === "mock"
      ? publicAssetPath(MOCK_VIDEO.path)
      : mode === "sample"
        ? sample
          ? publicAssetPath(sample.path)
          : null
        : mode === "file"
          ? fileUrl
          : null;
  const lastLog = logs.length ? logs[logs.length - 1] : null;

  // 모의 판정이 흐르는 경우: 모의 모드 전체, 그리고 타임라인 데모로 보는 샘플 클립.
  const sampleSimulated = mode === "sample" && !sampleLive && Boolean(sample?.timeline);
  const simulated = mode === "mock" || sampleSimulated;
  // 칸의 비율은 화면에 보이는 방향의 실제 영상 비율을 따른다(90°·270°에서는 뒤집힌다).
  const stageAspect = displayAspect(intrinsic, viewRotation);
  // 세로로 긴 칸(세로 영상·90° 회전)은 한 화면에 들어오도록 높이를 묶고, 비율이 깨지지 않게 폭도 함께 묶는다.
  const capStageHeight = stageAspect <= 1;
  // 실시간 분석이 돌아야 하는 상태: 웹캠이 열려 있거나, 파일·샘플 실시간 영상이 재생 중일 때.
  const liveRunning =
    mode === "webcam"
      ? webcamStatus === "live"
      : mode === "file"
        ? isPlaying && videoReady
        : mode === "sample"
          ? sampleLive && isPlaying && videoReady
          : false;
  const hasKey = vlm.provider !== "none" && vlm.apiKey.trim() !== "";
  const sourceText = liveSourceLabel(liveSource, { hasKey, vlmError, embeddingError });
  // 실시간 분석 화면(웹캠·파일·샘플 실시간)에서만 기준 프레임 조작을 보여 준다.
  const liveModeUi = mode === "webcam" || mode === "file" || (mode === "sample" && sampleLive);

  // 안내 문구는 "어느 소스에 대한 안내인지"와 함께 보관한다.
  // 소스가 바뀌면 저절로 사라지므로 초기화용 effect가 필요 없다.
  const sourceKey = `${mode}|${mode === "sample" ? sampleId : mode === "file" ? (file?.name ?? "") : ""}|${webcamAttempt}`;
  const [notice, setNotice] = useState<{ key: string; text: string } | null>(null);
  const message = notice && notice.key === sourceKey ? notice.text : null;
  // 기준 프레임 미리보기도 "어느 소스에서 잡은 것인지"와 함께 보관한다.
  const baselineKey = `${sourceKey}|${liveRunning ? "live" : "idle"}`;
  const baselinePreview = baseline && baseline.key === baselineKey ? baseline.dataUrl : null;
  const showNotice = useCallback(
    (text: string) => setNotice({ key: sourceKey, text }),
    [sourceKey],
  );

  /**
   * 영상 원본 크기를 상태로 옮긴다. 웹캠은 스트림이 붙은 뒤에야 videoWidth가 채워지고
   * 후면/전면을 바꾸면 해상도가 달라질 수 있어, 메타데이터·재생 준비·`resize` 이벤트에서 다시 읽는다.
   */
  const readIntrinsic = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (width <= 0 || height <= 0) return;
    setIntrinsic((prev) =>
      prev.width === width && prev.height === height ? prev : { width, height },
    );
  }, []);

  /**
   * object-contain으로 그려지는 실제 영상 사각형을 계산한다(레터박스 보정).
   * 90°·270°로 돌리면 화면에 보이는 가로·세로가 뒤바뀌므로, 회전 후 외곽이
   * 칸에 꽉 차도록 맞춘 뒤 그 사각형을 제자리에서 돌린다.
   */
  const measure = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    setBox(
      fitVideoBox(
        { width: wrap.clientWidth, height: wrap.clientHeight },
        intrinsic,
        viewRotation,
      ),
    );
  }, [intrinsic, viewRotation]);

  // 영상 원본 크기가 바뀌면(웹캠 메타데이터·카메라 전환) 칸 비율과 사각형을 다시 맞춘다.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    readIntrinsic();
    const handler = () => readIntrinsic();
    video.addEventListener("loadedmetadata", handler);
    video.addEventListener("loadeddata", handler);
    video.addEventListener("resize", handler);
    return () => {
      video.removeEventListener("loadedmetadata", handler);
      video.removeEventListener("loadeddata", handler);
      video.removeEventListener("resize", handler);
    };
  }, [readIntrinsic, videoSrc, mode]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    measure();
    const observer = new ResizeObserver(() => measure());
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [measure]);

  useEffect(() => {
    measure();
  }, [measure, mode, videoReady, viewRotation]);

  // 파일 선택: objectURL은 여기서 만들고, 바꿀 때·화면을 떠날 때 해제한다.
  const applyFile = useCallback(
    (next: File | null) => {
      if (fileUrlRef.current) {
        URL.revokeObjectURL(fileUrlRef.current);
        fileUrlRef.current = null;
      }
      const url = next ? URL.createObjectURL(next) : null;
      fileUrlRef.current = url;
      setFileUrl(url);
      setFile(next);
      setIsPlaying(false);
    },
    [setFile],
  );

  useEffect(
    () => () => {
      if (fileUrlRef.current) {
        URL.revokeObjectURL(fileUrlRef.current);
        fileUrlRef.current = null;
      }
    },
    [],
  );

  // 다른 모드로 넘어가면 재생 중인 영상을 멈춘다(DOM 동기화만 하고 setState는 하지 않는다).
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (mode !== "sample" && mode !== "file" && mode !== "mock" && !video.paused) video.pause();
  }, [mode]);

  // 웹캠으로 바꿨는데 카메라가 없거나 아직 안 열렸을 때, 이전 클립의 마지막 화면이
  // 카메라 화면인 것처럼 남지 않도록 비운다(React가 src 속성을 지워도 마지막 프레임은 남는다).
  useEffect(() => {
    const video = videoRef.current;
    if (!video || mode !== "webcam") return;
    if (video.srcObject) return;
    video.pause();
    video.removeAttribute("src");
    video.load();
  }, [mode]);

  // 재생할 영상이 없을 때(예: 샘플·모의를 보다가 `파일` 탭으로 넘어와 아직 파일을 고르지 않은 상태)도
  // 이전 클립의 마지막 프레임이 그대로 남지 않도록 <video>를 비운다.
  //   pause → removeAttribute("src") → load() 순서로 해야 브라우저가 마지막 프레임을 지우고 깜장 기본 화면을 그린다.
  //   웹캠은 srcObject(MediaStream)를 쓰므로 건드리지 않는다.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || videoSrc) return;
    if (video.srcObject) return;
    if (!video.currentSrc && video.readyState === 0) {
      // 이미 비어 있는 화면(처음 열었을 때)이면 상태만 맞춘다.
      setVideoReady(false);
      return;
    }
    video.pause();
    video.removeAttribute("src");
    video.load();
    setVideoReady(false);
    setIntrinsic({ width: 0, height: 0 });
  }, [videoSrc, setVideoReady]);

  // 정적 HTML이 먼저 그려지고 하이드레이션이 늦게 끝나면, 그 사이에 이미 끝난
  // loadedmetadata 이벤트를 놓친다. readyState로 한 번 더 확인해 준비 상태를 맞춘다.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !videoSrc) return;
    if (video.readyState >= 1) {
      readIntrinsic();
      setVideoReady(true);
      measure();
    }
  }, [videoSrc, measure, readIntrinsic, setVideoReady]);

  // 샘플·파일: 준비되면 자동 재생(무음이라 브라우저가 허용)
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !videoSrc || mode === "mock") return;
    void playVideo(video, () => {
      // 자동 재생이 막히면 사용자가 재생 버튼을 누른다.
    });
  }, [videoSrc, mode]);

  // 재생 속도: 모의는 모의 배속, 샘플·파일은 화면의 배속 버튼을 쓴다(웹캠은 1x).
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate =
      mode === "mock"
        ? mockRate
        : mode === "sample" || mode === "file"
          ? playbackRate
          : 1;
  }, [playbackRate, mockRate, mode, videoSrc, videoReady]);

  // 샘플 실시간 분석을 켜면 0.5x로 시작한다. 클립이 5.5·10·12.4초로 짧아 1x에서는 3초 주기
  // VLM 응답이 한두 번밖에 쌓지 않는다. 배속 버튼을 누르면 그 값이 이긴다(토글을 다시 켜기 전까지).
  // 모의·파일 모드의 기본 배속은 예전과 같이 1x다.
  // (effect에서 setState하지 않고, 소스가 바뀐 렌더에서 한 번만 맞춘다.
  //  타이핑·조정 중 재생을 막지 않기 위해 아래 탐색 바 초기화와 같은 방식이다.)
  const [speedSource, setSpeedSource] = useState(`${mode}|${sampleLive}`);
  if (speedSource !== `${mode}|${sampleLive}`) {
    setSpeedSource(`${mode}|${sampleLive}`);
    setPlaybackRate(
      mode === "sample" && sampleLive ? PLAYBACK.sampleLiveSpeed : PLAYBACK.defaultSpeed,
    );
  }

  // 다른 클립·파일을 열면 누적 시계도 처음부터 다시 센다.
  useEffect(() => {
    resetLoopClock(sampleClockRef.current, 0);
  }, [videoSrc]);

  // 다른 클립이나 파일을 열면 탐색 바의 시간을 처음으로 돌린다.
  // (렌더 중 조정 패턴: effect 안에서 setState하지 않고 소스가 바뀐 순간 한 번만 맞춘다)
  const [timelineSrc, setTimelineSrc] = useState<string | null>(videoSrc ?? null);
  if (timelineSrc !== (videoSrc ?? null)) {
    setTimelineSrc(videoSrc ?? null);
    setCurrentTime(0);
    setDuration(0);
  }

  // 모의 세션: 재생/일시정지 버튼에 맞춰 실제 끓는 물 영상을 함께 움직인다.
  useEffect(() => {
    if (mode !== "mock") return;
    const video = videoRef.current;
    if (!video) return;
    if (mockPlaying) {
      void playVideo(video);
    } else {
      video.pause();
    }
  }, [mode, mockPlaying]);

  // 리셋(0초)이면 영상도 처음으로 되돌린다.
  useEffect(() => {
    if (mode !== "mock") return;
    const video = videoRef.current;
    if (!video || mockElapsed !== 0 || mockPlaying) return;
    video.pause();
    video.currentTime = 0;
  }, [mode, mockElapsed, mockPlaying]);

  // 웹캠: getUserMedia. HTTPS 또는 localhost에서만 동작한다.
  useEffect(() => {
    if (mode !== "webcam") return;
    const video = videoRef.current;
    if (!video) return;

    let cancelled = false;
    let stream: MediaStream | null = null;

    const startStream = async () => {
      if (!window.isSecureContext) {
        setWebcamStatus("error");
        showNotice(HELP_TEXT.webcamSecure);
        return;
      }
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
        setWebcamStatus("unsupported");
        showNotice(
          "이 브라우저는 카메라 입력(getUserMedia)을 지원하지 않습니다. 파일 모드로 영상을 올려 주세요.",
        );
        return;
      }

      setWebcamStatus("requesting");
      try {
        // ideal을 쓰는 이유: 데스크톱 웹캠처럼 facingMode를 모르는 장치에서도
        // OverconstrainedError 없이 가장 가까운 카메라가 열린다.
        // aspectRatio 16:9를 함께 요청해 세로로 든 폰에서도 가로 프레임을 먼저 받는다.
        const media = await navigator.mediaDevices.getUserMedia({
          video: {
            width: WEBCAM_CONSTRAINTS.width,
            height: WEBCAM_CONSTRAINTS.height,
            aspectRatio: WEBCAM_CONSTRAINTS.aspectRatio,
            facingMode: { ideal: facing },
          },
        });
        if (cancelled) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = media;
        video.srcObject = media;
        video.muted = true;
        setWebcamStatus("live");
        setVideoReady(true);
        try {
          await video.play();
          setIsPlaying(true);
        } catch {
          setIsPlaying(false);
        }
      } catch (error: unknown) {
        if (cancelled) return;
        setWebcamStatus("error");
        setVideoReady(false);
        showNotice(describeCameraError(error));
      }
    };

    void startStream();

    return () => {
      cancelled = true;
      if (stream) stream.getTracks().forEach((track) => track.stop());
      if (video.srcObject) video.srcObject = null;
      setWebcamStatus("idle");
      setIsPlaying(false);
    };
  }, [mode, webcamAttempt, facing, setVideoReady, showNotice]);

  // 5fps 프레임 샘플링: ROI 크롭 미리보기와 분석 틱이 쓸 최신 프레임을 만든다.
  // 모의 모드·샘플은 모의 판정을 쓰므로 프리뷰만 쓰고, 웹캠·파일은 아래 파이프라인이 분석한다.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !videoReady) return;
    latestFrameRef.current = null;

    const sampler = startFrameSampler({
      video,
      getRoi: () => useSessionStore.getState().roi,
      fps: FRAME_SAMPLE.fps,
      onFrame: (frame) => {
        latestFrameRef.current = frame;
        const store = useSessionStore.getState();
        store.setRoiPreview(frame.dataUrl);
        store.markSampled();
      },
    });

    return () => sampler.stop();
  }, [mode, videoReady]);

  // 실시간 분석: 웹캠이 열려 있거나 파일·샘플 영상이 재생 중이면 설정한 분석 주기마다 ROI를 분석해
  // 상태 배지·위험도 차트·캡션 로그·경고 띠를 함께 갱신한다.
  // VLM 키가 있으면 같은 주기로 캡션을 받고, 그 캡션을 의미 임베딩으로 5개 상태 프로토타입과 비교한다.
  useEffect(() => {
    if (!liveRunning) return;
    // 분석 주기를 바꾸면 파이프라인을 다시 만든다. 이때 로그 id가 겹치지 않도록 번호는 이어 간다.
    const pipeline = new LivePipeline({
      getFrame: () => latestFrameRef.current,
      getVlm: () => {
        const store = useSessionStore.getState();
        return store.vlm.provider === "none" || !store.vlm.apiKey.trim()
          ? null
          : {
              provider: store.vlm.provider,
              model: store.vlm.model.trim(),
              apiKey: store.vlm.apiKey,
            };
      },
      getEmbedding: () => activeEmbedding(useSessionStore.getState().vlm),
      // 파일·샘플 실시간 분석은 영상 재생 위치를 로그·차트의 시간축으로 쓴다(탐색 바와 같은 축).
      // 샘플은 반복 재생되므로 currentTime이 0으로 돌아가도 t가 뒤로 가지 않게 누적한다.
      getVideoSeconds: () => {
        const video = videoRef.current;
        if (!video || mode === "webcam") return null;
        if (!Number.isFinite(video.currentTime)) return null;
        if (mode !== "sample") return video.currentTime;
        return observeVideoSeconds(
          sampleClockRef.current,
          video.currentTime,
          Number.isFinite(video.duration) ? video.duration : null,
        );
      },
      onEntry: (entry) => {
        const store = useSessionStore.getState();
        liveIdRef.current += 1;
        const log = toLiveLog(entry, `live-${liveIdRef.current}-${entry.t}`);
        const { judgement, caption } = analysisToFrames(entry.analysis, entry.t);
        // 이어 받은 틱은 로그 줄을 늘리지 않고 배지·차트만 갱신한다(같은 캡션 중복 방지).
        store.pushLiveLog(log, judgement, caption, { appendLog: !entry.carried });
      },
      onVlmError: (message) => useSessionStore.getState().setVlmError(message),
      onEmbeddingError: (message) => useSessionStore.getState().setEmbeddingError(message),
      onBaseline: (dataUrl) => setBaseline({ key: baselineKey, dataUrl }),
      // 설정한 분석 주기가 휴리스틱 틱과 VLM 호출 간격을 함께 정한다(기본 3초).
      intervalMs: settings.analysisIntervalSec * 1000,
      vlmIntervalMs: settings.analysisIntervalSec * 1000,
    });
    pipelineRef.current = pipeline;
    pipeline.start();
    return () => {
      pipeline.stop();
      if (pipelineRef.current === pipeline) pipelineRef.current = null;
    };
  }, [liveRunning, mode, baselineKey, settings.analysisIntervalSec]);

  // 샘플 모드(타임라인 데모): 영상 재생 위치에 맞춰 1초마다 모의 판정을 쌓는다.
  // 타임라인이 있는 클립(01_preheat·02_boil)에서만 값이 생기고, 나머지는 재생만 한다.
  // '실시간 VLM 분석'을 켰을 때는 위 파이프라인이 대신하므로 여기서는 쌓지 않는다.
  useEffect(() => {
    if (mode !== "sample" || !videoReady || sampleLive) return;
    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.paused) return;
      useSessionStore.getState().recordSampleTick(video.currentTime);
    }, 500);
    return () => window.clearInterval(timer);
  }, [mode, videoReady, sampleLive]);

  // ROI를 옮기거나 크기를 바꾸면 멈춘 화면에서도 크롭이 바로 따라오게 한다.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !videoReady) return;
    const frame = grabFrame(video, roi);
    if (frame) {
      setRoiPreview(frame.dataUrl);
      markSampled();
    }
  }, [roi, mode, videoReady, setRoiPreview, markSampled]);

  const pointToNormalized = (event: React.PointerEvent<HTMLDivElement>) => {
    const overlay = overlayRef.current;
    if (!overlay) return { x: 0, y: 0 };
    const rect = overlay.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0, y: 0 };

    // 회전한 요소는 getBoundingClientRect가 "돌아간 사각형의 외곽"을 돌려준다.
    // 중심에서의 거리를 역회전시켜 요소 자신의 좌표계(영상 기준 0~1)로 되돌린다.
    const point = normalizedFromScreenOffset(
      {
        x: event.clientX - (rect.left + rect.width / 2),
        y: event.clientY - (rect.top + rect.height / 2),
      },
      { width: overlay.offsetWidth, height: overlay.offsetHeight },
      viewRotation,
    );
    return { x: clamp(point.x, 0, 1), y: clamp(point.y, 0, 1) };
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const handle = target.dataset.handle as CornerHandle | undefined;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = pointToNormalized(event);
    const insideRoi =
      point.x >= roi.x &&
      point.x <= roi.x + roi.w &&
      point.y >= roi.y &&
      point.y <= roi.y + roi.h;

    if (handle && CORNERS.includes(handle)) {
      dragRef.current = {
        kind: "resize",
        handle,
        startX: point.x,
        startY: point.y,
        originRoi: roi,
      };
    } else if (insideRoi) {
      dragRef.current = { kind: "move", startX: point.x, startY: point.y, originRoi: roi };
    } else {
      dragRef.current = { kind: "new", startX: point.x, startY: point.y };
    }
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const point = pointToNormalized(event);
    if (drag.kind === "new") {
      setRoi(rectFromPoints(drag.startX, drag.startY, point.x, point.y));
    } else if (drag.kind === "move") {
      setRoi(moveRoi(drag.originRoi, point.x - drag.startX, point.y - drag.startY));
    } else {
      setRoi(resizeRoi(drag.originRoi, drag.handle, point.x - drag.startX, point.y - drag.startY));
    }
  };

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const onRoiKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 0.02 : 0.01;
    let dx = 0;
    let dy = 0;
    if (event.key === "ArrowLeft") dx = -step;
    else if (event.key === "ArrowRight") dx = step;
    else if (event.key === "ArrowUp") dy = -step;
    else if (event.key === "ArrowDown") dy = step;
    else return;

    event.preventDefault();
    setRoi(event.shiftKey ? resizeRoi(roi, "se", dx, dy) : moveRoi(roi, dx, dy));
  };

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void playVideo(video, () => showNotice("재생이 차단되었습니다. 재생 버튼을 다시 눌러 주세요."));
    } else {
      video.pause();
    }
  };

  /**
   * 탐색·건너뛰기 뒤 후속 처리.
   * - 샘플 타임라인 데모: 이동한 지점의 단계로 화면을 바로 맞춘다(뒤로 가면 미래 로그를 지운다).
   * - 실시간 분석(샘플·파일): 위치를 건너뛰어 생기는 큰 프레임 차이를 분석기가 오탐하지 않도록
   *   분석기 상태(직전 프레임·히스테리시스 래치)와 마지막 프레임을 비우고, 그 지점 이후 로그를 정리한다.
   */
  const afterSeek = useCallback((seconds: number) => {
    const store = useSessionStore.getState();
    if (store.mode === "sample" && !store.sampleLive) {
      store.syncSamplePosition(seconds);
    } else if (store.mode === "sample" || store.mode === "file") {
      store.pruneLiveAfter(seconds);
    }
    // 뒤로 감기는 반복 재생과 구분할 수 없으므로, 이동한 지점부터 누적 시계를 다시 센다.
    if (store.mode === "sample") resetLoopClock(sampleClockRef.current, seconds);
    pipelineRef.current?.resetAnalyzer();
    latestFrameRef.current = null;
  }, []);

  const seekTo = useCallback(
    (seconds: number) => {
      const video = videoRef.current;
      if (!video) return;
      const known =
        Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;
      const max = known > 0.2 ? known - 0.05 : Math.max(0, seconds);
      const next = clamp(seconds, 0, max);
      video.currentTime = next;
      setCurrentTime(next);
      afterSeek(next);
    },
    [afterSeek, duration],
  );

  const skip = (delta: number) => {
    const video = videoRef.current;
    if (!video) return;
    const base = Number.isFinite(video.currentTime) ? video.currentTime : currentTime;
    seekTo(base + delta);
  };

  const changeRate = (rate: number) => {
    if (mode === "mock") {
      // 모의 배속은 store에 둔다(타이머 간격은 page.tsx가 이 값으로 잡는다).
      setMockRate(rate);
    } else {
      setPlaybackRate(rate);
    }
    const video = videoRef.current;
    if (video) video.playbackRate = rate;
  };

  /**
   * 모의 탐색: 그 초의 판정으로 화면을 즉시 맞추고, 반복 재생 중인 클립도 같은 지점으로 옮긴다.
   * 클립은 12초짜리라 세션 초를 클립 길이로 나눈 나머지 위치에 둔다(화면과 단계가 대략 맞도록).
   */
  const seekMockTo = useCallback(
    (seconds: number) => {
      const target = clamp(Math.round(seconds), 0, MOCK_SESSION.durationSec);
      syncMockPosition(target);
      const video = videoRef.current;
      if (!video) return;
      const clipLength =
        Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
      if (clipLength) {
        video.currentTime = target >= MOCK_SESSION.durationSec ? 0 : target % clipLength;
      }
      setCurrentTime(video.currentTime);
    },
    [syncMockPosition],
  );

  const skipMock = (delta: number) => seekMockTo(mockElapsed + delta);

  const restartVideo = () => {
    const video = videoRef.current;
    if (!video) return;
    // 샘플을 처음부터 다시 보면 판정도 0초부터 다시 쌓는다.
    if (mode === "sample") useSessionStore.getState().resetSample();
    if (mode === "file") useSessionStore.getState().resetLive();
    if (mode === "sample") resetLoopClock(sampleClockRef.current, 0);
    video.currentTime = 0;
    setCurrentTime(0);
    pipelineRef.current?.resetAnalyzer();
    // 처음부터 다시 보는 영상은 첫 화면을 기준으로 다시 잡는다.
    pipelineRef.current?.resetBaseline();
    latestFrameRef.current = null;
    void playVideo(video);
  };

  /**
   * `기준 다시 잡기`: 지금 화면을 '조리 시작 정상 상태'로 다시 잡는다.
   * 냄비를 바꿨거나 카메라 위치를 옮겼을 때 한 번 누르면, 그다음부터는 새 기준과 비교한다.
   */
  const resetBaseline = () => {
    setBaseline(null);
    pipelineRef.current?.resetBaseline();
  };

  const modeLabel =
    mode === "mock" ? "모의 세션" : mode === "sample" ? "샘플 영상" : mode === "file" ? "파일 영상" : "웹캠";

  const mockButtonLabel = mockPlaying
    ? "일시정지"
    : mockElapsed === 0
      ? "재생"
      : mockElapsed >= MOCK_SESSION.durationSec
        ? "다시 재생"
        : "이어서 재생";

  // 영상과 ROI 오버레이를 같은 크기·같은 각도로 돌리기 위한 공통 스타일.
  const frameStyle: CSSProperties = {
    left: box.width ? box.left : 0,
    top: box.width ? box.top : 0,
    width: box.width || "100%",
    height: box.height || "100%",
    transform: `rotate(${viewRotation}deg)`,
    transformOrigin: "center",
  };

  return (
    <section className="card flex min-h-0 flex-col p-3" aria-label="영상과 ROI">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-bold text-slate-800">영상 · ROI</h2>
        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
          {modeLabel}
        </span>
        {mode === "mock" ? (
          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
            {APP.mockBadge}
          </span>
        ) : null}
        <span className="ml-auto font-mono text-[10px] text-slate-500">ROI {describeRoi(roi)}</span>
        <button type="button" className="btn" onClick={resetRoi}>
          ROI 초기화
        </button>
      </div>

      {message ? (
        <div
          role="alert"
          className="mb-2 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-2 text-[11px] leading-snug text-amber-900"
        >
          {message}
        </div>
      ) : null}

      <div
        ref={wrapRef}
        data-rotation={viewRotation}
        className="relative w-full shrink-0 overflow-hidden rounded-lg bg-slate-900"
        style={{
          // 칸의 비율은 화면에 보이는 실제 영상 비율을 따른다(세로 웹캠, 90° 회전에서도 여백만 남고 잘리지 않는다).
          // 세로로 긴 칸은 maxHeight·maxWidth를 함께 묶어 비율을 지킨 채 한 화면에 들어오게 한다.
          aspectRatio: String(stageAspect),
          maxHeight: capStageHeight ? `${STAGE_MAX_HEIGHT_VH}vh` : undefined,
          maxWidth: capStageHeight ? `calc(${STAGE_MAX_HEIGHT_VH}vh * ${stageAspect})` : undefined,
          marginInline: "auto",
        }}
      >
        <div className="absolute" style={frameStyle}>
          <video
            ref={videoRef}
            className="h-full w-full object-contain"
            playsInline
            muted
            loop={mode === "mock" || mode === "sample"}
            preload="auto"
            src={videoSrc ?? undefined}
            onLoadedMetadata={() => {
              readIntrinsic();
              measure();
              setVideoReady(true);
              const video = videoRef.current;
              if (video && Number.isFinite(video.duration)) setDuration(video.duration);
              if (video) {
                video.playbackRate =
                  mode === "mock"
                    ? mockRate
                    : mode === "sample" || mode === "file"
                      ? playbackRate
                      : 1;
              }
            }}
            onDurationChange={(event) => {
              const value = event.currentTarget.duration;
              if (Number.isFinite(value) && value > 0) setDuration(value);
            }}
            onTimeUpdate={(event) => {
              const video = event.currentTarget;
              setCurrentTime(video.currentTime);
              // 샘플은 반복 재생되므로 여기서 자주(약 4회/초) 관측해 누적해 둔다.
              // 2x 배속처럼 한 번의 분석 주기 동안 한 바퀴를 넘길 수 있는 경우에도
              // 반복을 놓치지 않게 하기 위해서다(분석 주기마다 한 번만 보면 바퀴를 건너뛸 수 있다).
              if (mode === "sample") {
                observeVideoSeconds(
                  sampleClockRef.current,
                  video.currentTime,
                  Number.isFinite(video.duration) ? video.duration : null,
                );
              }
            }}
            onSeeked={(event) => setCurrentTime(event.currentTarget.currentTime)}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onEnded={(event) => {
              // 끝 지점에 그대로 두면 브라우저가 검은 화면을 그리는 경우가 있다.
              // 마지막 프레임을 보여 주도록 아주 조금 되감아 멈춘다(모의·샘플 모드는 loop라 해당 없음).
              const video = event.currentTarget;
              if (mode === "mock" || mode === "sample") return;
              if (Number.isFinite(video.duration) && video.duration > 0.3) {
                video.currentTime = Math.max(0, video.duration - 0.1);
              }
            }}
            onError={() => {
              setVideoReady(false);
              showNotice(
                mode === "mock"
                  ? HELP_TEXT.mockVideoMissing
                  : mode === "sample"
                    ? HELP_TEXT.sampleMissing
                    : "영상을 재생할 수 없습니다. H.264 MP4인지 확인해 주세요.",
              );
            }}
          />
        </div>

        {/* ROI 안내: 회전해도 잘리거나 누워 보이지 않도록 칸 위에 고정한다 */}
        <div className="pointer-events-none absolute left-2 top-2 rounded bg-slate-900/85 px-1.5 py-0.5 text-[10px] font-semibold text-white">
          ROI · 이 안만 봅니다
        </div>

        {/* 모의 세션 HUD: 영상을 가리지 않도록 아래쪽에 진행만 겹쳐 보여 준다 */}
        {mode === "mock" ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-2 bg-gradient-to-t from-slate-950/85 via-slate-950/35 to-transparent px-3 pb-1.5 pt-8">
            <span className="rounded bg-amber-400/95 px-1.5 py-0.5 text-[10px] font-bold text-amber-950">
              모의 세션
            </span>
            <span className="hidden rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-semibold text-white sm:inline">
              {MOCK_VIDEO.label}
            </span>
            <div className="ml-auto h-1.5 w-32 overflow-hidden rounded-full bg-white/25">
              <div
                className="h-full rounded-full bg-white/85 transition-[width] duration-500"
                style={{
                  width: `${Math.min(100, (mockElapsed / MOCK_SESSION.durationSec) * 100)}%`,
                }}
              />
            </div>
            <span className="font-mono text-[11px] font-semibold text-white">
              {formatClock(mockElapsed)} / {formatClock(MOCK_SESSION.durationSec)}
            </span>
          </div>
        ) : null}

        {!videoReady ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center">
            <p className="text-sm text-slate-300">
              {mode === "mock"
                ? "모의 영상을 불러오는 중입니다…"
                : mode === "sample"
                  ? "샘플을 고르면 바로 재생됩니다."
                  : mode === "file"
                    ? "아래에서 영상 파일을 선택해 주세요."
                    : webcamStatus === "requesting"
                      ? "카메라를 여는 중입니다…"
                      : "카메라 화면이 없습니다."}
            </p>
          </div>
        ) : null}

        {/* ROI 오버레이: 바깥은 어둡게, 안쪽만 밝게 남겨 "이 안만 본다"를 화면에서 보여 준다 */}
        <div
          ref={overlayRef}
          className="roi-layer absolute"
          role="presentation"
          style={{ ...frameStyle, cursor: "crosshair" }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <div
            className="roi-box absolute"
            role="group"
            tabIndex={0}
            aria-label={`냄비 영역(ROI). ${describeRoi(roi)}. 방향키로 이동, Shift+방향키로 크기 조절, 드래그로 지정.`}
            style={{
              left: `${roi.x * 100}%`,
              top: `${roi.y * 100}%`,
              width: `${roi.w * 100}%`,
              height: `${roi.h * 100}%`,
              cursor: "move",
            }}
            onKeyDown={onRoiKeyDown}
          >
            {CORNERS.map((corner) => (
              <span
                key={corner}
                data-handle={corner}
                aria-hidden
                className={`roi-handle absolute ${CORNER_CLASS[corner]}`}
              />
            ))}
          </div>
        </div>
      </div>

      <p className="mt-2 text-[10px] leading-snug text-slate-400">
        장변 640px로 줄인 프레임에서 ROI만 잘라 장변 512px JPEG(quality 0.8)를 만들고,
        우측 아래 캡션 로그 옆에 64px 미리보기로 보여 줍니다.
      </p>

      {/* 모드별 컨트롤 */}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {mode === "mock" ? (
          <>
            <button type="button" className="btn btn-primary" onClick={mockPlaying ? pauseMock : playMock}>
              {mockButtonLabel}
            </button>
            <button type="button" className="btn" onClick={resetMock}>
              리셋
            </button>
            <span className="text-[11px] text-slate-500">
              {Math.round(MOCK_SESSION.durationSec)}초 모의 세션 · 1초마다 로그 1건
            </span>
          </>
        ) : null}

        {mode === "sample" ? (
          <>
            <label htmlFor="sample-select" className="text-[11px] font-semibold text-slate-600">
              샘플
            </label>
            <select
              id="sample-select"
              className="field max-w-[22rem]"
              value={sampleId}
              onChange={(event) => setSampleId(event.target.value)}
            >
              {SAMPLES.map((clip) => (
                <option key={clip.id} value={clip.id}>
                  {clip.label} — {clip.note}
                </option>
              ))}
            </select>
            <button type="button" className="btn" onClick={togglePlay} disabled={!videoReady}>
              {isPlaying ? "일시정지" : "재생"}
            </button>
            <button type="button" className="btn" onClick={restartVideo} disabled={!videoReady}>
              처음으로
            </button>
            <div
              role="group"
              aria-label="샘플 판정 방식"
              className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5"
            >
              <button
                type="button"
                className="btn"
                aria-pressed={!sampleLive}
                onClick={() => setSampleLive(false)}
              >
                타임라인 데모
              </button>
              <button
                type="button"
                className={`btn ${sampleLive ? "btn-primary" : ""}`}
                aria-pressed={sampleLive}
                onClick={() => setSampleLive(true)}
              >
                실시간 VLM 분석
              </button>
            </div>
          </>
        ) : null}

        {mode === "file" ? (
          <>
            <label className="btn cursor-pointer">
              파일 선택
              <input
                type="file"
                accept="video/*"
                className="sr-only"
                onChange={(event) => {
                  const next = event.target.files?.[0] ?? null;
                  applyFile(next);
                }}
              />
            </label>
            <span className="max-w-[16rem] truncate text-[11px] text-slate-500">
              {file ? file.name : "선택된 파일 없음"}
            </span>
            <button type="button" className="btn" onClick={togglePlay} disabled={!videoReady}>
              {isPlaying ? "일시정지" : "재생"}
            </button>
            <button type="button" className="btn" onClick={restartVideo} disabled={!videoReady}>
              처음으로
            </button>
          </>
        ) : null}

        {mode === "webcam" ? (
          <>
            <span className="text-[11px] font-semibold text-slate-600">
              {webcamStatus === "live"
                ? "카메라 연결됨"
                : webcamStatus === "requesting"
                  ? "카메라 요청 중…"
                  : webcamStatus === "unsupported"
                    ? "이 브라우저는 카메라를 지원하지 않습니다"
                    : "카메라 연결 실패"}
            </span>
            <span className="text-[11px] font-semibold text-slate-600">
              {facing === "environment" ? "후면 카메라" : "전면 카메라"}
            </span>
            <button
              type="button"
              className="btn"
              onClick={() => setFacing((prev) => (prev === "environment" ? "user" : "environment"))}
              disabled={webcamStatus === "requesting"}
              aria-label="후면/전면 카메라 전환"
            >
              후면/전면 전환
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => setWebcamAttempt((count) => count + 1)}
            >
              다시 시도
            </button>
            <button type="button" className="btn" onClick={togglePlay} disabled={webcamStatus !== "live"}>
              {isPlaying ? "일시정지" : "재생"}
            </button>
          </>
        ) : null}
      </div>

      {/* 기준 프레임: 바닥에 원래 있던 그을음을 탄화로 오탐하지 않도록, 조리 시작 화면과 지금 화면을 비교한다 */}
      {liveModeUi ? (
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            기준 프레임
          </span>
          {baselinePreview ? (
            // eslint-disable-next-line @next/next/no-img-element -- 기준 프레임은 canvas data URL이라 next/image 최적화 대상이 아니다.
            <img
              src={baselinePreview}
              alt="기준 프레임 미리보기"
              className="h-8 w-12 rounded border border-slate-300 object-cover"
            />
          ) : (
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">
              {liveRunning ? "잡는 중…" : "아직 없음"}
            </span>
          )}
          <button type="button" className="btn" onClick={resetBaseline} disabled={!liveRunning}>
            기준 다시 잡기
          </button>
          <span className="text-[10px] leading-snug text-slate-400">
            {baselinePreview ? "이 화면이 정상 기준입니다" : "첫 화면을 정상 기준으로 잡습니다"}
          </span>
        </div>
      ) : null}

      {/* 재생 위치·배속: 모의 세션과 샘플·파일 영상을 앞뒤로 빨리 감아 원하는 구간을 바로 본다 */}
      {mode === "mock" || mode === "sample" || mode === "file" ? (
        <div className="mt-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn"
              onClick={() => (mode === "mock" ? skipMock(-PLAYBACK.skipSec) : skip(-PLAYBACK.skipSec))}
              disabled={mode !== "mock" && !videoReady}
              aria-label={`${PLAYBACK.skipSec}초 뒤로`}
            >
              <span aria-hidden>⏪</span> −{PLAYBACK.skipSec}초
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => (mode === "mock" ? skipMock(PLAYBACK.skipSec) : skip(PLAYBACK.skipSec))}
              disabled={mode !== "mock" && !videoReady}
              aria-label={`${PLAYBACK.skipSec}초 앞으로`}
            >
              +{PLAYBACK.skipSec}초 <span aria-hidden>⏩</span>
            </button>
            <input
              type="range"
              className="min-w-[8rem] flex-1 accent-slate-700"
              min={0}
              max={mode === "mock" ? MOCK_SESSION.durationSec : duration > 0 ? duration : 1}
              step={mode === "mock" ? PLAYBACK.mockSeekStepSec : PLAYBACK.seekStepSec}
              value={
                mode === "mock"
                  ? Math.min(mockElapsed, MOCK_SESSION.durationSec)
                  : Math.min(currentTime, duration > 0 ? duration : 1)
              }
              onChange={(event) =>
                mode === "mock" ? seekMockTo(Number(event.target.value)) : seekTo(Number(event.target.value))
              }
              aria-label="재생 위치"
              aria-valuetext={
                mode === "mock"
                  ? `${formatClock(mockElapsed)} / ${formatClock(MOCK_SESSION.durationSec)}`
                  : `${formatClock(currentTime)} / ${formatClock(duration)}`
              }
              disabled={mode !== "mock" && !videoReady}
            />
            <span className="font-mono text-[11px] font-semibold text-slate-600">
              {mode === "mock"
                ? `${formatClock(mockElapsed)} / ${formatClock(MOCK_SESSION.durationSec)}`
                : `${formatClock(currentTime)} / ${formatClock(duration)}`}
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-600">배속</span>
            <div role="group" aria-label="재생 배속" className="flex gap-1">
              {PLAYBACK.speeds.map((rate) => {
                const active = mode === "mock" ? mockRate === rate : playbackRate === rate;
                return (
                  <button
                    key={rate}
                    type="button"
                    className={`btn ${active ? "btn-primary" : ""}`}
                    aria-pressed={active}
                    onClick={() => changeRate(rate)}
                    disabled={mode !== "mock" && !videoReady}
                  >
                    {rate}x
                  </button>
                );
              })}
            </div>
            <span className="text-[10px] leading-snug text-slate-400">{HELP_TEXT.seek}</span>
          </div>
        </div>
      ) : null}

      {/* 보기: 폰을 돌리지 않고 영상만 90°씩 돌린다 */}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn"
          onClick={rotateView}
          aria-label={`화면 ${(viewRotation + 90) % 360}° 회전`}
        >
          <span aria-hidden>🔄</span> 화면 90° 회전
        </button>
        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
          지금 {viewRotation}°
        </span>
        {viewRotation !== 0 ? (
          <button type="button" className="btn" onClick={resetView}>
            원래대로
          </button>
        ) : null}
        <span className="text-[10px] leading-snug text-slate-400">{HELP_TEXT.rotation}</span>
      </div>

      {/* 지금 카메라의 문장 */}
      <div className="mt-2 rounded-md bg-slate-50 px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            지금 카메라의 문장
          </p>
          {simulated ? (
            <span className="rounded bg-amber-100 px-1 text-[10px] font-semibold text-amber-800">
              모의
            </span>
          ) : liveSource ? (
            <span
              className={`rounded px-1 text-[10px] font-semibold ${
                liveSource === "vlm+embedding"
                  ? "bg-indigo-100 text-indigo-900"
                  : liveSource === "vlm"
                    ? "bg-violet-100 text-violet-900"
                    : "bg-slate-200 text-slate-700"
              }`}
            >
              {sourceText}
            </span>
          ) : (
            <span className="rounded bg-slate-200 px-1 text-[10px] font-semibold text-slate-600">
              {mode === "webcam" || mode === "file" || (mode === "sample" && sampleLive)
                ? hasKey
                  ? "VLM 응답 대기"
                  : "대기"
                : "실시간 아님"}
            </span>
          )}
          {mode === "webcam" || mode === "file" || (mode === "sample" && sampleLive) ? (
            <span className="ml-auto font-mono text-[10px] text-slate-500">
              {liveRunning ? `${settings.analysisIntervalSec}초마다 분석` : liveSource ? "마지막 판정" : ""}
            </span>
          ) : null}
        </div>
        {!simulated && latest && isNoPot(latest) ? (
          <p className="mt-0.5 text-[10px] font-semibold text-slate-500">
            미탐지 · 냄비 화면 아님 · 5단계 판정 없음
          </p>
        ) : null}
        <p className="mt-0.5 text-sm text-slate-800">
          {simulated
            ? (latestCaption?.captionKo ?? "아직 캡션이 없습니다.")
            : latestCaption && liveSource
              ? latestCaption.captionKo
              : liveRunning
                ? hasKey && !vlmError
                  ? "VLM 첫 응답을 기다리는 중입니다… (대기 중에는 휴리스틱 판정을 보여 주지 않습니다)"
                  : "첫 ROI 프레임을 기다리는 중입니다…"
                : mode === "webcam"
                  ? `카메라를 열면 ${settings.analysisIntervalSec}초마다 냄비를 분석합니다.`
                  : mode === "sample"
                    ? `이 영상을 실제 VLM+임베딩 파이프라인으로 분석합니다. 재생하면 ${settings.analysisIntervalSec}초마다 판정합니다.`
                    : `영상을 재생하면 ${settings.analysisIntervalSec}초마다 냄비를 분석합니다.`}
        </p>
        {!simulated && liveSource && latestCaption ? (
          <p className="mt-0.5 font-mono text-[10px] text-slate-400">
            판정 출처 {sourceText} · 신뢰도 {latestCaption.confidence.toFixed(2)} · 지연{" "}
            {lastLog ? formatLatency(lastLog.captionLatencyMs) : "—"}
          </p>
        ) : null}
        {!simulated && vlmError ? (
          <p className="mt-1 rounded border border-amber-300 bg-amber-50 px-1.5 py-1 text-[10px] leading-snug text-amber-900">
            VLM 호출이 실패해 휴리스틱으로 판정 중입니다. {vlmError}
          </p>
        ) : null}
        {!simulated && embeddingError ? (
          <p className="mt-1 rounded border border-amber-300 bg-amber-50 px-1.5 py-1 text-[10px] leading-snug text-amber-900">
            임베딩 호출이 실패해 VLM 힌트로 판정하고 있습니다. {embeddingError}
          </p>
        ) : null}
      </div>

      <p className="mt-2 text-[10px] leading-snug text-slate-400">{HELP_TEXT.roi}</p>
      {liveModeUi ? (
        <p className="mt-1 text-[10px] leading-snug text-slate-400">{HELP_TEXT.baseline}</p>
      ) : null}
      {mode === "webcam" ? (
        <p className="mt-1 text-[10px] leading-snug text-amber-700">{HELP_TEXT.webcamSecure}</p>
      ) : null}
      {mode === "sample" ? (
        <p className="mt-1 text-[10px] leading-snug text-slate-400">
          {sampleLive ? `${HELP_TEXT.sampleLive} ` : `${HELP_TEXT.sampleSimulated} `}
          지금 들어 있는 {SAMPLES.map((clip) => clip.id.slice(0, 2)).join("·")} 클립은 직접 촬영본(11/30 예정) 전까지 쓰는 무료 스톡 영상입니다.
          {" "}
          {HELP_TEXT.sampleLoop}
          {sample?.credit ? (
            <>
              {" "}
              <a
                className="underline decoration-dotted"
                href={sample.sourceUrl}
                target="_blank"
                rel="noreferrer"
              >
                {sample.credit}
              </a>
            </>
          ) : null}
        </p>
      ) : null}
      {mode === "mock" ? (
        <p className="mt-1 text-[10px] leading-snug text-slate-400">
          {HELP_TEXT.mockVideoNote}{" "}
          <a
            className="underline decoration-dotted"
            href={MOCK_VIDEO.sourceUrl}
            target="_blank"
            rel="noreferrer"
          >
            {MOCK_VIDEO.credit}
          </a>
        </p>
      ) : null}
      {mode !== "mock" ? (
        <p className="mt-1 text-[10px] leading-snug text-slate-400">{APP.liveNote}</p>
      ) : null}
    </section>
  );
}
