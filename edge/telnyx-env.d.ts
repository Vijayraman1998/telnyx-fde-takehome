import type { ActorNamespace, KvNamespace } from "@telnyx/edge-runtime";
import type { ServiceDesk } from "./src/desk";

declare global {
  interface Env {
    DESK: ActorNamespace<ServiceDesk>;
    KV: KvNamespace;
    ADMIN_TOKEN?: string;
    DEBUG_TOKEN?: string;
  }
}

export {};
