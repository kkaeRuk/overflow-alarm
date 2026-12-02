"use client";

// 단일 화면의 상태 저장소. 화면(1~2단계)에 필요한 것만 둔다.
// 3단계에서 파이프라인이 붙으면 pushLiveLog로 같은 로그 형식에 값을 넣는다.

import { create } from "zustand";

import {
  DEFAULT_ROI,
  DEFAULT_SAMPLE_ID,
  DEFAULT_SETTINGS,
  MOCK_SESSION,
  SETTINGS_BOUNDS,
  findSample,
} from "@/lib/config";
import { buildMockFrame } from "@/lib/mockSession";
import {
  DEFAULT_REMOTE,
  IDLE_REMOTE_STATUS,
  generateRoomCode,
  loadRemoteSettings,
  normalizeRoomCode,
  saveRemoteSettings,
} from "@/lib/remoteAlert";
import { normalizeRoi } from "@/lib/roi";
import { buildSampleFrame, sampleDuration } from "@/lib/sampleSession";
import { loadSpeechEnabled, saveSpeechEnabled } from "@/lib/speech";
import type {
  Caption,
  Judgement,
  LiveSource,
  Mode,
  RemoteSendStatus,
  RemoteSettings,
  RiskPoint,
  RoiRect,
  SessionLog,
  Settings,
} from "@/lib/types";
import { clamp } from "@/lib/util";
import {
  EMPTY_VLM,
  loadVlmConfig,
  saveVlmConfig,
  type VlmConfig,
} from "@/lib/vlmClient";

const MAX_STORED_LOGS = 120; // 화면에는 20건만 보이고, 내보내기 대비 조금 더 보관한다
const MAX_RISK_POINTS = 400;
const RISK_KEEP_SEC = 300;

interface SessionState {
  mode: Mode;
  sampleId: string;
  file: File | null;
  videoReady: boolean;

  roi: RoiRect;
  roiPreview: string | null;
  lastSampleAt: number | null;

  settings: Settings;
  settingsOpen: boolean;

  logs: SessionLog[];
  riskSeries: RiskPoint[];
  latest: Judgement | null;
  latestCaption: Caption | null;

  mockElapsed: number;
  mockPlaying: boolean;
  /** 모의 세션 배속(0.5·1·1.5·2). 타이머 간격과 영상 재생 속도를 함께 바꾼다. 기본은 1. */
  mockRate: number;

  /** 실시간 분석(VLM) 설정. API 키는 localStorage에만 저장한다. */
  vlm: VlmConfig;
  /** 마지막 실시간 로그를 만든 분석기. 화면에 출처를 밝힌다. */
  liveSource: LiveSource | null;
  /** 마지막 VLM 호출 오류(휴리스틱 폴백 중). 성공하면 null. */
  vlmError: string | null;
  /** 마지막 임베딩 호출 오류(VLM 힌트로 폴백 중). 성공하면 null. */
  embeddingError: string | null;

  /** 원격 알림(공기계 → 다른 폰) 설정. 브라우저 localStorage에만 저장한다. */
  remote: RemoteSettings;  /** 마지막 원격 알림 전송 결과(화면 상단 바·설정 패널이 함께 보여 준다). */
  remoteStatus: RemoteSendStatus;
  /** 수신 탭이 구독할 방 코드. URL의 `?receive=`에서도 채운다. */
  receiveRoom: string;

  /**
   * 상태가 바뀔 때 한국어 음성으로 알려 줄지. 기본값은 켜짐이고 브라우저 localStorage에
   * 저장한다(시연 중 꺼 두면 새로 고쳐도 꺼진 채로 시작).
   */
  speechEnabled: boolean;

  /** 샘플 재생 위치(초). 샘플 모드의 모의 판정을 1초 간격으로 밀어 넣는 데 쓴다. */
  sampleElapsed: number;
  /**
   * 샘플 모드에서 미리 짜 둔 모의 타임라인을 쓸지(false), 같은 영상을 실제
   * VLM+임베딩 파이프라인에 태울지(true).
   */
  sampleLive: boolean;

  setMode: (mode: Mode) => void;
  setSampleId: (id: string) => void;
  setFile: (file: File | null) => void;
  setVideoReady: (ready: boolean) => void;

  setRoi: (roi: RoiRect) => void;
  resetRoi: () => void;
  setRoiPreview: (dataUrl: string | null) => void;
  markSampled: () => void;

