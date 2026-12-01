import { beforeEach, describe, expect, it } from "vitest";

import { alertImageBudget, utf8Bytes } from "@/lib/alertImage";
import { REMOTE } from "@/lib/config";
import {
  DEFAULT_REMOTE,
  buildAlertMessage,
  buildTestMessage,
  formatClockOfDay,
  generateRoomCode,
  isValidRoomCode,
  judgeSourceLabel,
  loadRemoteSettings,
  normalizeRoomCode,
  parseAlertMessage,
  parseNtfyMessage,
  remoteReceiveUrl,
  saveRemoteSettings,
  shouldSendAlert,
} from "@/lib/remoteAlert";

describe("방 코드", () => {
  it("정해진 글자에서 pot-alarm- 접두어와 6글자를 만든다", () => {
    // alphabet: 2 3 4 5 6 7 8 9 a b c ... → index 0,1,2,3,4,5 = 2,3,4,5,6,7
    expect(generateRoomCode([0, 1, 2, 3, 4, 5])).toBe("pot-alarm-234567");
    expect(generateRoomCode()).toMatch(/^pot-alarm-[23456789abcdefghjkmnpqrstuvwxyz]{6}$/);
  });

  it("코드를 만들 때마다 값이 다르다", () => {
    expect(generateRoomCode()).not.toBe(generateRoomCode());
  });

  it("입력한 방 코드를 ntfy 토픽 형식으로 다듬는다", () => {
    expect(normalizeRoomCode("  Pot Alarm A3K9 ")).toBe("pot-alarm-a3k9");
    expect(normalizeRoomCode("주방 알림!")).toBe("-");
    expect(normalizeRoomCode("pot_alarm-9")).toBe("pot_alarm-9");
  });

  it("3자 이상이고 허용 문자만 있으면 쓸 수 있다", () => {
    expect(isValidRoomCode("pot-alarm-a3k9x2")).toBe(true);
    expect(isValidRoomCode("abc")).toBe(true);
    expect(isValidRoomCode("ab")).toBe(false);
    expect(isValidRoomCode("")).toBe(false);
    expect(isValidRoomCode("한글")).toBe(false);
    expect(isValidRoomCode("a".repeat(REMOTE.maxRoomLength + 1))).toBe(false);
  });

  it("수신 링크에 ?receive=<방 코드>를 붙인다", () => {
    expect(remoteReceiveUrl("pot-alarm-a3k9x2")).toBe(
      "https://kkaeruk.github.io/overflow-alarm/?receive=pot-alarm-a3k9x2",
    );
    expect(remoteReceiveUrl("room1", "http://localhost:3000")).toBe(
      "http://localhost:3000/?receive=room1",
    );
  });
});

describe("단계 변경 감지", () => {
  it("직전에 보낸 단계와 같으면 보내지 않는다", () => {
    expect(shouldSendAlert("S2", "S2", "all")).toBe(false);
  });

  it("단계가 바뀌면 매번 보낸다(기본값 all)", () => {
    expect(shouldSendAlert("S0", "S1", "all")).toBe(true);
    expect(shouldSendAlert("S1", "S0", "all")).toBe(true);
    expect(shouldSendAlert(null, "S0", "all")).toBe(true);
    expect(shouldSendAlert("S1", null, "all")).toBe(false);
  });

  it("S2 이상만 고르면 안전 구간 변화는 보내지 않는다", () => {
    expect(shouldSendAlert("S0", "S1", "high")).toBe(false);
    expect(shouldSendAlert(null, "S1", "high")).toBe(false);
    expect(shouldSendAlert("S1", "S2", "high")).toBe(true);
    expect(shouldSendAlert("S2", "S3", "high")).toBe(true);
    expect(shouldSendAlert("S3", "S4", "high")).toBe(true);
    expect(shouldSendAlert("S3", "S1", "high")).toBe(false);
  });
});

