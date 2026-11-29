import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import Home from "@/app/page";
import { SPEECH } from "@/lib/config";
import { useSessionStore } from "@/store/session";

beforeEach(() => {
  window.localStorage.clear();
  useSessionStore.setState({
    mode: "mock",
    settingsOpen: false,
    speechEnabled: true,
    latest: null,
    latestCaption: null,
  });
});

describe("음성 안내 토글", () => {
  it("상단 바에 기본값 켜짐으로 보이고, 누르면 끈다", () => {
    render(<Home />);

    const on = screen.getByRole("button", { name: "음성 안내 끄기" });
    expect(on.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("음성 켜짐")).toBeTruthy();

    fireEvent.click(on);

    expect(useSessionStore.getState().speechEnabled).toBe(false);
    expect(window.localStorage.getItem(SPEECH.storageKey)).toBe("off");
    expect(screen.getByRole("button", { name: "음성 안내 켜기" })).toBeTruthy();
    expect(screen.getByText("음성 꺼짐")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "음성 안내 켜기" }));

    expect(useSessionStore.getState().speechEnabled).toBe(true);
    expect(window.localStorage.getItem(SPEECH.storageKey)).toBe("on");
  });

  it("수신 탭에서도 토글이 보인다", () => {
    useSessionStore.setState({ mode: "receive" });
    render(<Home />);

    expect(screen.getByRole("button", { name: "음성 안내 끄기" })).toBeTruthy();
  });

  it("설정 패널에서도 켜고 끌 수 있고 음성 테스트 버튼이 있다", () => {
    render(<Home />);
    fireEvent.click(screen.getByRole("button", { name: "설정 열기" }));

    const checkbox = screen.getByLabelText("상태가 바뀌면 한국어 음성으로 알려 주기");
    expect(checkbox).toBeTruthy();

    fireEvent.click(checkbox);
    expect(useSessionStore.getState().speechEnabled).toBe(false);

    fireEvent.click(checkbox);
    expect(useSessionStore.getState().speechEnabled).toBe(true);

    expect(screen.getByRole("button", { name: "음성 테스트" })).toBeTruthy();
  });

  it("저장된 꺼짐 상태는 다음 실행에서도 꺼짐으로 시작한다", () => {
    window.localStorage.setItem(SPEECH.storageKey, "off");
    useSessionStore.getState().hydrateSpeech();

    expect(useSessionStore.getState().speechEnabled).toBe(false);
  });
});
