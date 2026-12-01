import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import Home from "@/app/page";
import { RemoteReceiver } from "@/components/RemoteReceiver";
import { createMockRemoteAlertAdapter } from "@/lib/adapters/remoteAlert";
import { DEFAULT_REMOTE } from "@/lib/remoteAlert";
import { SPEECH } from "@/lib/config";
import type { SpeechAnnouncer } from "@/lib/speech";
import { useSessionStore } from "@/store/session";

beforeEach(() => {
  window.localStorage.clear();
  useSessionStore.setState({
    mode: "mock",
    remote: DEFAULT_REMOTE,
    remoteStatus: { kind: "idle", at: null, message: null },
    receiveRoom: "",
    latest: null,
    latestCaption: null,
    logs: [],
    riskSeries: [],
    speechEnabled: true,
  });
});

function makeFakeAnnouncer() {
  const lines: string[] = [];
  const announcer: SpeechAnnouncer & { lines: string[] } = {
    supported: true,
    lines,
    unlock: () => undefined,
    announce: (text) => lines.push(text),
    cancel: () => undefined,
    dispose: () => undefined,
  };
  return announcer;
}

function emit(adapter: ReturnType<typeof createMockRemoteAlertAdapter>, message: string) {
  act(() => {
    adapter.emit({ id: `m-${Math.random()}`, time: Math.floor(Date.now() / 1000), message });
  });
}

