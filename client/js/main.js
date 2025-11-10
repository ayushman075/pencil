import { createClientState } from "./state.js";
import { wireDom, wireTextModalButtons, showLatencyFromSocketIO } from "./ui.js";
import { attachDrawingAPI, redrawAll } from "./drawing.js";
import { setupSocket } from "./network.js";
import { wirePresenceHandlers } from "./presence.js";
import { wirePointer } from "./input.js";

const state = createClientState();


wireDom(state);


attachDrawingAPI(state);


setupSocket(state);
wirePresenceHandlers(state);
showLatencyFromSocketIO(state);


wirePointer(state);


redrawAll(state);
