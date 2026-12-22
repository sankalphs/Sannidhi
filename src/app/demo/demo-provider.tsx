"use client";

import {
  createContext,
  useContext,
  useEffect,
  useReducer,
  type Dispatch,
  type ReactNode,
} from "react";

import { sealPending } from "@/lib/demo/ledger";
import { demoReducer, seedDemoState, type DemoAction, type DemoState } from "@/lib/demo/state";

type DemoContextValue = { state: DemoState; dispatch: Dispatch<DemoAction> };

const DemoContext = createContext<DemoContextValue | null>(null);

/**
 * Holds the demo world for this tab. The server passes `seedNow` so the server
 * render and hydration build the same world. A reload starts a fresh one.
 */
export function DemoProvider({ seedNow, children }: { seedNow: number; children: ReactNode }) {
  const [state, dispatch] = useReducer(demoReducer, seedNow, (now) => seedDemoState(now));

  // Hash-chain new ledger events in the background (WebCrypto is async).
  const { ledger, epoch } = state;
  useEffect(() => {
    if (ledger.every((event) => event.eventHash !== undefined)) return;
    let cancelled = false;
    void sealPending(ledger).then((seals) => {
      if (!cancelled) dispatch({ type: "sealLedger", epoch, seals });
    });
    return () => {
      cancelled = true;
    };
  }, [ledger, epoch]);

  return <DemoContext.Provider value={{ state, dispatch }}>{children}</DemoContext.Provider>;
}

export function useDemo(): DemoContextValue {
  const value = useContext(DemoContext);
  if (value === null) throw new Error("useDemo must be used inside DemoProvider");
  return value;
}
