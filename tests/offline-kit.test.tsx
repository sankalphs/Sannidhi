// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OfflineKit } from "@/app/(faculty)/faculty/sessions/[sessionId]/offline-kit";
import type { OfflineQueueState } from "@/lib/client/offline-queue";

const serverCall = vi.hoisted(() => vi.fn());
vi.mock("convex/react", () => ({ useMutation: () => serverCall }));

type KitProps = Parameters<typeof OfflineKit>[0];

const WINDOW_END = 1_800_000_000_000;
const BUNDLE = { sessionId: "session_1", key: "a".repeat(64), windowEndsAt: WINDOW_END };
const RECORD = {
  sessionId: "session_1",
  sectionId: "section_1",
  studentId: "student_2",
  capturedAt: WINDOW_END - 60_000,
  nonce: "nonce_1",
  signature: "b".repeat(64),
  studentName: "Queued Student",
};

function openKit(state: OfflineQueueState, props: Partial<KitProps> = {}): void {
  window.localStorage.setItem("sannidhi.offline-queue", JSON.stringify(state));
  const defaults = {
    actorToken: "token",
    sessionId: "session_1",
    sessionStatus: "active",
    windowEndsAt: WINDOW_END,
    sectionId: "section_1",
    rows: [
      { studentId: "student_1", studentName: "Asha", email: "asha@alpha.test", state: "pending" },
    ],
  } as unknown as KitProps;
  render(<OfflineKit {...defaults} {...props} />);
  fireEvent.click(screen.getByTestId("offline-kit-open"));
}

beforeEach(() => {
  window.localStorage.clear();
  serverCall.mockReset();
  // jsdom has no modal dialogs; only the open attribute matters here.
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
});

afterEach(cleanup);

describe("OfflineKit", () => {
  it("offers marks while the bundle belongs to the current window", () => {
    openKit({ bundle: BUNDLE, queued: [] });
    expect(screen.getByTestId("offline-attest-student_1")).toBeTruthy();
    expect(screen.queryByTestId("offline-mint")).toBeNull();
  });

  it("asks for a new authorization after a restart instead of signing with the retired key", () => {
    openKit({ bundle: BUNDLE, queued: [] }, { windowEndsAt: WINDOW_END + 3_600_000 });
    expect(screen.queryByTestId("offline-attest-student_1")).toBeNull();
    expect(screen.getByTestId("offline-mint")).toBeTruthy();
  });

  it("keeps records signed before a restart on the device and does not send them", () => {
    openKit({ bundle: BUNDLE, queued: [RECORD] }, { windowEndsAt: WINDOW_END + 3_600_000 });
    fireEvent.click(screen.getByTestId("offline-sync"));
    expect(screen.getByTestId("offline-error").textContent).toContain("can no longer sync");
    expect(screen.getByText("Queued Student")).toBeTruthy();
    expect(serverCall).not.toHaveBeenCalled();
  });

  it("only uploads once the session is closed", () => {
    openKit({ bundle: BUNDLE, queued: [RECORD] }, { sessionStatus: "closed" });
    expect(screen.queryByTestId("offline-attest-student_1")).toBeNull();
    expect(screen.getByTestId("offline-sync")).toBeTruthy();
  });

  describe("with a bundle stored before bundles recorded their window", () => {
    const LEGACY = { sessionId: BUNDLE.sessionId, key: BUNDLE.key };

    it("asks for a new authorization while nothing is queued", () => {
      openKit({ bundle: LEGACY, queued: [] });
      expect(screen.queryByTestId("offline-attest-student_1")).toBeNull();
      expect(screen.getByTestId("offline-mint")).toBeTruthy();
    });

    it("still sends the records it holds", () => {
      serverCall.mockReturnValue(new Promise(() => {}));
      openKit({ bundle: LEGACY, queued: [RECORD] });
      fireEvent.click(screen.getByTestId("offline-sync"));
      expect(serverCall).toHaveBeenCalledOnce();
    });
  });
});
