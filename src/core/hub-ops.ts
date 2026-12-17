// RL-46 REQ-PR-10: the hub operations that the CLI commands and the aide's executors share. Each
// builder gives the method, the path and the body of one request; a sender (HubClient.send, or
// HubLink.rpc in the daemon) sends it. Pure; imports only src/protocol (F-13).

export interface HubRequest {
  method: "GET" | "POST";
  path: string;
  body?: unknown;
}

const enc = encodeURIComponent;
/** A step id holds a `.`; a goal id does not (the rule of `mesh assign`). */
const isStep = (target: string): boolean => target.includes(".");

/** The six builders (ten requests) of REQ-PR-10, and no other. */
export const hubOps = {
  /** `mesh assign`: offer a step, or the ready steps of a goal, to a machine or a session. */
  assign(a: { target: string; to: string; stick?: boolean; note?: string; sid?: string }): HubRequest {
    const body = { to: a.to, stick: a.stick ?? false, ...(a.note !== undefined ? { note: a.note } : {}), ...(a.sid !== undefined ? { sid: a.sid } : {}) };
    return { method: "POST", path: `${isStep(a.target) ? "/v1/steps" : "/v1/goals"}/${enc(a.target)}/assign`, body };
  },
  /** `mesh withdraw`: withdraw an offer of a step, or the offers and the stick of a goal. */
  withdraw(a: { target: string }): HubRequest {
    return { method: "POST", path: `${isStep(a.target) ? "/v1/steps" : "/v1/goals"}/${enc(a.target)}/withdraw`, body: {} };
  },
  /** `mesh take`: take over a step that the person holds. */
  take(a: { step: string; sid?: string }): HubRequest {
    return { method: "POST", path: `/v1/steps/${enc(a.step)}/take`, body: a.sid !== undefined ? { sid: a.sid } : {} };
  },
  /** `mesh stop`: stop the headless run of a step and park the step. */
  stopRun(a: { step: string; reason: string }): HubRequest {
    return { method: "POST", path: `/v1/steps/${enc(a.step)}/stop-run`, body: { reason: a.reason } };
  },
  /** `mesh pulse pause|resume|fire`; `trial` only for `fire --trial` of the CLI. */
  pulse(a: { id: string; op: "pause" | "resume" | "fire"; trial?: boolean }): HubRequest {
    return { method: "POST", path: `/v1/pulses/${enc(a.id)}/${a.op}`, body: a.op === "fire" && a.trial ? { trial: true } : {} };
  },
  /** A message to a session of another machine (`<machine>/<session>`). */
  message(a: { to: string; text: string }): HubRequest {
    return { method: "POST", path: "/v1/messages", body: { to: a.to, text: a.text } };
  },
};