  updateSettings: (patch: Partial<Settings>) => void;
  resetSettings: () => void;
  setSettingsOpen: (open: boolean) => void;

  playMock: () => void;
  pauseMock: () => void;
  resetMock: () => void;
  recordMockTick: () => void;
  /** 모의 배속을 바꾼다. 타이머는 page.tsx가 이 값으로 간격을 잡는다. */
  setMockRate: (rate: number) => void;
  /**
   * 모의 탐색 바로 재생 위치를 옮겼을 때: 그 초의 상태·위험도·캡션으로 화면을 바로 맞추고,
   * 뒤로 감았으면 그 이후(미래)의 로그·차트는 지운다(샘플 탐색과 같은 규칙).
   */
  syncMockPosition: (seconds: number) => void;

  /** 영상의 현재 재생 위치(초)로 샘플 모의 판정을 한 줄 쌓는다. 같은 초는 한 번만. */
  recordSampleTick: (videoSeconds: number) => void;
  resetSample: () => void;
  /**
   * 탐색 바로 재생 위치를 옮겼을 때: 그 지점의 단계로 화면을 바로 맞추고,
   * 뒤로 감았으면 그 뒤(미래)의 로그·차트는 지운다(아직 오지 않은 단계가 남지 않게).
   */
  syncSamplePosition: (videoSeconds: number) => void;
  /** 샘플 실시간 분석/타임라인 데모를 바꾼다(이전 소스의 로그는 섞지 않는다). */
  setSampleLive: (on: boolean) => void;
  /** 실시간 분석 중 위치를 옮기면 그 이후(seconds 초과)의 로그·차트를 지운다. */
  pruneLiveAfter: (seconds: number) => void;
  /** 실시간 분석 로그를 모두 비운다(같은 영상을 처음부터 다시 볼 때). */
  resetLive: () => void;

  /**
   * 실시간 로그 한 건을 화면 상태에 반영한다.
   * `appendLog: false`는 직전 VLM 판정을 이어 받은 틱용이다(배지·차트·미탐지 표시만 갱신하고
   * 같은 캡션 줄은 로그에 다시 쌓지 않는다).
   */
  pushLiveLog: (
    log: SessionLog,
    judgement: Judgement,
    caption: Caption,
    options?: { appendLog?: boolean },
  ) => void;

  /** 휴대폰을 돌리지 않고 영상만 돌려 보기 위한 화면 회전 각도. */
  viewRotation: 0 | 90 | 180 | 270;
  rotateView: () => void;
  resetView: () => void;

  /** 저장된 원격 알림 설정을 브라우저에서 한 번 읽어 온다(하이드레이션 뒤 호출). */
  hydrateRemote: () => void;
  updateRemote: (patch: Partial<RemoteSettings>) => void;
  /** 새 방 코드를 만들어 저장한다(켜짐 상태는 그대로). */
  newRemoteRoom: () => void;
  setRemoteStatus: (status: RemoteSendStatus) => void;
  setReceiveRoom: (room: string) => void;

  /** 저장된 음성 안내 설정을 브라우저에서 한 번 읽어 온다(하이드레이션 뒤 호출). */
  hydrateSpeech: () => void;
  /** 음성 안내 켜고 끄기. 켜짐/꺼짐을 localStorage에 남긴다. */
  setSpeechEnabled: (enabled: boolean) => void;

  /** 저장된 VLM 설정을 브라우저에서 한 번 읽어 온다(하이드레이션 뒤 호출). */
  hydrateVlm: () => void;
  updateVlm: (patch: Partial<VlmConfig>) => void;
  clearVlmKey: () => void;
  setVlmError: (message: string | null) => void;
  setEmbeddingError: (message: string | null) => void;
}

function appendLog(state: SessionState, log: SessionLog) {
  return [...state.logs, log].slice(-MAX_STORED_LOGS);
}

function appendRiskPoint(state: SessionState, point: RiskPoint) {
  const floor = point.t - RISK_KEEP_SEC;
  // 같은 초에 휴리스틱과 VLM이 둘 다 들어오면 마지막 값으로 한 점만 남긴다(차트가 세로로 꺾이지 않게).
  const rest = state.riskSeries.filter((p) => p.t !== point.t);
  return [...rest, point].filter((p) => p.t >= floor).slice(-MAX_RISK_POINTS);
}

