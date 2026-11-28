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
import { normalizeRoi } from "@/lib/roi";
import { buildSampleFrame, sampleDuration } from "@/lib/sampleSession";
import type {
  Caption,
  Judgement,
  Mode,
  RiskPoint,
  RoiRect,
  SessionLog,
  Settings,
} from "@/lib/types";
import { clamp } from "@/lib/util";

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

  /** 샘플 재생 위치(초). 샘플 모드의 모의 판정을 1초 간격으로 밀어 넣는 데 쓴다. */
  sampleElapsed: number;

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

  /** 영상의 현재 재생 위치(초)로 샘플 모의 판정을 한 줄 쌓는다. 같은 초는 한 번만. */
  recordSampleTick: (videoSeconds: number) => void;
  resetSample: () => void;

  pushLiveLog: (log: SessionLog, judgement: Judgement, caption: Caption) => void;
}

function appendLog(state: SessionState, log: SessionLog) {
  return [...state.logs, log].slice(-MAX_STORED_LOGS);
}

function appendRiskPoint(state: SessionState, point: RiskPoint) {
  const floor = point.t - RISK_KEEP_SEC;
  return [...state.riskSeries, point].filter((p) => p.t >= floor).slice(-MAX_RISK_POINTS);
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

  sampleElapsed: 0,

  setMode: (mode) =>
    set((state) => {
      if (mode === state.mode) return state;
      return {
        mode,
        videoReady: false,
        roiPreview: null,
        // 모의 세션은 모의 모드에서만 흐른다.
        mockPlaying: mode === "mock" ? state.mockPlaying : false,
        // 입력이 바뀌면 이전 소스의 로그·차트는 섞이지 않도록 비운다.
        logs: [],
        riskSeries: [],
        latest: null,
        latestCaption: null,
        sampleElapsed: 0,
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
        analysisFps: Math.round(
          clamp(patch.analysisFps ?? state.settings.analysisFps, b.analysisFps.min, b.analysisFps.max),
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
    }),

  pushLiveLog: (log, judgement, caption) =>
    set((state) => ({
      logs: appendLog(state, log),
      riskSeries: appendRiskPoint(state, { t: log.t, risk: judgement.risk }),
      latest: judgement,
      latestCaption: caption,
    })),
}));
