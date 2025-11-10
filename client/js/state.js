export function createClientState() {
  return {
    params: new URLSearchParams(location.search),
    roomId: null,
    displayName: null,
    userId: null,

    strokes: new Map(),
    order: [],
    activeMap: new Map(),
    selection: null,

    remoteCursors: new Map(),
    userNames: new Map(),

    lastSeq: 0,
    syncing: false,

    drawing: false,
    pendingPoints: [],
    segTimer: null,
    joined: false,

    mode: "pencil",
    shapeType: "line",
    pendingBitmap: null,

    stage: null,
    canvas: null,
    ctx: null,
    colorEl: null,
    sizeEl: null,
    shapeTypeEl: null,
    onlineCount: null,
    userList: null,
    undoBtn: null,
    redoBtn: null,
    gUndoBtn: null,
    gRedoBtn: null,
    imageInput: null,
    roomIdEl: null,
    copyBtn: null,
    fpsEl: null,
    latEl: null,
    panelToggle: null,
    toolbar: null,
    tbExpand: null,
    tbCollapse: null,
    localCursor: null,

    textModal: null,
    textInput: null,
    textOk: null,
    textCancel: null,
    pendingTextResolve: null,

    socket: null,
  };
}