export const useSessionStore = create<SessionState>()((set, get) => ({
  mode: "mock",
  sampleId: DEFAULT_SAMPLE_ID,
  file: null,
  videoReady: false,

  roi: DEFAULT_ROI,
  roiPreview: null,
  lastSampleAt: null,

  settings: DEFAULT_SETTINGS,
  settingsOpen: false,

  logs: [],
  riskSeries: [],
  latest: null,
  latestCaption: null,

  mockElapsed: 0,
  mockPlaying: false,
  mockRate: 1,

  vlm: EMPTY_VLM,
  liveSource: null,
  vlmError: null,
  embeddingError: null,

  remote: DEFAULT_REMOTE,
  remoteStatus: IDLE_REMOTE_STATUS,
  receiveRoom: "",

  speechEnabled: true,

  sampleElapsed: 0,
  sampleLive: false,

  viewRotation: 0,

  setMode: (mode) =>
    set((state) => {
      if (mode === state.mode) return state;
      return {
        mode,
        videoReady: false,
        roiPreview: null,
        // 모의 세션은 모의 모드에서만 흐른다.
        mockPlaying: mode === "mock" ? state.mockPlaying : false,
        // 모의 화면을 다시 열면 0초부터 본다(탐색 바 위치만 남고 판정이 비어 보이지 않도록).
        mockElapsed: 0,
        // 입력이 바뀌면 이전 소스의 로그·차트는 섞이지 않도록 비운다.
        logs: [],
        riskSeries: [],
        latest: null,
        latestCaption: null,
        sampleElapsed: 0,
        liveSource: null,
        vlmError: null,
        embeddingError: null,
      };
    }),

  setSampleId: (id) =>
    set({
      sampleId: id,
      videoReady: false,
      roiPreview: null,
      sampleElapsed: 0,
      logs: [],
      riskSeries: [],
      latest: null,
      latestCaption: null,
      liveSource: null,
      vlmError: null,
      embeddingError: null,
    }),

  setFile: (file) => set({ file, videoReady: false, roiPreview: null }),
  setVideoReady: (ready) => set({ videoReady: ready }),

  setRoi: (roi) => set({ roi: normalizeRoi(roi) }),

  resetRoi: () => set({ roi: DEFAULT_ROI }),

  setRoiPreview: (dataUrl) => set({ roiPreview: dataUrl }),

  markSampled: () => set({ lastSampleAt: Date.now() }),

  updateSettings: (patch) =>
    set((state) => {
      const b = SETTINGS_BOUNDS;
      const next: Settings = {
        caution: Math.round(
          clamp(patch.caution ?? state.settings.caution, b.caution.min, b.caution.max),
        ),
        danger: Math.round(
          clamp(patch.danger ?? state.settings.danger, b.danger.min, b.danger.max),
        ),
        analysisIntervalSec: Math.round(
          clamp(
            patch.analysisIntervalSec ?? state.settings.analysisIntervalSec,
            b.analysisIntervalSec.min,
            b.analysisIntervalSec.max,
          ),
        ),
        chartWindowSec: Math.round(
          clamp(
            patch.chartWindowSec ?? state.settings.chartWindowSec,
            b.chartWindowSec.min,
            b.chartWindowSec.max,
          ),
        ),
      };
      // 위험 기준선은 항상 주의 기준선보다 커야 한다.
      if (next.danger <= next.caution) {
        if (patch.danger !== undefined) {
          next.caution = Math.max(b.caution.min, next.danger - 1);
        } else {
          next.danger = Math.min(b.danger.max, next.caution + 1);
        }
      }
      return { settings: next };
    }),

  resetSettings: () => set({ settings: DEFAULT_SETTINGS }),

  setSettingsOpen: (open) => set({ settingsOpen: open }),

  playMock: () => {
    const state = get();
    if (state.mode !== "mock") return;
    const finished = state.mockElapsed >= MOCK_SESSION.durationSec;
    const start = finished ? 0 : state.mockElapsed;

    if (finished) {
      set({
        mockElapsed: 0,
        mockPlaying: true,
        logs: [],
        riskSeries: [],
        latest: null,
        latestCaption: null,
      });
      get().recordMockTick();
      return;
    }

    set({ mockPlaying: true, mockElapsed: start });
    if (state.logs.length === 0) get().recordMockTick();
  },

  pauseMock: () => set({ mockPlaying: false }),

  setMockRate: (rate) => set({ mockRate: rate > 0 ? rate : 1 }),

  syncMockPosition: (seconds) =>
    set((state) => {
      if (state.mode !== "mock") return state;
      const max = MOCK_SESSION.durationSec;
      const target = Math.min(Math.max(0, Math.round(seconds)), max);
      // 끝(45초)으로 옮겨도 보여 줄 판정은 마지막 1초(44초) 프레임이다.
      const t = Math.min(target, max - 1);
      const frame = buildMockFrame(t);

      const logs = state.logs.filter((log) => log.t < t);
      const riskSeries = state.riskSeries.filter((point) => point.t < t);

      return {
        mockElapsed: target,
        mockPlaying: target >= max ? false : state.mockPlaying,
        logs: [...logs, frame.log].slice(-MAX_STORED_LOGS),
        riskSeries: appendRiskPoint({ ...state, riskSeries }, frame.point),
        latest: frame.judgement,
        latestCaption: frame.caption,
      };
    }),

  resetMock: () =>
    set({
      mockElapsed: 0,
      mockPlaying: false,
      logs: [],
      riskSeries: [],
      latest: null,
      latestCaption: null,
      roiPreview: null,
    }),

  recordMockTick: () =>
    set((state) => {
      if (!state.mockPlaying) return state;
      const t = Math.round(state.mockElapsed);
      if (t >= MOCK_SESSION.durationSec) {
        return { mockPlaying: false };
      }

      const frame = buildMockFrame(t);
      // 탐색 바로 같은 초로 옮겨 둔 직후에는 그 초를 다시 쌓지 않는다.
      const last = state.logs.length ? state.logs[state.logs.length - 1] : null;
      if (last && last.id === frame.log.id) {
        const next = state.mockElapsed + 1;
        return { mockElapsed: next, mockPlaying: next < MOCK_SESSION.durationSec };
      }
      const nextElapsed = state.mockElapsed + 1;

      return {
        mockElapsed: nextElapsed,
        mockPlaying: nextElapsed < MOCK_SESSION.durationSec,
        logs: appendLog(state, frame.log),
        riskSeries: appendRiskPoint(state, frame.point),
        latest: frame.judgement,
        latestCaption: frame.caption,
      };
    }),

  recordSampleTick: (videoSeconds) =>
    set((state) => {
      if (state.mode !== "sample") return state;
      const clip = findSample(state.sampleId);
      if (!clip?.timeline) return state;
      const t = Math.floor(videoSeconds);
      if (t < 0 || t >= sampleDuration(clip)) return state;

      const frame = buildSampleFrame(clip, t);
      if (!frame) return state;

      // 영상 시간이 같은 초에 여러 번 들어올 수 있다. 같은 초는 한 번만 남긴다.
      const last = state.logs.length ? state.logs[state.logs.length - 1] : null;
      if (last && last.id === frame.log.id) return state;

      return {
        sampleElapsed: t + 1,
        logs: appendLog(state, frame.log),
        riskSeries: appendRiskPoint(state, frame.point),
        latest: frame.judgement,
        latestCaption: frame.caption,
      };
    }),

  resetSample: () =>
    set({
      sampleElapsed: 0,
      logs: [],
      riskSeries: [],
      latest: null,
      latestCaption: null,
      roiPreview: null,
      liveSource: null,
      vlmError: null,
      embeddingError: null,
    }),

  syncSamplePosition: (videoSeconds) =>
    set((state) => {
      if (state.mode !== "sample") return state;
      const clip = findSample(state.sampleId);
      if (!clip?.timeline) return state;
      // 클립 길이가 5.5·12.4초처럼 소수여도 마지막 로그는 정수 초로 남도록,
      // 클립 안에 들어오는 마지막 정수 초(내림)를 쓴다.
      const lastSec = Math.max(0, Math.ceil(sampleDuration(clip)) - 1);
      const t = Math.min(Math.max(0, Math.floor(videoSeconds)), lastSec);
      const frame = buildSampleFrame(clip, t);
      if (!frame) return state;

      // 뒤로 감았으면 그 뒤(미래)의 로그·차트는 지운다. 화면에 아직 오지 않은 단계가
      // 남아 있으면 재생 위치와 판정이 어긋나 보이기 때문이다.
      const logs = state.logs.filter((log) => log.t < t);
      const riskSeries = state.riskSeries.filter((point) => point.t < t);

      return {
        sampleElapsed: t + 1,
        logs: [...logs, frame.log].slice(-MAX_STORED_LOGS),
        riskSeries: appendRiskPoint({ ...state, riskSeries }, frame.point),
        latest: frame.judgement,
        latestCaption: frame.caption,
      };
    }),

  setSampleLive: (on) =>
    set({
      sampleLive: on,
      // 판정 경로가 바뀌면 이전 경로의 로그·차트는 섞이지 않도록 비운다.
      logs: [],
      riskSeries: [],
      latest: null,
      latestCaption: null,
      liveSource: null,
      vlmError: null,
      embeddingError: null,
    }),

  pruneLiveAfter: (seconds) =>
    set((state) => {
      const floor = Math.floor(seconds);
      const logs = state.logs.filter((log) => log.t <= floor);
      if (logs.length === state.logs.length) return state;
      const riskSeries = state.riskSeries.filter((point) => point.t <= floor);
      const lastLog = logs.length ? logs[logs.length - 1] : null;
      return {
        logs,
        riskSeries,
        latest: lastLog
          ? {
              t: lastLog.t,
              state: lastLog.state,
              risk: lastLog.risk,
              probs: lastLog.probs,
              potPresent: lastLog.potPresent ?? true,
              hold: lastLog.hold,
              similarities: lastLog.similarities,
              hint: lastLog.stateHint === "UNKNOWN" ? undefined : lastLog.stateHint,
            }
          : null,
        latestCaption: lastLog
          ? {
              t: lastLog.t,
              stateHint: lastLog.stateHint,
              evidence: lastLog.evidence,
              captionKo: lastLog.captionKo,
              captionEn: lastLog.captionEn,
              confidence: lastLog.confidence,
              potPresent: lastLog.potPresent ?? true,
            }
          : null,
      };
    }),

  pushLiveLog: (log, judgement, caption, options) =>
    set((state) => ({
      // 이어 받은 틱(같은 VLM 판정)은 같은 캡션 줄을 다시 쌓지 않고, 배지·차트·미탐지 표시만
      // 최신 값으로 이어 준다. 그대로 쌓으면 몇 초마다 같은 문장이 로그를 채운다.
      logs: options?.appendLog === false ? state.logs : appendLog(state, log),
      riskSeries: appendRiskPoint(state, { t: log.t, risk: judgement.risk }),
      latest: judgement,
      latestCaption: caption,
      liveSource: log.analyzer ?? state.liveSource,
    })),

  resetLive: () =>
    set({
      logs: [],
      riskSeries: [],
      latest: null,
      latestCaption: null,
      liveSource: null,
      vlmError: null,
      embeddingError: null,
    }),

  rotateView: () =>
    set((state) => ({
      viewRotation: ((state.viewRotation + 90) % 360) as 0 | 90 | 180 | 270,
    })),

  resetView: () => set({ viewRotation: 0 }),

  hydrateRemote: () => {
    const remote = loadRemoteSettings();
    set({ remote, receiveRoom: remote.room });
  },

  updateRemote: (patch) => {
    const current = get().remote;
    const next: RemoteSettings = {
      enabled: patch.enabled ?? current.enabled,
      room: patch.room === undefined ? current.room : normalizeRoomCode(patch.room),
      level: patch.level ?? current.level,
    };
    saveRemoteSettings(next);
    set({ remote: next });
  },

  newRemoteRoom: () => {
    const next: RemoteSettings = { ...get().remote, room: generateRoomCode() };
    saveRemoteSettings(next);
    set({ remote: next, receiveRoom: next.room });
  },

  setRemoteStatus: (status) => set({ remoteStatus: status }),

  setReceiveRoom: (room) => set({ receiveRoom: normalizeRoomCode(room) }),

  hydrateSpeech: () => set({ speechEnabled: loadSpeechEnabled() }),

  setSpeechEnabled: (enabled) => {
    saveSpeechEnabled(enabled);
    set({ speechEnabled: enabled });
  },

  // localStorage는 브라우저에만 있으므로, 하이드레이션이 끝난 뒤 page.tsx에서 한 번 부른다.
  hydrateVlm: () => set({ vlm: loadVlmConfig() }),

  updateVlm: (patch) => {
    const next: VlmConfig = { ...get().vlm, ...patch };
    saveVlmConfig(next);
    set({ vlm: next, vlmError: null, embeddingError: null });
  },

  clearVlmKey: () => {
    const next: VlmConfig = { ...get().vlm, apiKey: "" };
    saveVlmConfig(next);
    set({ vlm: next, vlmError: null, embeddingError: null, liveSource: null });
  },

  setVlmError: (message) => set({ vlmError: message }),

  setEmbeddingError: (message) => set({ embeddingError: message }),
}));
