import { CAPABILITIES, createOpenCodeServerPlugin } from "@t4lly/opencode-version-adapter";
import { Queue } from "./collector/queue.js";
import { event, conversationObservation } from "./normalizer/events.js";
import { Recorder } from "./tracking/recorder.js";
const warn = (code: string) => { console.warn(`[opencode-devledger] ${code}`); };
export default createOpenCodeServerPlugin({
  id: "opencode-devledger",
  requiredCapabilities: [CAPABILITIES.serverLifecycle, CAPABILITIES.sessionInspection, CAPABILITIES.hostEventDelivery, CAPABILITIES.executionObservation],
  diagnostics: diagnostic => warn(diagnostic.code),
  createBindings({ observationLocation, sessionInspection }) {
    if (!observationLocation || !sessionInspection) { warn("required-observation-scope-unavailable"); throw Error("Required observation scope unavailable"); }
    const recorder = new Recorder(observationLocation,sessionInspection,warn);
    const queue = new Queue(warn);
    return {
      executionObservation(observation) { if (!conversationObservation(observation)) return; queue.addSnapshot(observation, snapshot => recorder.hook(snapshot), "observation-snapshot-failed"); },
      hostEventDelivery(raw,{signal}) {
        if(signal.aborted) return;
        try { const e = event(raw); if(e) queue.addSnapshot(e, snapshot => recorder.host(snapshot), "event-snapshot-failed"); } catch { warn("event-snapshot-failed"); }
      },
      async lifecycleCleanup() { await queue.close(); await recorder.close(); },
    };
  },
});
