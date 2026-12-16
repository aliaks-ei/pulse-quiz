import { DurableObject } from "cloudflare:workers"

// One object per live game. Phase 4 moves the session RPCs in here.
export class LiveSession extends DurableObject<Env> {
  async fetch(): Promise<Response> {
    return new Response("Not implemented", { status: 501 })
  }
}
