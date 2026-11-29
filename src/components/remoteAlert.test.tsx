import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import Home from "@/app/page";
import { RemoteReceiver } from "@/components/RemoteReceiver";
import { createMockRemoteAlertAdapter } from "@/lib/adapters/remoteAlert";
import { DEFAULT_REMOTE } from "@/lib/remoteAlert";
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
  });
});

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