describe("수신 탭", () => {
  it("방 코드를 넣고 수신을 시작하면 그 방을 구독한다", () => {
    const adapter = createMockRemoteAlertAdapter();
    render(<RemoteReceiver adapter={adapter} />);

    fireEvent.change(screen.getByLabelText("방 코드"), {
      target: { value: "Pot-Alarm-TEST" },
    });
    fireEvent.click(screen.getByRole("button", { name: "알림 수신 시작" }));

    expect(adapter.rooms).toEqual(["pot-alarm-test"]);
    expect(screen.getByText("수신 중")).toBeTruthy();
  });

  it("방 코드가 없으면 구독하지 않고 이유를 알려 준다", () => {
    const adapter = createMockRemoteAlertAdapter();
    render(<RemoteReceiver adapter={adapter} />);

    fireEvent.click(screen.getByRole("button", { name: "알림 수신 시작" }));
    expect(adapter.rooms).toEqual([]);
    expect(screen.getByText(/방 코드를 입력해 주세요/)).toBeTruthy();
  });

  it("받은 S3 알림을 배지·위험도·캡션·경고 띠로 보여 주고 기록에 쌓는다", () => {
    const adapter = createMockRemoteAlertAdapter();
    render(<RemoteReceiver adapter={adapter} />);

    fireEvent.change(screen.getByLabelText("방 코드"), { target: { value: "pot-alarm-test" } });
    fireEvent.click(screen.getByRole("button", { name: "알림 수신 시작" }));

    emit(
      adapter,
      "[S3] 넘침 위험 · 위험도 92 · 20:31:05 · 모의\n흰 거품이 냄비 벽을 타고 테두리까지 차올랐습니다.",
    );

    expect(screen.getAllByText(/넘침 위험/).length).toBeGreaterThan(0);
    expect(screen.getByText("위험도 92")).toBeTruthy();
    expect(screen.getByText("흰 거품이 냄비 벽을 타고 테두리까지 차올랐습니다.")).toBeTruthy();
    expect(screen.getByText("거품이 테두리까지 찼습니다")).toBeTruthy();
    expect(screen.getByText("지금 할 일 · 불 줄이기")).toBeTruthy();
    expect(screen.getByText(/수신 기록 · 최근 1건/)).toBeTruthy();
  });

  it("S2 알림에는 경고 띠를 띄우지 않는다", () => {
    const adapter = createMockRemoteAlertAdapter();
    render(<RemoteReceiver adapter={adapter} />);

    fireEvent.change(screen.getByLabelText("방 코드"), { target: { value: "pot-alarm-test" } });
    fireEvent.click(screen.getByRole("button", { name: "알림 수신 시작" }));
    emit(adapter, "[S2] 팔팔 끓음 · 위험도 58 · 20:31:05 · 웹캠\n물이 팔팔 끓습니다.");

    expect(screen.getByText("위험도 58")).toBeTruthy();
    expect(screen.queryByText("거품이 테두리까지 찼습니다")).toBeNull();
  });

  it("받은 알림에 판정 출처 배지를 보여 준다(VLM + 임베딩)", () => {
    const adapter = createMockRemoteAlertAdapter();
    render(<RemoteReceiver adapter={adapter} />);

    fireEvent.change(screen.getByLabelText("방 코드"), { target: { value: "pot-alarm-test" } });
    fireEvent.click(screen.getByRole("button", { name: "알림 수신 시작" }));
    emit(
      adapter,
      "[S2] 팔팔 끓음 · 위험도 58 · 20:31:05 · 웹캠 · 판정 VLM + 임베딩\n물이 팔팔 끓습니다.",
    );

    expect(screen.getByText("판정 출처 · VLM + 임베딩")).toBeTruthy();
    // 기록 줄에서도 같은 판정 출처를 볼 수 있고, 모드는 따로 남는다.
    expect(screen.getAllByText(/VLM \+ 임베딩 ·/).length).toBeGreaterThan(0);
  });

  it("판정 출처가 없는 옛 형식 알림도 배지 없이 그대로 보여 준다", () => {
    const adapter = createMockRemoteAlertAdapter();
    render(<RemoteReceiver adapter={adapter} />);

    fireEvent.change(screen.getByLabelText("방 코드"), { target: { value: "pot-alarm-test" } });
    fireEvent.click(screen.getByRole("button", { name: "알림 수신 시작" }));
    emit(adapter, "[S2] 팔팔 끓음 · 위험도 58 · 20:31:05 · 웹캠\n물이 팔팔 끓습니다.");

    expect(screen.getByText("위험도 58")).toBeTruthy();
    expect(screen.queryByText(/^판정 출처 ·/)).toBeNull();
  });

  it("단계가 바뀌며 같이 온 캐처 썸네일을 상세 카드와 기록에 보여 준다", () => {
    const adapter = createMockRemoteAlertAdapter();
    render(<RemoteReceiver adapter={adapter} />);

    fireEvent.change(screen.getByLabelText("방 코드"), { target: { value: "pot-alarm-test" } });
    fireEvent.click(screen.getByRole("button", { name: "알림 수신 시작" }));
    const image = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==";
    emit(
      adapter,
      `[S3] 넘침 위험 · 위험도 92 · 20:31:05 · 파일 · 판정 VLM + 임베딩\n흰 거품이 테두리까지 차올랐습니다.\nimg:${image}`,
    );

    const captures = (screen.getAllByRole("img") as HTMLImageElement[]).filter((img) =>
      img.src.startsWith("data:image/"),
    );
    // 상세 카드 하나 + 기록 쨰네일 하나
    expect(captures.length).toBeGreaterThanOrEqual(2);
    expect(captures.every((img) => img.src === image)).toBe(true);
    expect(screen.getByText(/단계가 바뀐 순간 보낸 화면/)).toBeTruthy();
    // 캐션이 이미지 줄에 꽃히지 않는다.
    expect(screen.getByText("흰 거품이 테두리까지 차올랐습니다.")).toBeTruthy();
  });

  it("이미지가 없는 옛 형식 알림은 예전처럼 보여 준다", () => {
    const adapter = createMockRemoteAlertAdapter();
    render(<RemoteReceiver adapter={adapter} />);

    fireEvent.change(screen.getByLabelText("방 코드"), { target: { value: "pot-alarm-test" } });
    fireEvent.click(screen.getByRole("button", { name: "알림 수신 시작" }));
    emit(adapter, "[S2] 팔팔 끓음 · 위험도 58 · 20:31:05 · 웹캠\n물이 팔팔 끓습니다.");

    const captures = (screen.queryAllByRole("img") as HTMLImageElement[]).filter((img) =>
      img.src.startsWith("data:image/"),
    );
    expect(captures).toHaveLength(0);
    expect(screen.queryByText(/단계가 바뀐 순간 보낸 화면/)).toBeNull();
  });

  it("테스트 메시지도 기록에 남긴다", () => {
    const adapter = createMockRemoteAlertAdapter();
    render(<RemoteReceiver adapter={adapter} />);

    fireEvent.change(screen.getByLabelText("방 코드"), { target: { value: "pot-alarm-test" } });
    fireEvent.click(screen.getByRole("button", { name: "알림 수신 시작" }));
    emit(adapter, "[TEST] 원격 알림 테스트 · 20:31:05\n테스트 알림이 도착했습니다.");

    expect(screen.getAllByText("테스트").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/테스트 알림이 도착했습니다/).length).toBeGreaterThan(0);
  });

  it("연결 끊기를 누르면 상태가 돌아간다", () => {
    const adapter = createMockRemoteAlertAdapter();
    render(<RemoteReceiver adapter={adapter} />);

    fireEvent.change(screen.getByLabelText("방 코드"), { target: { value: "pot-alarm-test" } });
    fireEvent.click(screen.getByRole("button", { name: "알림 수신 시작" }));
    fireEvent.click(screen.getByRole("button", { name: "연결 끊기" }));

    expect(screen.getByText("연결 안 됨")).toBeTruthy();
  });
});

