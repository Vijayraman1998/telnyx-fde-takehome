import type { ActorNamespace, KvNamespace } from "@telnyx/edge-runtime";
import type { ServiceDesk } from "./src/desk";

declare global {
  interface Env {
    DESK: ActorNamespace<ServiceDesk>;
    KV: KvNamespace;
  }
}

export {};
