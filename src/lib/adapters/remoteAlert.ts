// 원격 알림의 실제 네트워크 경계. CLAUDE.md 규칙 2에 따라 외부 호출은 adapter로 감싸고
// 실제 구현(ntfy.sh)과 테스트용 mock 구현을 함께 둔다.
//
// ntfy.sh를 고른 이유: 서버 없이(GitHub Pages 정적 사이트) 두 기기를 잇는 무료 공개
// pub/sub 릴레이이고, 게시는 POST 한 번, 구독은 EventSource 하나로 끝난다.
//
// CORS: 브라우저에서 POST할 때 커스텀 헤더(Title·Priority 등)를 붙이면 preflight가 먼저
// 나가고, 실패하면 본문도 전송되지 않는다. 그래서 여기서는 헤더를 하나도 붙이지 않는다.
// 문자열 본문만 보내면 Content-Type이 text/plain(단순 요청 허용 목록)으로 붙어
// preflight 없이 바로 전송된다. 제목 대신 본문 첫 줄에 단계·위험도·시각을 적는다
// (형식은 src/lib/remoteAlert.ts의 buildAlertMessage).

import { REMOTE } from "@/lib/config";
import type { NtfyMessage } from "@/lib/remoteAlert";

export interface RemoteSubscribeHandlers {
  /** ntfy가 스트림을 열었을 때(이때부터 새 메시지가 흘러온다). */
  onOpen?: () => void;
  /** 우리 본문이 담긴 메시지 한 건. */
  onMessage: (message: NtfyMessage) => void;
  /**
   * 스트림 오류. EventSource는 스스로 다시 연결하므로, `closed`면 구독이 끝난 것이다.
   * readyState: 0(CONNECTING) / 1(OPEN) / 2(CLOSED)
   */
  onError?: (detail: { closed: boolean }) => void;
}

export interface RemoteSubscription {
  close: () => void;
}

export interface RemoteAlertAdapter {
  /** 방(토픽)에 본문 한 건을 보낸다. 실패하면 Error를 던진다. */
  send: (room: string, message: string) => Promise<void>;
  /** 방을 구독한다. 돌려받은 close()로 끊는다. */
  subscribe: (room: string, handlers: RemoteSubscribeHandlers) => RemoteSubscription;
}

function topicUrl(room: string): string {
  return `${REMOTE.baseUrl}/${encodeURIComponent(room)}`;
}

/** 실제 ntfy.sh 구현. */
export const ntfyRemoteAlert: RemoteAlertAdapter = {
  async send(room, message) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REMOTE.sendTimeoutMs);
    try {
      const response = await fetch(topicUrl(room), {
        method: "POST",
        body: message, // 헤더 없음 → text/plain 단순 요청(CORS preflight 없음)
        signal: controller.signal,
        cache: "no-store",
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        const snippet = detail.trim().slice(0, 120);
        throw new Error(
          `ntfy 응답 ${response.status}${snippet ? ` · ${snippet}` : ""}`,
        );
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new Error("ntfy 응답이 없습니다(시간 초과)");
      }
      if (error instanceof TypeError) {
        // fetch가 네트워크·CORS 단계에서 실패하면 TypeError("Failed to fetch")다.
        throw new Error("ntfy에 연결하지 못했습니다(네트워크 또는 CORS)");
      }
      throw error instanceof Error ? error : new Error("ntfy 전송 실패");
    } finally {
      clearTimeout(timer);
    }
  },

  subscribe(room, handlers) {
    const source = new EventSource(`${topicUrl(room)}/sse`);
    const onOpen = () => handlers.onOpen?.();
    const onMessage = (event: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(event.data) as NtfyMessage;
        if (parsed.message) handlers.onMessage(parsed);
      } catch {
        // 형식이 깨진 이벤트는 버린다(keepalive 등).
      }
    };
    const onError = () =>
      handlers.onError?.({ closed: source.readyState === EventSource.CLOSED });

    source.addEventListener("open", onOpen);
    source.addEventListener("message", onMessage);
    source.addEventListener("error", onError);

    return {
      close: () => {
        source.removeEventListener("open", onOpen);
        source.removeEventListener("message", onMessage);
        source.removeEventListener("error", onError);
        source.close();
      },
    };
  },
};

export interface MockRemoteAlertAdapter extends RemoteAlertAdapter {
  /** 보낸 메시지 기록(테스트가 확인한다). */
  sent: Array<{ room: string; message: string; at: number }>;
  /** 구독 중인 방. 테스트가 `emit`으로 수신을 흉내 낸다. */
  rooms: string[];
  /** 다음 send 한 번을 실패시킬 오류 메시지. */
  failNext: string | null;
  /** 구독자에게 메시지 한 건을 밀어 넣는다. */
  emit: (message: NtfyMessage) => void;
}

/** 테스트·오프라인 확인용. 네트워크를 타지 않는다. */
export function createMockRemoteAlertAdapter(): MockRemoteAlertAdapter {
  const subscribers = new Set<RemoteSubscribeHandlers>();

  const adapter: MockRemoteAlertAdapter = {
    sent: [],
    rooms: [],
    failNext: null,
    async send(room, message) {
      if (adapter.failNext) {
        const reason = adapter.failNext;
        adapter.failNext = null;
        throw new Error(reason);
      }
      adapter.sent.push({ room, message, at: Date.now() });
    },
    subscribe(room, subscriber) {
      adapter.rooms.push(room);
      subscribers.add(subscriber);
      // 실제 ntfy처럼 스트림이 열리면 바로 알린다.
      subscriber.onOpen?.();
      return {
        close: () => {
          subscribers.delete(subscriber);
        },
      };
    },
    emit(message) {
      for (const subscriber of subscribers) subscriber.onMessage(message);
    },
  };

  return adapter;
}
