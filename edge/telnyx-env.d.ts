import type { ActorNamespace, KvNamespace } from "@telnyx/edge-runtime";
import type { Counter } from "./src/counter";

declare global {
  interface Env {
    COUNTER: ActorNamespace<Counter>;
    KV: KvNamespace;
  }
}

export {};
