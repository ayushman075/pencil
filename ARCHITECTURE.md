# Architecture

## 1. Overview

Realtime Canvas is a **room-based realtime collaborative drawing system** powered by:

- Socket.IO  
- HTML5 Canvas  
- Node.js + TypeScript  
- A lightweight stroke-based drawing model  
- Real-time presence (cursor sharing)

Each room maintains:

- A list of strokes  
- Tombstone flags for undo/redo  
- Per-room monotonic sequence numbers (`seq`)  
- A rolling operation log for fast anti-entropy sync  
- User metadata (colors, names, cursors)

The server acts as the **authoritative sequencer**, guaranteeing ordering of all drawing operations.

---

## 2. Data Flow
![System Architecture](./docs/architecture.png)

### Client Responsibilities:
- Local real-time rendering  
- Batching pointer points (16ms)  
- Shape, text, brush logic  
- Anti-entropy gap detection  
- Presence (cursor updates)  

### Server Responsibilities:
- Sequencing ops (`seq`)  
- Maintaining stroke list + tombstones  
- Broadcasting ops to room peers  
- Managing per-room op-log  
- Handling undo/redo/global undo  

---

## 3. WebSocket Protocol

### ✅ Client → Server
| Event | Purpose |
|-------|---------|
| `hello` | Join room |
| `draw:begin` | Start stroke |
| `draw:segment` | Add points |
| `draw:end` | Finish stroke |
| `presence:cursor` | Send cursor position |
| `op:undo` / `op:redo` | User undo/redo |
| `op:globalUndo` / `op:globalRedo` | Admin/global undo |
| `sync:since` | Request missing ops |

### ✅ Server → Client
| Event | Purpose |
|-------|---------|
| `state:full` | Full snapshot |
| `state:ops` | Missing operations |
| `draw:*` | Broadcast drawing |
| `presence:cursor` | Remote cursor |
| `op:tombstone` | Undo/redo visibility |
| `room:userlist` | Current user list |

---

## 4. Undo / Redo Strategy

### Personal Undo/Redo
- Server finds last stroke matching user
- Toggles `active = false/true`
- Broadcasts `op:tombstone`

### Global Undo/Redo
- Global undo: disable last global stroke  
- Global redo: restore from stack  

Clients simply **don’t render inactive strokes**.

---

## 5. Anti-Entropy Mechanism

- Every stroke op gets a **sequence number (`seq`)**  
- Clients track their `lastSeq`  
- If a gap is detected: sync:since(lastSeq)
- Server returns **only missing ops**  
- If ops are too old (op-log limit exceeded), server sends a **full snapshot** instead

---

## 6. Performance Considerations

- **Incremental rendering** → only latest segment drawn  
- **Watercolor brush** → 3-pass rendering with controlled blur  
- **Pointer batching** → sends fewer network packets  
- **Cursor throttling** → max 60fps  
- **Rolling op-log** → prevents memory explosion  
- **CSS-scaling canvas** → avoids bitmap recreation  

---

## 7. Conflict Resolution

- Server sequence ensures a **total order**  
- Shape endpoints use last-write-wins  
- Fill/text/image strokes are atomic  
- Strokes never merge; they stack chronologically  
- Late-joiners recover via snapshot or op-log replay  

---

## 8. Limitations

- No persistent storage  
- No authentication  
- Bitmap fill (not vector-based)  
- Image insertion has fixed scale  
- Selection/move/resize not implemented  

---

## Conclusion

The architecture is intentionally lightweight, fast, and scalable.  
By combining **client-side instant rendering** with a **server-side sequencer**, the system provides smooth real-time collaboration with reliable synchronization and built-in recovery.

You can extend this foundation into a full collaborative whiteboard, design tool, or creative multiplayer application.