describe("본문 형식", () => {
  const sentAt = new Date(2026, 10, 29, 20, 31, 5).getTime();

  it("첫 줄에 단계·위험도·시각·모드를 적고 둘째 줄에 캡션을 둔다", () => {
    const text = buildAlertMessage({
      state: "S3",
      risk: 91.6,
      captionKo: "흰 거품이 냄비 벽을 타고 테두리까지 차올랐습니다.",
      sentAt,
      mode: "mock",
    });

    expect(text.split("\n")[0]).toBe("[S3] 넘침 위험 · 위험도 92 · 20:31:05 · 모의");
    expect(text.split("\n")[1]).toBe("흰 거품이 냄비 벽을 타고 테두리까지 차올랐습니다.");
  });

  it("판정 출처를 주면 첫 줄 끝에 `판정 …`으로 붙는다", () => {
    const text = buildAlertMessage({
      state: "S2",
      risk: 61,
      captionKo: "물이 팔팔 끓고 있습니다.",
      sentAt,
      mode: "webcam",
      judgeSource: "vlm+embedding",
    });

    expect(text.split("\n")[0]).toBe(
      "[S2] 팔팔 끓음 · 위험도 61 · 20:31:05 · 웹캠 · 판정 VLM + 임베딩",
    );
  });

  it("판정 출처가 없으면(모의 데이터·옛 호출) 예전과 같은 머리말을 쓴다", () => {
    const text = buildAlertMessage({ state: "S1", risk: 30, captionKo: "", sentAt, mode: "mock" });
    expect(text).toBe("[S1] 예열(잔기포) · 위험도 30 · 20:31:05 · 모의");
  });

  it("캡션이 없으면 첫 줄만 보낸다", () => {
    const text = buildAlertMessage({ state: "S0", risk: 10, captionKo: "", sentAt, mode: "webcam" });
    expect(text.split("\n")).toHaveLength(1);
    expect(text).toContain("[S0] 안전(잔잔)");
    expect(text).toContain("웹캠");
  });

  it("테스트 메시지는 [TEST]로 시작한다", () => {
    expect(buildTestMessage(sentAt)).toContain("[TEST] 원격 알림 테스트 · 20:31:05");
  });

  it("시각은 HH:MM:SS 두 자리로 채운다", () => {
    expect(formatClockOfDay(new Date(2026, 0, 2, 3, 4, 5).getTime())).toBe("03:04:05");
  });
});

describe("받은 메시지 파싱", () => {
  it("우리 형식을 단계·위험도·캡션·모드로 나눈다", () => {
    const sentAt = new Date(2026, 10, 29, 20, 31, 5).getTime();
    const text = buildAlertMessage({
      state: "S4",
      risk: 98,
      captionKo: "냄비 바닥이 새까맣게 탔습니다.",
      sentAt,
      mode: "file",
    });

    const parsed = parseAlertMessage(text, { id: "abc", time: 1764415865, receivedAt: 1 });

    expect(parsed).toMatchObject({
      id: "abc",
      kind: "alert",
      state: "S4",
      labelKo: "탄화 위험",
      risk: 98,
      captionKo: "냄비 바닥이 새까맣게 탔습니다.",
      source: "파일",
    });
    // ntfy가 찍은 시각(초)을 ms로 쓴다.
    expect(parsed?.sentAt).toBe(1764415865000);
  });

  it("테스트 메시지를 구분한다", () => {
    const parsed = parseAlertMessage(buildTestMessage(Date.now()), { id: "t1" });
    expect(parsed).toMatchObject({ kind: "test", state: null, labelKo: "테스트" });
    expect(parsed?.captionKo).toContain("연결이 정상");
    expect(parsed?.judgeSource).toBeNull();
  });

  it("판정 출처를 다시 읽고, 모드(source)와 섮이지 않는다", () => {
    const sentAt = new Date(2026, 10, 29, 20, 31, 5).getTime();
    for (const [judgeSource, label] of [
      ["vlm+embedding", "VLM + 임베딩"],
      ["vlm", "VLM"],
      ["heuristic", "휴리스틱"],
    ] as const) {
      const text = buildAlertMessage({
        state: "S2",
        risk: 61,
        captionKo: "물이 팔팔 끓고 있습니다.",
        sentAt,
        mode: "webcam",
        judgeSource,
      });
      const parsed = parseAlertMessage(text, { id: "j" });

      expect(parsed?.judgeSource).toBe(judgeSource);
      expect(judgeSourceLabel(parsed?.judgeSource)).toBe(label);
      // 판정 출처가 모드 자리(source)를 밑앗지 않는다.
      expect(parsed?.source).toBe("웹캠");
    }
  });

  it("판정 출처가 없는 옛 메시지도 그대로 읽는다(judgeSource는 null)", () => {
    const legacy = "[S3] 넘침 위험 · 위험도 92 · 20:31:05 · 파일\n거품이 차오릅니다.";
    const parsed = parseAlertMessage(legacy, { id: "old" });

    expect(parsed).toMatchObject({ state: "S3", risk: 92, source: "파일", judgeSource: null });
    expect(judgeSourceLabel(parsed?.judgeSource)).toBe("-");
  });

  it("우리 형식이 아니어도 본문을 그대로 보여 준다", () => {
    const parsed = parseAlertMessage("안녕하세요", { id: "x" });
    expect(parsed).toMatchObject({ state: null, labelKo: "메시지", captionKo: "안녕하세요" });
  });

  it("본문이 비어 있는 이벤트(keepalive 등)는 버린다", () => {
    expect(parseNtfyMessage({ event: "keepalive" } as never)).toBeNull();
    expect(parseNtfyMessage({ id: "a", time: 10, message: "" })).toBeNull();
  });
});

