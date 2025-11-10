# Realtime Canvas - Pencil

![Canvas Screenshot](./docs/canvas-hero.png)

A fully collaborative real-time canvas built using **Socket.IO**, **HTML5 Canvas**, and **Vanilla JS**.  
Features include: pencil, pen, watercolor brush, eraser, shapes, text, fill tool, personal undo/redo, global undo/redo, and remote cursor presence.

---

## Quick Start

### Clone Repository
```bash
mkdir pencil
git clone https://github.com/ayushman075/pencil
```

### Requirements
- Node.js **18+**
- npm **9+**

### Installation
```bash
cd pencil
npm install
npm run dev
```
The app starts as http://localhost:30001/



## Testing With Multiple Users

1. Open two browser tabs or two devices.
2. Visit: https://pencil-af0o.onrender.com/
3. Create a room (name optional)
4. Open the created canvas
5. Copy Room ID from top right
6. On other tab paste this Room ID and Join that room
7. Draw on one → instantly syncs to the other.



## Tools to Test

- Pencil  
- Pen  
- Watercolor Brush (3-layer realistic effect)  
- Eraser  
- Shapes: line, rectangle, circle, triangle  
- Text insertion
- Fill tool (bitmap flood fill)  
- Undo / Redo (per-user)  
- Global Undo / Redo (affects everyone)  

---



## Known Limitations

- **No persistent storage**  
→ server restart wipes all strokes.

- **No CRDT/OT**  
→ server uses simple linear sequence ordering (`seq`).

- **Shape tool** uses last-point-wins logic.

- **No selection / move / resize** tool yet.

- **Image insert** not yet functional.

- **No authentication** or permission system.

---

## Time Spent *(Fill before submission)*

- Architecture & planning: **5 hrs**  
- Client tools & rendering: **7 hrs**  
- Server ops & sequencing: **6 hrs**  
- Testing & debugging: **8 hrs**  
- Documentation: **1 hours**  

---


## Project Structure (Optional)

```bash
/client
  ├─ index.html
  ├─ canvas.html
  └─ app.js

/server
  └─ src
      ├─ index.ts
      ├─ room
      │    └─ room.ts
      └─ state
           └─ state.ts

/docs
  ├─ canvas-hero.png
  └─ architecture.png

README.md
ARCHITECTURE.md
```
---



## Conclusion

Realtime Canvas is built to be a fast, responsive, and highly collaborative drawing environment.  
It blends a lightweight client-side rendering engine with a sequence-ordered Socket.IO backend to deliver low-latency drawing sync, smooth brush strokes, and efficient recovery through anti-entropy mechanisms.  

This project lays a solid foundation for future enhancements like CRDT-based collaboration, layer management, stroke transformations, authentication, mobile UI improvements, and persistent storage.  
Feel free to extend, customize, or scale this system based on your own needs — the architecture is flexible and intentionally modular.

**Happy building, and enjoy creating your own realtime collaborative tools!**