describe("수신 탭 음성 안내", () => {
  function start(announcer: ReturnType<typeof makeFakeAnnouncer>) {
    const adapter = createMockRemoteAlertAdapter();
    render(<RemoteReceiver adapter={adapter} announcer={announcer} />);
    fireEvent.change(screen.getByLabelText("방 코드"), { target: { value: "pot-alarm-test" } });
    fireEvent.click(screen.getByRole("button", { name: "알림 수신 시작" }));
    return adapter;
  }

  it("받은 알림의 단계가 바뀔 때 그 단계를 한국어로 읽는다", () => {
    const announcer = makeFakeAnnouncer();
    const adapter = start(announcer);

    emit(adapter, "[S2] 팔팔 끓음 · 위험도 58 · 20:31:05 · 웹캠\n물이 팔팔 끓습니다.");
    expect(announcer.lines).toEqual([SPEECH.lines.S2]);

    // 같은 단계가 다시 와도 반복해 읽지 않는다.
    emit(adapter, "[S2] 팔팔 끓음 · 위험도 60 · 20:31:06 · 웹캠\n계속 끓고 있습니다.");
    expect(announcer.lines).toEqual([SPEECH.lines.S2]);

    emit(adapter, "[S3] 넘침 위험 · 위험도 92 · 20:31:07 · 웹캠\n거품이 차올랐습니다.");
    expect(announcer.lines).toEqual([SPEECH.lines.S2, SPEECH.lines.S3]);
  });

  it("음성 안내가 꺼져 있으면 읽지 않는다", () => {
    useSessionStore.setState({ speechEnabled: false });
    const announcer = makeFakeAnnouncer();
    const adapter = start(announcer);

    emit(adapter, "[S3] 넘침 위험 · 위험도 92 · 20:31:05 · 웹캠\n거품이 차올랐습니다.");

    expect(announcer.lines).toEqual([]);
    expect(screen.getByText("거품이 테두리까지 찼습니다")).toBeTruthy();
  });

  it("음소거를 누르면 경고음과 함께 음성 안내도 멈춘다", () => {
    const announcer = makeFakeAnnouncer();
    const adapter = start(announcer);

    fireEvent.click(screen.getByRole("button", { name: /소리 켜짐/ }));
    emit(adapter, "[S4] 탄화 위험 · 위험도 96 · 20:31:05 · 웹캠\n바닥이 탔습니다.");

    expect(announcer.lines).toEqual([]);
  });

  it("테스트 메시지에는 단계가 없으므로 읽지 않는다", () => {
    const announcer = makeFakeAnnouncer();
    const adapter = start(announcer);

    emit(adapter, "[TEST] 원격 알림 테스트 · 20:31:05\n테스트 알림이 도착했습니다.");

    expect(announcer.lines).toEqual([]);
  });
});

describe("상단 원격 알림 바", () => {
  it("분석 화면에서는 컴팩트 바가 늘 보이고, 방 코드를 그 자리에서 만든다", () => {
    render(<Home />);
    expect(screen.getByText("📡 원격 알림")).toBeTruthy();
    expect(screen.getByText("방 코드 없음")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "방 코드 만들기" }));
    expect(useSessionStore.getState().remote.room).toMatch(/^pot-alarm-/);
  });

  it("켜기를 누르면 방 코드를 만들고 원격 알림을 켠다", () => {
    render(<Home />);
    fireEvent.click(screen.getByRole("button", { name: "켜기" }));

    expect(useSessionStore.getState().remote.enabled).toBe(true);
    expect(useSessionStore.getState().remote.room).toMatch(/^pot-alarm-/);
  });

  it("수신 탭을 누르면 수신 화면이 열리고 그 탭에서는 바가 사라진다", () => {
    useSessionStore.setState({
      remote: { enabled: true, room: "pot-alarm-test", level: "all" },
    });
    render(<Home />);

    fireEvent.click(screen.getByRole("button", { name: "수신" }));

    expect(useSessionStore.getState().mode).toBe("receive");
    expect(screen.getByText("원격 알림 수신")).toBeTruthy();
    expect(screen.queryByText("📡 원격 알림")).toBeNull();
  });
});
