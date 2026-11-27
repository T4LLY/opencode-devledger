import { CAPABILITIES, createOpenCodeServerPlugin } from "@t4lly/opencode-version-adapter";
import { Queue } from "./collector/queue.js";
import { event } from "./normalizer/events.js";
import { Recorder } from "./tracking/recorder.js";
const warn = (code: string) => { console.warn(`[opencode-devledger] ${code}`); };
export default createOpenCodeServerPlugin({
  id: "opencode-devledger",
  requiredCapabilities: [CAPABILITIES.serverLifecycle, CAPABILITIES.sessionInspection, CAPABILITIES.hostEventDelivery, CAPABILITIES.executionObservation, CAPABILITIES.toolCatalog, CAPABILITIES.vcsDiff],
  diagnostics: diagnostic => warn(diagnostic.code),
  createBindings({ observationLocation, sessionInspection, toolCatalog, vcsDiff }) {
    if (!observationLocation || !sessionInspection) { warn("required-observation-scope-unavailable"); throw Error("Required observation scope unavailable"); }
    const recorder = new Recorder(observationLocation,sessionInspection,warn,toolCatalog,vcsDiff);
    const queue = new Queue(warn);
    return {
      executionObservation(observation) { queue.add(() => recorder.hook(observation)); },
      hostEventDelivery(raw,{signal}) {
        if(signal.aborted) return;
        try { const e = event(raw); if(e) { const snapshot=structuredClone(e); queue.add(()=>recorder.host(snapshot)); } } catch { warn("event-snapshot-failed"); }
      },
      async lifecycleCleanup() { await queue.close(); await recorder.close(); },
    };
  },
});