describe("캐처 썸네일(단계 변화 시 함께 보내는 이미지)", () => {
  const IMAGE = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==";
  const sentAt = new Date(2026, 11, 1, 14, 30, 0).getTime();

  it("이미지를 주면 본문 마지막 줄에 img:data:image/... 로 붙는다", () => {
    const text = buildAlertMessage({
      state: "S3",
      risk: 91,
      captionKo: "거품이 테두리까지 차올랐습니다.",
      sentAt,
      mode: "file",
      judgeSource: "vlm+embedding",
      imageDataUrl: IMAGE,
    });

    const lines = text.split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain("[S3] 넘침 위험");
    expect(lines[1]).toBe("거품이 테두리까지 차올랐습니다.");
    expect(lines[2]).toBe(`img:${IMAGE}`);
  });

  it("이미지 data URL이 아니면 붙이지 않는다", () => {
    const text = buildAlertMessage({
      state: "S3",
      risk: 91,
      captionKo: "거품이 차오릅니다.",
      sentAt,
      mode: "file",
      imageDataUrl: "https://example.com/a.jpg",
    });
    expect(text.split("\n")).toHaveLength(2);
  });

  it("받은 알림에서 이미지를 꺼내고, 이미지 줄은 캐션에서 빼낸다", () => {
    const text = buildAlertMessage({
      state: "S4",
      risk: 97,
      captionKo: "냄비 바닥이 탔습니다.",
      sentAt,
      mode: "webcam",
      judgeSource: "vlm",
      imageDataUrl: IMAGE,
    });
    const parsed = parseAlertMessage(text, { id: "img1" });

    expect(parsed?.imageUrl).toBe(IMAGE);
    expect(parsed?.captionKo).toBe("냄비 바닥이 탔습니다.");
    // 나머지 필드는 이미지가 없을 때와 같다.
    expect(parsed).toMatchObject({ state: "S4", risk: 97, source: "웹캠", judgeSource: "vlm" });
  });

  it("옛 형식(이미지 없음)과 테스트 메시지는 imageUrl이 null이다", () => {
    const legacy = "[S3] 넘침 위험 · 위험도 92 · 20:31:05 · 파일\n거품이 차오릅니다.";
    expect(parseAlertMessage(legacy, { id: "old" })?.imageUrl).toBeNull();
    expect(parseAlertMessage(buildTestMessage(Date.now()), { id: "t" })?.imageUrl).toBeNull();
  });

  it("data URL이 아닌 img: 줄은 이미지로 읽지 않고 캐션에 그대로 둔다", () => {
    const text = `[S3] 넘침 위험 · 위험도 92 · 20:31:05 · 파일\n거품이 차오릅니다.\nimg: 사진 없음`;
    const parsed = parseAlertMessage(text, { id: "bad" });
    expect(parsed?.imageUrl).toBeNull();
    expect(parsed?.captionKo).toContain("img: 사진 없음");
  });

  it("수신 이벤트(ntfy JSON)에서도 이미지를 읽는다", () => {
    const text = buildAlertMessage({
      state: "S3",
      risk: 90,
      captionKo: "거품이 넘칩니다.",
      sentAt,
      mode: "file",
      imageDataUrl: IMAGE,
    });
    const parsed = parseNtfyMessage({ id: "e1", time: 1764567000, message: text });
    expect(parsed?.imageUrl).toBe(IMAGE);
  });

  it("한글 캐션이 많아도 경상 본문은 ntfy 한도(4KB) 안에 머물게 예산을 계산한다", () => {
    const body = buildAlertMessage({
      state: "S3",
      risk: 92,
      captionKo: "흰 거품이 냄비 벽을 타고 테두리까지 차올랐습니다.",
      sentAt,
      mode: "file",
      judgeSource: "vlm+embedding",
    });
    const budget = alertImageBudget(body);
    expect(budget).toBeGreaterThan(2000);
    // 이미지 줄(접두어 + data URL)까지 더해도 4KB를 넘지 않는다.
    const imageLine = `\nimg:${IMAGE}`;
    expect(utf8Bytes(body) + utf8Bytes(imageLine)).toBeLessThanOrEqual(REMOTE.image.maxBodyBytes);
  });
});

describe("설정 저장", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("저장한 설정을 다시 읽는다(방 코드는 정규화해서)", () => {
    saveRemoteSettings({ enabled: true, room: " POT-ALARM-TEST ", level: "high" });
    const loaded = loadRemoteSettings();
    expect(loaded).toEqual({ enabled: true, room: "pot-alarm-test", level: "high" });
  });

  it("저장된 값이 없거나 깨져 있으면 기본값을 쓴다", () => {
    expect(loadRemoteSettings()).toEqual(DEFAULT_REMOTE);
    window.localStorage.setItem(REMOTE.storageKey, "{broken");
    expect(loadRemoteSettings()).toEqual(DEFAULT_REMOTE);
    window.localStorage.setItem(REMOTE.storageKey, JSON.stringify({ enabled: "yes", level: "x" }));
    expect(loadRemoteSettings()).toEqual(DEFAULT_REMOTE);
  });
});
